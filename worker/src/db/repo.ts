import {
  mergeWithDefaults,
} from "../config/defaults";
import { SCHEMA_STATEMENTS } from "./schema";
import type {
  AppConfig,
  PendingRecallRow,
  RuntimeStats,
  ViolationLogRow,
} from "../types";

const MAIN_CONFIG_KEY = "main_config";
const LAST_CLEANUP_KEY = "last_cleanup_at";
const initializedDbs = new WeakMap<D1Database, Promise<void>>();

export interface ViolationLogInsert {
  group_openid: string;
  member_openid: string;
  sender_name: string;
  member_role: string;
  message_id: string;
  message_preview: string;
  image_count: number;
  category_key: string;
  category_name: string;
  confidence: number;
  reason: string;
  source: string;
  final_action: string;
  mute_minutes: number;
  recalled: boolean;
  recall_error: string;
  muted: boolean;
  mute_error: string;
  escalated: boolean;
  violation_count: number;
  is_privileged: boolean;
  punishment_skipped_reason: string;
  created_at?: number;
}

export interface ViolationLogQuery {
  page?: number;
  pageSize?: number;
  group_openid?: string;
  member_openid?: string;
  category_key?: string;
  source?: string;
}

export class D1Repository {
  constructor(private readonly db: D1Database | undefined) {}

  private requireDb(): D1Database {
    if (!this.db) {
      throw new Error(
        "未找到 Cloudflare D1 数据库绑定 (env.DB)，请在 Workers 设置 -> Bindings 中添加名为 DB 的 D1 绑定，或检查 wrangler.toml。"
      );
    }
    return this.db;
  }

