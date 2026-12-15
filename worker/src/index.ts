import { Hono } from "hono";
import { createAdminRoutes } from "./routes/admin";
import { createCronRoutes, executeCronTick } from "./routes/cron";
import { createWebhookRoutes } from "./routes/webhook";
import type { Env } from "./types";

export interface AppFactoryDeps {
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  awaitWebhookBackground?: boolean;
}

export function createApp(deps: AppFactoryDeps = {}) {
  const app = new Hono<{ Bindings: Env }>();

  app.onError((err, c) => {
    console.error("[AI-Inspection] Unhandled request error:", err);
    return c.json(
      {
        error: err instanceof Error ? err.message : String(err),
      },
      500
    );
  });

  app.get("/health", (c) => {
    return c.json({ status: "ok", service: "ai-inspection-worker" });
  });

  app.route(
    "/webhook",
    createWebhookRoutes({
      fetchImpl: deps.fetchImpl,
      nowMs: deps.nowMs,
      awaitBackground: deps.awaitWebhookBackground,
    })
  );

  app.route(
    "/api/cron",
    createCronRoutes({
      fetchImpl: deps.fetchImpl,
      nowMs: deps.nowMs,
    })
  );

  app.route(
    "/api",
    createAdminRoutes({
      fetchImpl: deps.fetchImpl,
      nowMs: deps.nowMs,
    })
  );

  app.all("*", async (c) => {
    if (c.env.ASSETS) {
      return c.env.ASSETS.fetch(c.req.raw);
    }
    return c.json({ error: "Not Found" }, 404);
  });

  return app;
}

export function createWorkerHandler(deps: AppFactoryDeps = {}) {
  const app = createApp(deps);
  return {
    fetch: (request: Request, env: Env, ctx?: ExecutionContext) =>
      app.fetch(request, env, ctx),
    scheduled: (
      controller: ScheduledController,
      env: Env,
      ctx: ExecutionContext
    ) => {
      const task = executeCronTick(env, {
        fetchImpl: deps.fetchImpl,
        nowMs: deps.nowMs ? deps.nowMs() : Date.now(),
      })
        .then((res) => {
          if (res.processed > 0 || res.housekeeping.ran) {
            console.log(
              `[AI-Inspection] 原生 Cron (${controller.cron}) 执行完成: processed=${res.processed}, recalled=${res.recalled}, expired=${res.expired}, failed=${res.failed}, housekeeping=${res.housekeeping.ran}`
            );
          }
        })
        .catch((err) => {
          console.error("[AI-Inspection] 原生 Cron 执行异常:", err);
        });
      ctx.waitUntil(task);
    },
  };
}

export default createWorkerHandler();
