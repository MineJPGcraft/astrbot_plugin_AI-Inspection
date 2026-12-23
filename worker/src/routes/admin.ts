import { Hono } from "hono";
import {
  buildClearSessionCookieHeader,
  buildSessionCookieHeader,
  createSessionToken,
  isAdminAuthenticated,
  timingSafeEqual,
} from "../auth";
import {
  buildActiveCategories,
  buildKeywordRule,
  mergeWithDefaults,
  redactConfigSecrets,
  restoreUnchangedSecrets,
} from "../config/defaults";
import { D1Repository } from "../db/repo";
import {
  auditMessageWithLlm,
  checkKeywordBlocklist,
} from "../moderation/llm";
import { evaluateSchedule } from "../moderation/schedule";
import { QQOfficialClient } from "../qq/client";
import type { Env, QQEntityType } from "../types";
import { executeCronTick } from "./cron";

const VALID_ENTITY_TYPES = new Set<QQEntityType>([
  "group",
  "group_member",
  "c2c_user",
]);

function parsePurgeRange(body: {
  all?: unknown;
  before_ms?: unknown;
}): { ok: true; all: boolean; beforeMs?: number } | { ok: false; error: string } {
  if (body.all === true) {
    return { ok: true, all: true };
  }
  const beforeMs = Number(body.before_ms);
  if (Number.isFinite(beforeMs) && beforeMs > 0) {
    return { ok: true, all: false, beforeMs: Math.trunc(beforeMs) };
  }
  return {
    ok: false,
    error: "请指定清理全部 (all: true) 或有效的截止时间戳 (before_ms)",
  };
}

export interface AdminRouteDeps {
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}