  async ensureSchema(): Promise<D1Database> {
    const db = this.requireDb();
    let ready = initializedDbs.get(db);
    if (!ready) {
      ready = db
        .batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)))
        .then(() => undefined)
        .catch((err) => {
          initializedDbs.delete(db);
          throw err;
        });
      initializedDbs.set(db, ready);
    }
    await ready;
    return db;
  }

  async getConfig(): Promise<AppConfig> {
    const db = await this.ensureSchema();
    const row = await db
      .prepare("SELECT value_json FROM app_config WHERE key = ?")
      .bind(MAIN_CONFIG_KEY)
      .first<{ value_json: string }>();
    if (!row?.value_json) {
      return mergeWithDefaults({});
    }
    try {
      return mergeWithDefaults(JSON.parse(row.value_json));
    } catch {
      return mergeWithDefaults({});
    }
  }

  async saveConfig(config: AppConfig, nowMs = Date.now()): Promise<AppConfig> {
    const db = await this.ensureSchema();
    const normalized = mergeWithDefaults(config);
    await db
      .prepare(
        "INSERT INTO app_config (key, value_json, updated_at) VALUES (?, ?, ?) " +
          "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at"
      )
      .bind(MAIN_CONFIG_KEY, JSON.stringify(normalized), nowMs)
      .run();
    return normalized;
  }

  async getCachedToken(
    appId: string,
    nowMs = Date.now()
  ): Promise<string | null> {
    const db = await this.ensureSchema();
    const row = await db
      .prepare(
        "SELECT access_token, expires_at FROM qq_tokens WHERE app_id = ?"
      )
      .bind(appId)
      .first<{ access_token: string; expires_at: number }>();
    if (!row || row.expires_at <= nowMs) {
      return null;
    }
    return row.access_token;
  }

  async saveToken(
    appId: string,
    accessToken: string,
    expiresAtMs: number,
    nowMs = Date.now()
  ): Promise<void> {
    const db = await this.ensureSchema();
    await db
      .prepare(
        "INSERT INTO qq_tokens (app_id, access_token, expires_at, updated_at) VALUES (?, ?, ?, ?) " +
          "ON CONFLICT(app_id) DO UPDATE SET access_token = excluded.access_token, expires_at = excluded.expires_at, updated_at = excluded.updated_at"
      )
      .bind(appId, accessToken, expiresAtMs, nowMs)
      .run();
  }

  /**
   * Atomically claim an event_id for idempotent processing.
   * Returns true if this is the first time seeing event_id, false if duplicate.
   */
  async claimEvent(eventId: string, nowMs = Date.now()): Promise<boolean> {
    if (!eventId) return true;
    const db = await this.ensureSchema();
    const result = await db
      .prepare(
        "INSERT OR IGNORE INTO processed_events (event_id, created_at) VALUES (?, ?)"
      )
      .bind(eventId, nowMs)
      .run();
    return (result.meta?.changes ?? 0) > 0;
  }

  async getRecentContext(
    groupOpenid: string,
    count: number
  ): Promise<string[]> {
    if (count <= 0) return [];
    const db = await this.ensureSchema();
    const { results } = await db
      .prepare(
        "SELECT summary FROM group_messages WHERE group_openid = ? ORDER BY created_at DESC, id DESC LIMIT ?"
      )
      .bind(groupOpenid, count)
      .all<{ summary: string }>();
    return (results ?? []).map((r) => r.summary).reverse();
  }

  async recordRecentMessage(
    groupOpenid: string,
    senderName: string,
    senderId: string,
    text: string,
    imageCount: number,
    nowMs = Date.now()
  ): Promise<void> {
    const parts: string[] = [];
    let cleanText = text.trim().replace(/\s+/g, " ");
    if (cleanText) {
      if (cleanText.length > 150) {
        cleanText = cleanText.slice(0, 150) + "...";
      }
      parts.push(cleanText);
    }
    if (imageCount > 0) {
      parts.push(`[图片x${imageCount}]`);
    }
    if (parts.length === 0) return;

    const db = await this.ensureSchema();
    const label = senderName || senderId || "群成员";
    const summary = `${label}: ${parts.join(" ")}`;
    await db
      .prepare(
        "INSERT INTO group_messages (group_openid, sender_id, sender_name, summary, created_at) VALUES (?, ?, ?, ?, ?)"
      )
      .bind(groupOpenid, senderId, senderName, summary, nowMs)
      .run();
  }

  /**
   * Atomic per-group per-minute rate limit check using fixed 1-minute buckets.
   */
  async allowAudit(
    groupOpenid: string,
    limitPerMinute: number,
    nowMs = Date.now()
  ): Promise<boolean> {
    if (limitPerMinute <= 0) return true;
    const db = await this.ensureSchema();
    const minuteBucket = Math.floor(nowMs / 60_000);
    const row = await db
      .prepare(
        "INSERT INTO rate_limit_buckets (group_openid, minute_bucket, count) VALUES (?, ?, 1) " +
          "ON CONFLICT(group_openid, minute_bucket) DO UPDATE SET count = count + 1 RETURNING count"
      )
      .bind(groupOpenid, minuteBucket)
      .first<{ count: number }>();
    return (row?.count ?? 1) <= limitPerMinute;
  }

  async countRecentViolations(
    groupOpenid: string,
    memberOpenid: string,
    windowMinutes: number,
    nowMs = Date.now()
  ): Promise<number> {
    const db = await this.ensureSchema();
    const cutoff = nowMs - Math.max(1, windowMinutes) * 60_000;
    const row = await db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM violation_logs " +
          "WHERE group_openid = ? AND member_openid = ? AND is_privileged = 0 AND created_at >= ?"
      )
      .bind(groupOpenid, memberOpenid, cutoff)
      .first<{ cnt: number }>();
    return Number(row?.cnt ?? 0);
  }

  async insertViolationLog(entry: ViolationLogInsert): Promise<number> {
    const db = await this.ensureSchema();
    const nowMs = entry.created_at ?? Date.now();
    const res = await db
      .prepare(
        `INSERT INTO violation_logs (
          group_openid, member_openid, sender_name, member_role, message_id,
          message_preview, image_count, category_key, category_name, confidence,
          reason, source, final_action, mute_minutes, recalled, recall_error,
          muted, mute_error, escalated, violation_count, is_privileged,
          punishment_skipped_reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        entry.group_openid,
        entry.member_openid,
        entry.sender_name,
        entry.member_role,
        entry.message_id,
        entry.message_preview,
        entry.image_count,
        entry.category_key,
        entry.category_name,
        entry.confidence,
        entry.reason,
        entry.source,
        entry.final_action,
        entry.mute_minutes,
        entry.recalled ? 1 : 0,
        entry.recall_error,
        entry.muted ? 1 : 0,
        entry.mute_error,
        entry.escalated ? 1 : 0,
        entry.violation_count,
        entry.is_privileged ? 1 : 0,
        entry.punishment_skipped_reason,
        nowMs
      )
      .run();
    return Number(res.meta?.last_row_id ?? 0);
  }

  async listViolationLogs(
    query: ViolationLogQuery = {}
  ): Promise<{ items: ViolationLogRow[]; total: number }> {
    const db = await this.ensureSchema();
    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.max(1, Math.min(100, query.pageSize ?? 20));
    const offset = (page - 1) * pageSize;

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (query.group_openid?.trim()) {
      clauses.push("group_openid = ?");
      params.push(query.group_openid.trim());
    }
    if (query.member_openid?.trim()) {
      clauses.push("member_openid = ?");
      params.push(query.member_openid.trim());
    }
    if (query.category_key?.trim()) {
      clauses.push("category_key = ?");
      params.push(query.category_key.trim());
    }
    if (query.source?.trim()) {
      clauses.push("source = ?");
      params.push(query.source.trim());
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const countStmt = db.prepare(
      `SELECT COUNT(*) AS cnt FROM violation_logs ${where}`
    );
    const countRow =
      params.length > 0
        ? await countStmt.bind(...params).first<{ cnt: number }>()
        : await countStmt.first<{ cnt: number }>();

    const { results } = await db
      .prepare(
        `SELECT * FROM violation_logs ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
      )
      .bind(...params, pageSize, offset)
      .all<ViolationLogRow>();

    return {
      items: results ?? [],
      total: Number(countRow?.cnt ?? 0),
    };
  }

  async enqueuePendingRecall(
    groupOpenid: string,
    messageId: string,
    delaySeconds: number,
    nowMs = Date.now()
  ): Promise<void> {
    const db = await this.ensureSchema();
    const recallAt = nowMs + Math.max(1, delaySeconds) * 1000;
    await db
      .prepare(
        "INSERT INTO pending_recalls (group_openid, message_id, recall_at, created_at, attempts, status, last_error) " +
          "VALUES (?, ?, ?, ?, 0, 'pending', '')"
      )
      .bind(groupOpenid, messageId, recallAt, nowMs)
      .run();
  }

  async getDuePendingRecalls(
    nowMs = Date.now(),
    limit = 30
  ): Promise<PendingRecallRow[]> {
    const db = await this.ensureSchema();
    const { results } = await db
      .prepare(
        "SELECT * FROM pending_recalls WHERE status = 'pending' AND recall_at <= ? ORDER BY recall_at ASC LIMIT ?"
      )
      .bind(nowMs, limit)
      .all<PendingRecallRow>();
    return results ?? [];
  }

  async listPendingRecalls(limit = 50): Promise<PendingRecallRow[]> {
    const db = await this.ensureSchema();
    const { results } = await db
      .prepare(
        "SELECT * FROM pending_recalls ORDER BY id DESC LIMIT ?"
      )
      .bind(limit)
      .all<PendingRecallRow>();
    return results ?? [];
  }

  async countPendingRecalls(): Promise<number> {
    const db = await this.ensureSchema();
    const row = await db
      .prepare(
        "SELECT COUNT(*) AS cnt FROM pending_recalls WHERE status = 'pending'"
      )
      .first<{ cnt: number }>();
    return Number(row?.cnt ?? 0);
  }

  async updatePendingRecallStatus(
    id: number,
    status: "pending" | "done" | "failed" | "expired",
    attempts: number,
    lastError: string
  ): Promise<void> {
    const db = await this.ensureSchema();
    await db
      .prepare(
        "UPDATE pending_recalls SET status = ?, attempts = ?, last_error = ? WHERE id = ?"
      )
      .bind(status, attempts, lastError, id)
      .run();
  }

  async bumpStat(key: keyof RuntimeStats, delta = 1): Promise<void> {
    const db = await this.ensureSchema();
    await db
      .prepare(
        "INSERT INTO runtime_stats (key, value) VALUES (?, ?) " +
          "ON CONFLICT(key) DO UPDATE SET value = value + excluded.value"
      )
      .bind(key, delta)
      .run();
  }

  async getStats(): Promise<RuntimeStats> {
    const db = await this.ensureSchema();
    const stats: RuntimeStats = {
      total_checked: 0,
      total_violated: 0,
      total_recalled: 0,
      total_muted: 0,
      total_errors: 0,
    };
    const { results } = await db
      .prepare("SELECT key, value FROM runtime_stats")
      .all<{ key: string; value: number }>();
    for (const row of results ?? []) {
      if (row.key in stats) {
        stats[row.key as keyof RuntimeStats] = Number(row.value ?? 0);
      }
    }
    return stats;
  }

  async getCategoryBreakdown(): Promise<
    Array<{ category_key: string; category_name: string; count: number }>
  > {
    const db = await this.ensureSchema();
    const { results } = await db
      .prepare(
        "SELECT category_key, MAX(category_name) AS category_name, COUNT(*) AS count " +
          "FROM violation_logs GROUP BY category_key ORDER BY count DESC LIMIT 12"
      )
      .all<{ category_key: string; category_name: string; count: number }>();
    return (results ?? []).map((r) => ({
      category_key: r.category_key,
      category_name: r.category_name,
      count: Number(r.count ?? 0),
    }));
  }

  /**
   * Throttled periodic cleanup called from the external Cron endpoint.
   * Runs at most once every `minIntervalMs` (default 10 minutes).
   */
  async maybeRunHousekeeping(
    nowMs = Date.now(),
    minIntervalMs = 10 * 60_000
  ): Promise<{ ran: boolean; deleted: Record<string, number> }> {
    const db = await this.ensureSchema();
    const meta = await db
      .prepare("SELECT value_json FROM app_config WHERE key = ?")
      .bind(LAST_CLEANUP_KEY)
      .first<{ value_json: string }>();
    const lastCleanup = meta ? Number(meta.value_json) : 0;
    if (Number.isFinite(lastCleanup) && nowMs - lastCleanup < minIntervalMs) {
      return { ran: false, deleted: {} };
    }

    const eventsCutoff = nowMs - 24 * 60 * 60_000;
    const rateCutoffBucket = Math.floor((nowMs - 2 * 60 * 60_000) / 60_000);
    const messagesCutoff = nowMs - 24 * 60 * 60_000;
    const recallsCutoff = nowMs - 7 * 24 * 60 * 60_000;

    const [evRes, rateRes, msgRes, recRes] = await db.batch([
      db
        .prepare("DELETE FROM processed_events WHERE created_at < ?")
        .bind(eventsCutoff),
      db
        .prepare("DELETE FROM rate_limit_buckets WHERE minute_bucket < ?")
        .bind(rateCutoffBucket),
      db
        .prepare("DELETE FROM group_messages WHERE created_at < ?")
        .bind(messagesCutoff),
      db
        .prepare(
          "DELETE FROM pending_recalls WHERE status != 'pending' AND created_at < ?"
        )
        .bind(recallsCutoff),
      db
        .prepare(
          "INSERT INTO app_config (key, value_json, updated_at) VALUES (?, ?, ?) " +
            "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at"
        )
        .bind(LAST_CLEANUP_KEY, String(nowMs), nowMs),
    ]);

    return {
      ran: true,
      deleted: {
        processed_events: evRes.meta?.changes ?? 0,
        rate_limit_buckets: rateRes.meta?.changes ?? 0,
        group_messages: msgRes.meta?.changes ?? 0,
        pending_recalls: recRes.meta?.changes ?? 0,
      },
    };
  }
}
