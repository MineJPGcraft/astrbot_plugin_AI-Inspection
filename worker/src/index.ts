import { Hono } from "hono";
import { createAdminRoutes } from "./routes/admin";
import { createCronRoutes } from "./routes/cron";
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

const app = createApp();
export default app;