export function createAdminRoutes(deps: AdminRouteDeps = {}) {
  const router = new Hono<{ Bindings: Env }>();

  // --- Auth endpoints ---
  router.get("/auth/me", async (c) => {
    const configured = Boolean(String(c.env.ADMIN_PASSWORD ?? "").trim());
    const authenticated = await isAdminAuthenticated(
      c,
      deps.nowMs ? deps.nowMs() : Date.now()
    );
    return c.json({ configured, authenticated });
  });

  router.post("/auth/login", async (c) => {
    const adminPassword = String(c.env.ADMIN_PASSWORD ?? "").trim();
    if (!adminPassword) {
      return c.json(
        { error: "服务端未配置 ADMIN_PASSWORD Secret，请先通过 wrangler secret put 设置" },
        503
      );
    }
    let body: { password?: string } = {};
    try {
      body = (await c.req.json()) as { password?: string };
    } catch {
      return c.json({ error: "请求体须为 JSON" }, 400);
    }
    const password = String(body.password ?? "");
    if (!password || !timingSafeEqual(password, adminPassword)) {
      return c.json({ error: "管理密码错误" }, 401);
    }

    const token = await createSessionToken(
      c.env,
      deps.nowMs ? deps.nowMs() : Date.now()
    );
    const isSecure = new URL(c.req.url).protocol === "https:";
    c.header("Set-Cookie", buildSessionCookieHeader(token, isSecure));
    return c.json({ ok: true });
  });

  router.post("/auth/logout", async (c) => {
    const isSecure = new URL(c.req.url).protocol === "https:";
    c.header("Set-Cookie", buildClearSessionCookieHeader(isSecure));
    return c.json({ ok: true });
  });

  // --- Auth guard for all management endpoints below ---
  router.use("/*", async (c, next) => {
    if (
      c.req.path.startsWith("/api/auth/") ||
      c.req.path.startsWith("/api/cron/")
    ) {
      return next();
    }
    const ok = await isAdminAuthenticated(
      c,
      deps.nowMs ? deps.nowMs() : Date.now()
    );
    if (!ok) {
      return c.json({ error: "未登录或会话已过期" }, 401);
    }
    return next();
  });

  router.get("/dashboard", async (c) => {
    const repo = new D1Repository(c.env.DB);
    const nowMs = deps.nowMs ? deps.nowMs() : Date.now();
    const [config, stats, pendingRecalls, breakdown, recentLogs] =
      await Promise.all([
        repo.getConfig(),
        repo.getStats(),
        repo.countPendingRecalls(),
        repo.getCategoryBreakdown(),
        repo.listViolationLogs({ page: 1, pageSize: 8 }),
      ]);

    const schedule = evaluateSchedule(config, nowMs);
    const activeCategories = buildActiveCategories(config);

    return c.json({
      enabled: config.enabled,
      schedule,
      active_category_count: Object.keys(activeCategories).length,
      monitored_group_count: config.scope.monitored_group_ids.length,
      audit_all_groups: config.scope.audit_all_groups,
      primary_model: config.llm.primary.model,
      pending_recalls: pendingRecalls,
      stats,
      category_breakdown: breakdown,
      recent_violations: recentLogs.items,
      env_status: {
        has_qq_env: Boolean(c.env.QQ_APP_ID && c.env.QQ_APP_SECRET),
        has_cron_secret: Boolean(c.env.CRON_SECRET),
        verify_qq_signature:
          String(c.env.VERIFY_QQ_SIGNATURE ?? "true").toLowerCase() !== "false",
      },
    });
  });

  router.get("/config", async (c) => {
    const repo = new D1Repository(c.env.DB);
    const config = await repo.getConfig();
    return c.json({ config: redactConfigSecrets(config) });
  });

  router.put("/config", async (c) => {
    const repo = new D1Repository(c.env.DB);
    let raw: unknown;
    try {
      raw = await c.req.json();
    } catch {
      return c.json({ error: "无效的 JSON 配置" }, 400);
    }
    const existing = await repo.getConfig();
    const merged = mergeWithDefaults(raw);
    const withSecrets = restoreUnchangedSecrets(merged, existing);
    const saved = await repo.saveConfig(
      withSecrets,
      deps.nowMs ? deps.nowMs() : Date.now()
    );
    return c.json({ ok: true, config: redactConfigSecrets(saved) });
  });

  router.get("/logs", async (c) => {
    const repo = new D1Repository(c.env.DB);
    const page = Number(c.req.query("page") ?? 1);
    const pageSize = Number(c.req.query("pageSize") ?? 20);
    const result = await repo.listViolationLogs({
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 20,
      group_openid: c.req.query("group_openid") ?? "",
      member_openid: c.req.query("member_openid") ?? "",
      category_key: c.req.query("category_key") ?? "",
      source: c.req.query("source") ?? "",
    });
    return c.json(result);
  });

  router.post("/logs/purge", async (c) => {
    let body: { all?: unknown; before_ms?: unknown; reset_stats?: unknown };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "无效的 JSON 请求体" }, 400);
    }
    const range = parsePurgeRange(body);
    if (!range.ok) {
      return c.json({ error: range.error }, 400);
    }
    const repo = new D1Repository(c.env.DB);
    const res = await repo.purgeViolationLogs({
      all: range.all,
      beforeMs: range.beforeMs,
      resetStats: Boolean(body.reset_stats),
    });
    return c.json({
      ok: true,
      deleted: res.deleted,
      stats_reset: res.statsReset,
    });
  });

  router.get("/recalls", async (c) => {
    const repo = new D1Repository(c.env.DB);
    const items = await repo.listPendingRecalls(50);
    return c.json({ items });
  });

  router.post("/recalls/purge", async (c) => {
    let body: { all?: unknown; before_ms?: unknown; only_finished?: unknown };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "无效的 JSON 请求体" }, 400);
    }
    const range = parsePurgeRange(body);
    if (!range.ok) {
      return c.json({ error: range.error }, 400);
    }
    const repo = new D1Repository(c.env.DB);
    const res = await repo.purgePendingRecalls({
      all: range.all,
      beforeMs: range.beforeMs,
      onlyFinished: Boolean(body.only_finished),
    });
    return c.json({ ok: true, deleted: res.deleted });
  });

  router.post("/recalls/run", async (c) => {
    const result = await executeCronTick(c.env, {
      fetchImpl: deps.fetchImpl,
      nowMs: deps.nowMs ? deps.nowMs() : Date.now(),
    });
    return c.json(result);
  });

  router.post("/test", async (c) => {
    let body: {
      text?: string;
      image_urls?: string[];
      sender_name?: string;
      context_lines?: string[];
    };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "无效的 JSON 请求体" }, 400);
    }

    const text = String(body.text ?? "").trim();
    const imageUrls = Array.isArray(body.image_urls)
      ? body.image_urls.map((u) => String(u ?? "").trim()).filter(Boolean)
      : [];
    if (!text && imageUrls.length === 0) {
      return c.json({ error: "请输入待测试文本或图片 URL" }, 400);
    }

    const repo = new D1Repository(c.env.DB);
    const config = await repo.getConfig();

    const matchedKeyword = checkKeywordBlocklist(
      text,
      config.whitelist_and_filter.keyword_blocklist
    );
    const keywordDecision =
      matchedKeyword !== null
        ? (() => {
            const rule = buildKeywordRule(config);
            return {
              matched: true,
              rule: matchedKeyword,
              decision: {
                violated: true,
                category_key: rule.key,
                category_name: rule.name,
                confidence: 1.0,
                reason: "命中本地敏感词规则",
                action: rule.action,
                mute_minutes: rule.mute_minutes,
                source: "keyword" as const,
              },
            };
          })()
        : { matched: false, rule: null, decision: null };

    const categories = buildActiveCategories(config);
    let llmDecision = null;
    let llmError = "";
    if (Object.keys(categories).length > 0 && config.llm.primary.base_url && config.llm.primary.model) {
      try {
        llmDecision = await auditMessageWithLlm({
          text,
          imageUrls: config.llm.audit_image ? imageUrls : [],
          senderName: String(body.sender_name ?? "测试用户"),
          senderId: "webui_tester",
          contextLines: Array.isArray(body.context_lines)
            ? body.context_lines.map(String)
            : [],
          categories,
          config,
          fetchImpl: deps.fetchImpl ?? fetch,
        });
      } catch (err) {
        llmError = err instanceof Error ? err.message : String(err);
      }
    } else {
      llmError = "未配置主 LLM 或未启用任何违规分类";
    }

    return c.json({
      threshold: config.moderation_policy.confidence_threshold,
      keyword: keywordDecision,
      llm: llmDecision,
      llm_error: llmError,
    });
  });

  router.post("/mute", async (c) => {
    let body: {
      group_openid?: string;
      member_openid?: string;
      mute_minutes?: number;
    };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "无效的 JSON 请求体" }, 400);
    }
    const groupOpenid = String(body.group_openid ?? "").trim();
    const memberOpenid = String(body.member_openid ?? "").trim();
    const rawMinutes = Number(body.mute_minutes);
    if (!groupOpenid || !memberOpenid) {
      return c.json({ error: "请提供 group_openid 与 member_openid" }, 400);
    }
    if (!Number.isFinite(rawMinutes) || rawMinutes < 1 || rawMinutes > 43200) {
      return c.json(
        { error: "禁言时长须为 1 ~ 43200 分钟（最长 30 天）" },
        400
      );
    }
    const muteMinutes = Math.trunc(rawMinutes);
    const repo = new D1Repository(c.env.DB);
    const config = await repo.getConfig();
    const qqClient = new QQOfficialClient(repo, deps.fetchImpl ?? fetch);
    const res = await qqClient.muteGroupMember(
      config,
      c.env,
      groupOpenid,
      memberOpenid,
      muteMinutes
    );
    if (!res.ok) {
      return c.json({ ok: false, error: res.error }, 502);
    }
    return c.json({ ok: true, mute_minutes: muteMinutes });
  });

  router.post("/unmute", async (c) => {
    let body: { group_openid?: string; member_openid?: string };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "无效的 JSON 请求体" }, 400);
    }
    const groupOpenid = String(body.group_openid ?? "").trim();
    const memberOpenid = String(body.member_openid ?? "").trim();
    if (!groupOpenid || !memberOpenid) {
      return c.json({ error: "请提供 group_openid 与 member_openid" }, 400);
    }
    const repo = new D1Repository(c.env.DB);
    const config = await repo.getConfig();
    const qqClient = new QQOfficialClient(repo, deps.fetchImpl ?? fetch);
    const res = await qqClient.unmuteGroupMember(
      config,
      c.env,
      groupOpenid,
      memberOpenid
    );
    if (!res.ok) {
      return c.json({ ok: false, error: res.error }, 502);
    }
    return c.json({ ok: true });
  });

  router.get("/entities", async (c) => {
    const repo = new D1Repository(c.env.DB);
    const rawType = String(c.req.query("type") ?? "").trim();
    const type = VALID_ENTITY_TYPES.has(rawType as QQEntityType)
      ? (rawType as QQEntityType)
      : "";
    const q = c.req.query("q") ?? "";
    const rawLimit = Number(c.req.query("limit") ?? 500);
    const items = await repo.listEntities({
      type,
      q,
      limit: Number.isFinite(rawLimit) ? rawLimit : 500,
    });
    return c.json({ items });
  });

  router.put("/entities/alias", async (c) => {
    let body: { entity_type?: string; openid?: string; alias?: string };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "无效的 JSON 请求体" }, 400);
    }
    const entityType = String(body.entity_type ?? "").trim() as QQEntityType;
    const openid = String(body.openid ?? "").trim();
    const alias = String(body.alias ?? "");
    if (!VALID_ENTITY_TYPES.has(entityType) || !openid) {
      return c.json(
        { error: "请提供有效的 entity_type (group/group_member/c2c_user) 与 openid" },
        400
      );
    }
    const repo = new D1Repository(c.env.DB);
    const item = await repo.updateEntityAlias(
      entityType,
      openid,
      alias,
      deps.nowMs ? deps.nowMs() : Date.now()
    );
    return c.json({ ok: true, item });
  });

  router.delete("/entities", async (c) => {
    let entityType = String(c.req.query("entity_type") ?? "").trim() as QQEntityType;
    let openid = String(c.req.query("openid") ?? "").trim();
    if (!entityType || !openid) {
      try {
        const body = (await c.req.json()) as {
          entity_type?: string;
          openid?: string;
        };
        entityType = String(body.entity_type ?? entityType).trim() as QQEntityType;
        openid = String(body.openid ?? openid).trim();
      } catch {
        // ignore if no JSON body
      }
    }
    if (!VALID_ENTITY_TYPES.has(entityType) || !openid) {
      return c.json({ error: "请提供有效的 entity_type 与 openid" }, 400);
    }
    const repo = new D1Repository(c.env.DB);
    const deleted = await repo.deleteEntity(entityType, openid);
    return c.json({ ok: true, deleted });
  });

  router.post("/entities/purge", async (c) => {
    let body: {
      all?: unknown;
      before_ms?: unknown;
      entity_type?: unknown;
      keep_aliased?: unknown;
    };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: "无效的 JSON 请求体" }, 400);
    }
    const range = parsePurgeRange(body);
    if (!range.ok) {
      return c.json({ error: range.error }, 400);
    }
    const rawType = String(body.entity_type ?? "").trim();
    const entityType = VALID_ENTITY_TYPES.has(rawType as QQEntityType)
      ? (rawType as QQEntityType)
      : "";
    const repo = new D1Repository(c.env.DB);
    const res = await repo.purgeEntities({
      all: range.all,
      beforeMs: range.beforeMs,
      entityType,
      keepAliased: Boolean(body.keep_aliased),
      nowMs: deps.nowMs ? deps.nowMs() : Date.now(),
    });
    return c.json({
      ok: true,
      deleted: res.deleted,
      deleted_memberships: res.deletedMemberships,
    });
  });

  router.post("/entities/sync", async (c) => {
    let body: { group_openid?: string } = {};
    try {
      body = (await c.req.json()) as { group_openid?: string };
    } catch {
      // empty body means sync all known groups
    }

    const repo = new D1Repository(c.env.DB);
    const config = await repo.getConfig();
    const qqClient = new QQOfficialClient(repo, deps.fetchImpl ?? fetch);
    const nowMs = deps.nowMs ? deps.nowMs() : Date.now();

    const targetGroupOpenid = String(body.group_openid ?? "").trim();
    const groupIds = targetGroupOpenid
      ? [targetGroupOpenid]
      : (await repo.listEntities({ type: "group", limit: 25 })).map(
          (g) => g.openid
        );

    const results: Array<{
      group_openid: string;
      ok: boolean;
      group_name: string;
      error: string;
    }> = [];

    let syncedGroups = 0;
    let failedGroups = 0;

    for (const gid of groupIds) {
      const info = await qqClient.getGroupInfo(config, c.env, gid);
      if (info.ok && info.group_name) {
        await repo.updateEntityName("group", gid, info.group_name, nowMs);
        syncedGroups++;
        results.push({
          group_openid: gid,
          ok: true,
          group_name: info.group_name,
          error: "",
        });
      } else {
        failedGroups++;
        results.push({
          group_openid: gid,
          ok: false,
          group_name: "",
          error: info.error || "接口未返回 group_name 字段",
        });
      }
    }

    return c.json({
      ok: failedGroups === 0 || syncedGroups > 0,
      total: groupIds.length,
      synced_groups: syncedGroups,
      failed_groups: failedGroups,
      results,
    });
  });

  return router;
}
