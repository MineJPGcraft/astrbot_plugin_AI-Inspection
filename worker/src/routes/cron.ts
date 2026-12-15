import { type Context, Hono } from "hono";
import { isCronAuthorized } from "../auth";
import { D1Repository } from "../db/repo";
import { QQOfficialClient } from "../qq/client";
import type { Env } from "../types";

const MAX_RECALL_AGE_MS = 130_000; // QQ self-message recall limit is ~2 minutes
const MAX_RECALL_ATTEMPTS = 3;

export interface CronTickResult {
  ok: boolean;
  processed: number;
  recalled: number;
  expired: number;
  failed: number;
  retried: number;
  housekeeping: { ran: boolean; deleted: Record<string, number> };
}

export async function executeCronTick(
  env: Env,
  opts: { fetchImpl?: typeof fetch; nowMs?: number } = {}
): Promise<CronTickResult> {
  const repo = new D1Repository(env.DB);
  const qqClient = new QQOfficialClient(repo, opts.fetchImpl ?? fetch);
  const nowMs = opts.nowMs ?? Date.now();
  const config = await repo.getConfig();

  const dueRecalls = await repo.getDuePendingRecalls(nowMs, 30);
  let recalled = 0;
  let expired = 0;
  let failed = 0;
  let retried = 0;

  for (const item of dueRecalls) {
    if (nowMs - item.created_at > MAX_RECALL_AGE_MS) {
      await repo.updatePendingRecallStatus(
        item.id,
        "expired",
        item.attempts,
        "已超过 QQ 官方 2 分钟消息撤回时限"
      );
      expired++;
      continue;
    }

    const res = await qqClient.recallGroupMessage(
      config,
      env,
      item.group_openid,
      item.message_id
    );
    const nextAttempts = item.attempts + 1;

    if (res.ok) {
      await repo.updatePendingRecallStatus(item.id, "done", nextAttempts, "");
      recalled++;
    } else {
      const permanent =
        nextAttempts >= MAX_RECALL_ATTEMPTS ||
        /HTTP 403|HTTP 404|权限/.test(res.error);
      await repo.updatePendingRecallStatus(
        item.id,
        permanent ? "failed" : "pending",
        nextAttempts,
        res.error
      );
      if (permanent) {
        failed++;
      } else {
        retried++;
      }
    }
  }

  const housekeeping = await repo.maybeRunHousekeeping(nowMs);

  return {
    ok: true,
    processed: dueRecalls.length,
    recalled,
    expired,
    failed,
    retried,
    housekeeping,
  };
}

export interface CronRouteDeps {
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}

export function createCronRoutes(deps: CronRouteDeps = {}) {
  const router = new Hono<{ Bindings: Env }>();

  const handleTick = async (c: Context<{ Bindings: Env }>) => {
    const auth = isCronAuthorized(c);
    if (!auth.configured) {
      return c.json(
        { error: "未配置 CRON_SECRET 环境变量，拒绝执行外部 Cron 请求" },
        503
      );
    }
    if (!auth.authorized) {
      return c.json({ error: "无效的 Cron 鉴权令牌" }, 401);
    }

    const result = await executeCronTick(c.env, {
      fetchImpl: deps.fetchImpl,
      nowMs: deps.nowMs ? deps.nowMs() : Date.now(),
    });
    return c.json(result);
  };

  router.post("/tick", handleTick);
  router.get("/tick", handleTick);

  return router;
}
