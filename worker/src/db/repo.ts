import {
  mergeWithDefaults,
} from "../config/defaults";
import { SCHEMA_STATEMENTS } from "./schema";
import type {
  AppConfig,
  PendingRecallRow,
  QQEntityRow,
  QQEntityType,
  QQGroupMembership,
  RuntimeStats,
  ViolationLogRow,
} from "../types";

const MAIN_CONFIG_KEY = "main_config";
const LAST_CLEANUP_KEY = "last_cleanup_at";
const ENTITIES_BACKFILL_KEY = "entities_backfilled_v2";
const initializedDbs = new WeakMap<D1Database, Promise<void>>();
const backfilledDbs = new WeakSet<D1Database>();

export interface QQEntityUpsert {
  entity_type: QQEntityType;
  openid: string;
  name?: string;
  last_group_openid?: string;
  last_role?: string;
  last_preview?: string;
  nowMs?: number;
}

export interface QQEntityQuery {
  type?: QQEntityType | "";
  q?: string;
  limit?: number;
}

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

  async purgeViolationLogs(options: {
    all?: boolean;
    beforeMs?: number;
    resetStats?: boolean;
  }): Promise<{ deleted: number; statsReset: boolean }> {
    const db = await this.ensureSchema();
    const stmts: D1PreparedStatement[] = [];

    if (options.all) {
      stmts.push(db.prepare("DELETE FROM violation_logs"));
    } else if (
      typeof options.beforeMs === "number" &&
      Number.isFinite(options.beforeMs) &&
      options.beforeMs > 0
    ) {
      stmts.push(
        db
          .prepare("DELETE FROM violation_logs WHERE created_at < ?")
          .bind(Math.trunc(options.beforeMs))
      );
    } else {
      throw new Error("必须指定清理全部 (all=true) 或有效的截止时间 (before_ms)");
    }

    if (options.resetStats) {
      stmts.push(db.prepare("DELETE FROM runtime_stats"));
    }

    const [delRes] = await db.batch(stmts);
    return {
      deleted: delRes?.meta?.changes ?? 0,
      statsReset: Boolean(options.resetStats),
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

  async purgePendingRecalls(options: {
    all?: boolean;
    beforeMs?: number;
    onlyFinished?: boolean;
  }): Promise<{ deleted: number }> {
    const db = await this.ensureSchema();
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (!options.all) {
      if (
        typeof options.beforeMs === "number" &&
        Number.isFinite(options.beforeMs) &&
        options.beforeMs > 0
      ) {
        clauses.push("created_at < ?");
        params.push(Math.trunc(options.beforeMs));
      } else {
        throw new Error(
          "必须指定清理全部 (all=true) 或有效的截止时间 (before_ms)"
        );
      }
    }

    if (options.onlyFinished) {
      clauses.push("status != 'pending'");
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const stmt = db.prepare(`DELETE FROM pending_recalls ${where}`);
    const res = params.length > 0 ? await stmt.bind(...params).run() : await stmt.run();
    return { deleted: res.meta?.changes ?? 0 };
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

  private buildEntityUpsertStatement(
    db: D1Database,
    item: QQEntityUpsert
  ): D1PreparedStatement {
    const nowMs = item.nowMs ?? Date.now();
    const openid = item.openid.trim();
    const rawName = String(item.name ?? "").trim();
    // Avoid storing the raw openid itself as a human-readable name
    const cleanName = rawName && rawName !== openid ? rawName.slice(0, 80) : "";
    const lastGroup = String(item.last_group_openid ?? "").trim();
    const lastRole = String(item.last_role ?? "").trim();
    const lastPreview = String(item.last_preview ?? "")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 60);

    return db
      .prepare(
        `INSERT INTO qq_entities (
          entity_type, openid, name, alias, last_group_openid, last_role,
          last_preview, message_count, first_seen_at, last_seen_at
        ) VALUES (?, ?, ?, '', ?, ?, ?, 1, ?, ?)
        ON CONFLICT(entity_type, openid) DO UPDATE SET
          name = CASE WHEN excluded.name != '' THEN excluded.name ELSE qq_entities.name END,
          last_group_openid = CASE WHEN excluded.last_group_openid != '' THEN excluded.last_group_openid ELSE qq_entities.last_group_openid END,
          last_role = CASE WHEN excluded.last_role != '' THEN excluded.last_role ELSE qq_entities.last_role END,
          last_preview = CASE WHEN excluded.last_preview != '' THEN excluded.last_preview ELSE qq_entities.last_preview END,
          message_count = qq_entities.message_count + 1,
          last_seen_at = CASE WHEN excluded.last_seen_at > qq_entities.last_seen_at THEN excluded.last_seen_at ELSE qq_entities.last_seen_at END`
      )
      .bind(
        item.entity_type,
        openid,
        cleanName,
        lastGroup,
        lastRole,
        lastPreview,
        nowMs,
        nowMs
      );
  }

  async getEntity(
    entityType: QQEntityType,
    openid: string
  ): Promise<QQEntityRow | null> {
    const cleanId = openid.trim();
    if (!cleanId) return null;
    const db = await this.ensureSchema();
    const row = await db
      .prepare(
        "SELECT * FROM qq_entities WHERE entity_type = ? AND openid = ?"
      )
      .bind(entityType, cleanId)
      .first<QQEntityRow>();
    return row ?? null;
  }

  async updateEntityName(
    entityType: QQEntityType,
    openid: string,
    name: string,
    nowMs = Date.now()
  ): Promise<void> {
    const cleanId = openid.trim();
    const cleanName = name.trim().slice(0, 80);
    if (!cleanId || !cleanName || cleanName === cleanId) return;
    const db = await this.ensureSchema();
    await db
      .prepare(
        `INSERT INTO qq_entities (
          entity_type, openid, name, alias, last_group_openid, last_role,
          last_preview, message_count, first_seen_at, last_seen_at
        ) VALUES (?, ?, ?, '', '', '', '', 0, ?, ?)
        ON CONFLICT(entity_type, openid) DO UPDATE SET
          name = excluded.name`
      )
      .bind(entityType, cleanId, cleanName, nowMs, nowMs)
      .run();
  }

  async updateGroupMemberMeta(params: {
    groupOpenid: string;
    memberOpenid: string;
    memberName?: string;
    memberRole?: string;
    nowMs?: number;
  }): Promise<void> {
    const groupOpenid = params.groupOpenid.trim();
    const memberOpenid = params.memberOpenid.trim();
    if (!groupOpenid || !memberOpenid) return;
    const db = await this.ensureSchema();
    const nowMs = params.nowMs ?? Date.now();
    const rawName = String(params.memberName ?? "").trim();
    const cleanName =
      rawName && rawName !== memberOpenid ? rawName.slice(0, 80) : "";
    const cleanRole = String(params.memberRole ?? "").trim();

    const stmts: D1PreparedStatement[] = [
      db
        .prepare(
          `INSERT INTO qq_group_memberships (
            group_openid, member_openid, role, member_name, last_preview,
            message_count, first_seen_at, last_seen_at
          ) VALUES (?, ?, ?, ?, '', 0, ?, ?)
          ON CONFLICT(group_openid, member_openid) DO UPDATE SET
            role = CASE WHEN excluded.role != '' THEN excluded.role ELSE qq_group_memberships.role END,
            member_name = CASE WHEN excluded.member_name != '' THEN excluded.member_name ELSE qq_group_memberships.member_name END`
        )
        .bind(
          groupOpenid,
          memberOpenid,
          cleanRole || "member",
          cleanName,
          nowMs,
          nowMs
        ),
    ];

    if (cleanName) {
      stmts.push(
        db
          .prepare(
            `UPDATE qq_entities SET name = ? WHERE entity_type = 'group_member' AND openid = ?`
          )
          .bind(cleanName, memberOpenid)
      );
    }

    await db.batch(stmts);
  }

  async upsertEntity(item: QQEntityUpsert): Promise<void> {
    if (!item.openid.trim()) return;
    const db = await this.ensureSchema();
    await this.buildEntityUpsertStatement(db, item).run();
  }

  async recordGroupInteraction(params: {
    groupOpenid: string;
    groupName?: string;
    memberOpenid?: string;
    memberName?: string;
    memberRole?: string;
    preview?: string;
    nowMs?: number;
  }): Promise<void> {
    const groupOpenid = params.groupOpenid.trim();
    const memberOpenid = String(params.memberOpenid ?? "").trim();
    if (!groupOpenid && !memberOpenid) return;

    const db = await this.ensureSchema();
    const nowMs = params.nowMs ?? Date.now();
    const stmts: D1PreparedStatement[] = [];

    if (groupOpenid) {
      const groupPreview = params.preview
        ? params.memberName && params.memberName !== memberOpenid
          ? `${params.memberName}: ${params.preview}`
          : params.preview
        : "";
      stmts.push(
        this.buildEntityUpsertStatement(db, {
          entity_type: "group",
          openid: groupOpenid,
          name: params.groupName ?? "",
          last_preview: groupPreview,
          nowMs,
        })
      );
    }

    if (memberOpenid) {
      const rawName = String(params.memberName ?? "").trim();
      const cleanName =
        rawName && rawName !== memberOpenid ? rawName.slice(0, 80) : "";
      const cleanRole = String(params.memberRole ?? "").trim();
      const cleanPreview = String(params.preview ?? "")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 60);

      stmts.push(
        this.buildEntityUpsertStatement(db, {
          entity_type: "group_member",
          openid: memberOpenid,
          name: cleanName,
          last_group_openid: groupOpenid,
          last_role: cleanRole,
          last_preview: cleanPreview,
          nowMs,
        })
      );

      if (groupOpenid) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO qq_group_memberships (
                group_openid, member_openid, role, member_name, last_preview,
                message_count, first_seen_at, last_seen_at
              ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
              ON CONFLICT(group_openid, member_openid) DO UPDATE SET
                role = CASE WHEN excluded.role != '' THEN excluded.role ELSE qq_group_memberships.role END,
                member_name = CASE WHEN excluded.member_name != '' THEN excluded.member_name ELSE qq_group_memberships.member_name END,
                last_preview = CASE WHEN excluded.last_preview != '' THEN excluded.last_preview ELSE qq_group_memberships.last_preview END,
                message_count = qq_group_memberships.message_count + 1,
                last_seen_at = CASE WHEN excluded.last_seen_at > qq_group_memberships.last_seen_at THEN excluded.last_seen_at ELSE qq_group_memberships.last_seen_at END`
            )
            .bind(
              groupOpenid,
              memberOpenid,
              cleanRole || "member",
              cleanName,
              cleanPreview,
              nowMs,
              nowMs
            )
        );
      }
    }

    if (stmts.length > 0) {
      await db.batch(stmts);
    }
  }

  async recordC2CInteraction(params: {
    userOpenid: string;
    userName?: string;
    preview?: string;
    nowMs?: number;
  }): Promise<void> {
    const userOpenid = params.userOpenid.trim();
    if (!userOpenid) return;
    await this.upsertEntity({
      entity_type: "c2c_user",
      openid: userOpenid,
      name: params.userName ?? "",
      last_preview: params.preview ?? "",
      nowMs: params.nowMs,
    });
  }

  /**
   * Idempotently backfill qq_entities from historical group_messages and violation_logs
   * once per D1 database (tracked persistently in app_config so manually purged
   * contacts are never resurrected on isolate restarts).
   */
  async backfillEntitiesFromHistory(): Promise<void> {
    const db = await this.ensureSchema();
    if (backfilledDbs.has(db)) return;
    backfilledDbs.add(db);

    try {
      const marker = await db
        .prepare("SELECT value_json FROM app_config WHERE key = ?")
        .bind(ENTITIES_BACKFILL_KEY)
        .first<{ value_json: string }>();
      if (marker?.value_json) {
        return;
      }

      const nowMs = Date.now();
      await db.batch([
        db.prepare(
          `INSERT OR IGNORE INTO qq_entities (
            entity_type, openid, name, alias, last_group_openid, last_role,
            last_preview, message_count, first_seen_at, last_seen_at
          )
          SELECT
            'group',
            group_openid,
            '',
            '',
            '',
            '',
            '',
            COUNT(*),
            MIN(created_at),
            MAX(created_at)
          FROM group_messages
          WHERE group_openid != ''
          GROUP BY group_openid`
        ),
        db.prepare(
          `INSERT OR IGNORE INTO qq_entities (
            entity_type, openid, name, alias, last_group_openid, last_role,
            last_preview, message_count, first_seen_at, last_seen_at
          )
          SELECT
            'group_member',
            sender_id,
            CASE WHEN MAX(sender_name) != sender_id AND MAX(sender_name) != '群成员' THEN MAX(sender_name) ELSE '' END,
            '',
            MAX(group_openid),
            '',
            '',
            COUNT(*),
            MIN(created_at),
            MAX(created_at)
          FROM group_messages
          WHERE sender_id != ''
          GROUP BY sender_id`
        ),
        db.prepare(
          `INSERT OR IGNORE INTO qq_entities (
            entity_type, openid, name, alias, last_group_openid, last_role,
            last_preview, message_count, first_seen_at, last_seen_at
          )
          SELECT
            'group',
            group_openid,
            '',
            '',
            '',
            '',
            '',
            COUNT(*),
            MIN(created_at),
            MAX(created_at)
          FROM violation_logs
          WHERE group_openid != ''
          GROUP BY group_openid`
        ),
        db.prepare(
          `INSERT OR IGNORE INTO qq_entities (
            entity_type, openid, name, alias, last_group_openid, last_role,
            last_preview, message_count, first_seen_at, last_seen_at
          )
          SELECT
            'group_member',
            member_openid,
            CASE WHEN MAX(sender_name) != member_openid AND MAX(sender_name) != '群成员' THEN MAX(sender_name) ELSE '' END,
            '',
            MAX(group_openid),
            MAX(member_role),
            '',
            COUNT(*),
            MIN(created_at),
            MAX(created_at)
          FROM violation_logs
          WHERE member_openid != ''
          GROUP BY member_openid`
        ),
        db.prepare(
          `INSERT OR IGNORE INTO qq_group_memberships (
            group_openid, member_openid, role, member_name, last_preview,
            message_count, first_seen_at, last_seen_at
          )
          SELECT
            group_openid,
            member_openid,
            MAX(member_role),
            CASE WHEN MAX(sender_name) != member_openid AND MAX(sender_name) != '群成员' THEN MAX(sender_name) ELSE '' END,
            '',
            COUNT(*),
            MIN(created_at),
            MAX(created_at)
          FROM violation_logs
          WHERE group_openid != '' AND member_openid != ''
          GROUP BY group_openid, member_openid`
        ),
        db.prepare(
          `INSERT OR IGNORE INTO qq_group_memberships (
            group_openid, member_openid, role, member_name, last_preview,
            message_count, first_seen_at, last_seen_at
          )
          SELECT
            group_openid,
            sender_id,
            'member',
            CASE WHEN MAX(sender_name) != sender_id AND MAX(sender_name) != '群成员' THEN MAX(sender_name) ELSE '' END,
            '',
            COUNT(*),
            MIN(created_at),
            MAX(created_at)
          FROM group_messages
          WHERE group_openid != '' AND sender_id != ''
          GROUP BY group_openid, sender_id`
        ),
        db.prepare(
          `INSERT OR IGNORE INTO qq_group_memberships (
            group_openid, member_openid, role, member_name, last_preview,
            message_count, first_seen_at, last_seen_at
          )
          SELECT
            last_group_openid,
            openid,
            CASE WHEN last_role != '' THEN last_role ELSE 'member' END,
            name,
            last_preview,
            message_count,
            first_seen_at,
            last_seen_at
          FROM qq_entities
          WHERE entity_type = 'group_member' AND last_group_openid != ''`
        ),
        db
          .prepare(
            "INSERT INTO app_config (key, value_json, updated_at) VALUES (?, ?, ?) " +
              "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at"
          )
          .bind(ENTITIES_BACKFILL_KEY, "true", nowMs),
      ]);
    } catch (err) {
      backfilledDbs.delete(db);
      console.warn("[AI-Inspection] 历史 QQ 实体回填跳过:", err);
    }
  }

  async listEntities(query: QQEntityQuery = {}): Promise<QQEntityRow[]> {
    const db = await this.ensureSchema();
    await this.backfillEntitiesFromHistory();

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (query.type) {
      clauses.push("entity_type = ?");
      params.push(query.type);
    }
    const q = String(query.q ?? "").trim();
    if (q) {
      const like = `%${q}%`;
      clauses.push(
        "(openid LIKE ? OR name LIKE ? OR alias LIKE ? OR last_preview LIKE ?)"
      );
      params.push(like, like, like, like);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.max(1, Math.min(1000, query.limit ?? 500));

    const { results } = await db
      .prepare(
        `SELECT * FROM qq_entities ${where} ORDER BY last_seen_at DESC, openid ASC LIMIT ?`
      )
      .bind(...params, limit)
      .all<QQEntityRow>();

    const rows = results ?? [];
    const hasMembers = rows.some((r) => r.entity_type === "group_member");
    if (hasMembers) {
      const { results: msRows } = await db
        .prepare(
          "SELECT * FROM qq_group_memberships ORDER BY last_seen_at DESC"
        )
        .all<QQGroupMembership>();
      const byMember = new Map<string, QQGroupMembership[]>();
      for (const ms of msRows ?? []) {
        const list = byMember.get(ms.member_openid) ?? [];
        list.push(ms);
        byMember.set(ms.member_openid, list);
      }
      for (const row of rows) {
        if (row.entity_type === "group_member") {
          row.memberships = byMember.get(row.openid) ?? [];
        }
      }
    }

    return rows;
  }

  async updateEntityAlias(
    entityType: QQEntityType,
    openid: string,
    alias: string,
    nowMs = Date.now()
  ): Promise<QQEntityRow | null> {
    const cleanId = openid.trim();
    if (!cleanId) return null;
    const cleanAlias = alias.trim().slice(0, 80);
    const db = await this.ensureSchema();

    await db
      .prepare(
        `INSERT INTO qq_entities (
          entity_type, openid, name, alias, last_group_openid, last_role,
          last_preview, message_count, first_seen_at, last_seen_at
        ) VALUES (?, ?, '', ?, '', '', '', 0, ?, ?)
        ON CONFLICT(entity_type, openid) DO UPDATE SET
          alias = excluded.alias`
      )
      .bind(entityType, cleanId, cleanAlias, nowMs, nowMs)
      .run();

    return db
      .prepare(
        "SELECT * FROM qq_entities WHERE entity_type = ? AND openid = ?"
      )
      .bind(entityType, cleanId)
      .first<QQEntityRow>();
  }

  async deleteEntity(
    entityType: QQEntityType,
    openid: string
  ): Promise<boolean> {
    const cleanId = openid.trim();
    if (!cleanId) return false;
    const db = await this.ensureSchema();
    const stmts: D1PreparedStatement[] = [
      db
        .prepare("DELETE FROM qq_entities WHERE entity_type = ? AND openid = ?")
        .bind(entityType, cleanId),
    ];
    if (entityType === "group") {
      stmts.push(
        db
          .prepare("DELETE FROM qq_group_memberships WHERE group_openid = ?")
          .bind(cleanId)
      );
    } else if (entityType === "group_member") {
      stmts.push(
        db
          .prepare("DELETE FROM qq_group_memberships WHERE member_openid = ?")
          .bind(cleanId)
      );
    }
    const [delRes] = await db.batch(stmts);
    return (delRes?.meta?.changes ?? 0) > 0;
  }

  async purgeEntities(options: {
    all?: boolean;
    beforeMs?: number;
    entityType?: QQEntityType | "";
    keepAliased?: boolean;
    nowMs?: number;
  }): Promise<{ deleted: number; deletedMemberships: number }> {
    const db = await this.ensureSchema();
    const nowMs = options.nowMs ?? Date.now();
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (!options.all) {
      if (
        typeof options.beforeMs === "number" &&
        Number.isFinite(options.beforeMs) &&
        options.beforeMs > 0
      ) {
        clauses.push("last_seen_at < ?");
        params.push(Math.trunc(options.beforeMs));
      } else {
        throw new Error(
          "必须指定清理全部 (all=true) 或有效的截止时间 (before_ms)"
        );
      }
    }

    if (options.entityType) {
      clauses.push("entity_type = ?");
      params.push(options.entityType);
    }

    if (options.keepAliased) {
      clauses.push("alias = ''");
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const delEntitiesStmt = db.prepare(`DELETE FROM qq_entities ${where}`);
    const boundDelEntities =
      params.length > 0 ? delEntitiesStmt.bind(...params) : delEntitiesStmt;

    // Clean up orphaned memberships and mark backfill completed so purged records never return
    const stmts: D1PreparedStatement[] = [
      boundDelEntities,
      db.prepare(
        "DELETE FROM qq_group_memberships " +
          "WHERE member_openid NOT IN (SELECT openid FROM qq_entities WHERE entity_type = 'group_member') " +
          "   OR group_openid NOT IN (SELECT openid FROM qq_entities WHERE entity_type = 'group')"
      ),
      db
        .prepare(
          "INSERT INTO app_config (key, value_json, updated_at) VALUES (?, ?, ?) " +
            "ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at"
        )
        .bind(ENTITIES_BACKFILL_KEY, "true", nowMs),
    ];

    // If purging by cutoff time for group_member or all types, also prune stale membership links
    if (
      !options.all &&
      typeof options.beforeMs === "number" &&
      options.beforeMs > 0 &&
      (!options.entityType || options.entityType === "group_member") &&
      !options.keepAliased
    ) {
      stmts.splice(
        1,
        0,
        db
          .prepare("DELETE FROM qq_group_memberships WHERE last_seen_at < ?")
          .bind(Math.trunc(options.beforeMs))
      );
    }

    const results = await db.batch(stmts);
    backfilledDbs.add(db);
    const deleted = results[0]?.meta?.changes ?? 0;
    const deletedMemberships = results
      .slice(1, -1)
      .reduce((sum, r) => sum + (r?.meta?.changes ?? 0), 0);
    return { deleted, deletedMemberships };
  }
}
