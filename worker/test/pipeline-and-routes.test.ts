import { describe, expect, it } from "vitest";
import { createDefaultConfig, MASKED_SECRET } from "../src/config/defaults";
import { D1Repository } from "../src/db/repo";
import { createApp, createWorkerHandler } from "../src/index";
import { TOOL_NAME } from "../src/moderation/llm";
import { signQQValidation } from "../src/qq/signature";
import type { Env } from "../src/types";
import { createMockD1 } from "./helpers/mock-d1";

interface RecordedRequest {
  method: string;
  url: string;
  body: unknown;
}

function createTestHarness(initialNowMs = Date.parse("2026-12-15T14:00:00+08:00")) {
  let currentNow = initialNowMs;
  const db = createMockD1();
  const repo = new D1Repository(db);
  const requests: RecordedRequest[] = [];
  let llmVerdict = {
    violated: true,
    category: "spam_ad",
    confidence: 0.91,
    reason: "包含引流广告内容",
  };
  let recallShouldFail = false;

  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    let body: unknown = null;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    requests.push({ method, url, body });

    if (url.includes("getAppAccessToken")) {
      return new Response(
        JSON.stringify({ access_token: "mock_qq_token", expires_in: 7200 }),
        { status: 200 }
      );
    }
    if (url.includes("/chat/completions")) {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                tool_calls: [
                  {
                    function: {
                      name: TOOL_NAME,
                      arguments: JSON.stringify(llmVerdict),
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }
    if (method === "DELETE" && url.includes("/messages/")) {
      if (recallShouldFail) {
        return new Response(JSON.stringify({ message: "temp error" }), {
          status: 500,
        });
      }
      return new Response(null, { status: 204 });
    }
    if (method === "POST" && url.includes("/restrict_chat_setting")) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (method === "POST" && url.includes("/messages")) {
      return new Response(JSON.stringify({ id: "BOT_NOTICE_MSG_999" }), {
        status: 200,
      });
    }
    if (method === "GET" && url.includes("/v2/groups/") && url.endsWith("/info")) {
      const m = url.match(/\/v2\/groups\/([^/]+)\/info$/);
      const gid = m ? decodeURIComponent(m[1]) : "UNKNOWN";
      return new Response(
        JSON.stringify({
          group_openid: gid,
          group_name: `QQ群-${gid}`,
          group_member_num: 42,
        }),
        { status: 200 }
      );
    }
    if (url.startsWith("https://img.qq.test/")) {
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { "Content-Type": "image/png" },
      });
    }
    return new Response("not found", { status: 404 });
  };

  const env: Env = {
    DB: db,
    QQ_APP_ID: "102000123",
    QQ_APP_SECRET: "test_secret_key_for_ed25519",
    ADMIN_PASSWORD: "super_admin_password",
    CRON_SECRET: "super_cron_secret",
    ADMIN_OPENIDS: "ADMIN_OPENID_1",
    VERIFY_QQ_SIGNATURE: "true",
  };

  const app = createApp({
    fetchImpl: mockFetch,
    nowMs: () => currentNow,
    awaitWebhookBackground: true,
  });

  async function sendSignedWebhook(payload: Record<string, unknown>) {
    const raw = JSON.stringify(payload);
    const ts = String(Math.floor(currentNow / 1000));
    const sig = await signQQValidation(env.QQ_APP_SECRET!, ts, raw);
    return app.fetch(
      new Request("https://bot.example.com/webhook/qq", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Signature-Timestamp": ts,
          "X-Signature-Ed25519": sig,
        },
        body: raw,
      }),
      env
    );
  }

  return {
    app,
    env,
    repo,
    requests,
    sendSignedWebhook,
    setNow: (ms: number) => {
      currentNow = ms;
    },
    setLlmVerdict: (v: typeof llmVerdict) => {
      llmVerdict = v;
    },
    setRecallShouldFail: (v: boolean) => {
      recallShouldFail = v;
    },
  };
}

describe("Standalone Worker End-to-End Integration", () => {
  it("handles QQ op=13 validation challenge and rejects invalid signature", async () => {
    const { app, env } = createTestHarness();

    const op13Resp = await app.fetch(
      new Request("https://bot.example.com/webhook/qq", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          op: 13,
          d: { plain_token: "hello_qq", event_ts: "1735000123" },
        }),
      }),
      env
    );
    expect(op13Resp.status).toBe(200);
    const data = (await op13Resp.json()) as {
      plain_token: string;
      signature: string;
    };
    expect(data.plain_token).toBe("hello_qq");
    expect(data.signature).toMatch(/^[0-9a-f]{128}$/);

    // Invalid signature on op=0 should return 401
    const badResp = await app.fetch(
      new Request("https://bot.example.com/webhook/qq", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Signature-Timestamp": "1735000123",
          "X-Signature-Ed25519": "00".repeat(64),
        },
        body: JSON.stringify({ op: 0, t: "GROUP_MESSAGE_CREATE", d: {} }),
      }),
      env
    );
    expect(badResp.status).toBe(401);
  });

  it("enforces idempotency, keyword blocklist, privileged admin protection, escalation, fixed QQ notifications, and external Cron recall", async () => {
    const h = createTestHarness();
    const cfg = createDefaultConfig();
    cfg.scope.monitored_group_ids = ["GROUP_A"];
    cfg.llm.primary = {
      base_url: "https://llm.test/v1",
      api_key: "sk-test",
      model: "gpt-test",
    };
    cfg.moderation_policy.auto_delete_notice_seconds = 30;
    cfg.moderation_policy.admin_notify_targets = [
      { type: "group", openid: "ADMIN_GROUP_1", label: "管理群" },
      { type: "user", openid: "ADMIN_USER_1", label: "群主私聊" },
    ];
    cfg.whitelist_and_filter.exempt_group_admins = false; // test protection branch
    cfg.whitelist_and_filter.keyword_blocklist = ["违禁词"];
    cfg.whitelist_and_filter.keyword_category_name = "自定义敏感词";
    cfg.whitelist_and_filter.keyword_action = "recall_only";
    cfg.escalation.enabled = true;
    cfg.escalation.threshold_count = 2;
    cfg.escalation.escalate_mute_minutes = 90;
    await h.repo.saveConfig(cfg);

    // 1) Normal member hits local keyword blocklist (recall_only, no mute yet)
    const msg1 = {
      op: 0,
      id: "EV_1",
      t: "GROUP_MESSAGE_CREATE",
      d: {
        id: "MSG_1",
        group_openid: "GROUP_A",
        content: "这是违禁词测试",
        author: { member_openid: "USER_1", username: "张三", member_role: "member" },
      },
    };
    const r1 = await h.sendSignedWebhook(msg1);
    expect(r1.status).toBe(200);

    // Duplicate event EV_1 must be ignored
    const prevCount = h.requests.length;
    await h.sendSignedWebhook(msg1);
    expect(h.requests.length).toBe(prevCount);

    // Verify recall called, mute NOT called, group notice sent, admin group & C2C notified
    expect(
      h.requests.some(
        (r) => r.method === "DELETE" && r.url.includes("/groups/GROUP_A/messages/MSG_1")
      )
    ).toBe(true);
    expect(
      h.requests.some((r) => r.url.includes("/restrict_chat_setting"))
    ).toBe(false);
    const adminGroupNotify = h.requests.find((r) =>
      r.url.includes("/groups/ADMIN_GROUP_1/messages")
    );
    const adminUserNotify = h.requests.find((r) =>
      r.url.includes("/users/ADMIN_USER_1/messages")
    );
    expect(adminGroupNotify).toBeDefined();
    expect(adminUserNotify).toBeDefined();
    expect(
      String((adminUserNotify?.body as { content?: string })?.content ?? "")
    ).toContain("来源群: QQ群-GROUP_A (GROUP_A)");

    // Pending recall queued in D1
    expect(await h.repo.countPendingRecalls()).toBe(1);

    // 2) Same member violates a 2nd time -> triggers escalation mute (90m)
    await h.sendSignedWebhook({
      op: 0,
      id: "EV_2",
      t: "GROUP_MESSAGE_CREATE",
      d: {
        id: "MSG_2",
        group_openid: "GROUP_A",
        content: "第二次发违禁词",
        author: { member_openid: "USER_1", username: "张三", member_role: "member" },
      },
    });
    expect(
      h.requests.some((r) => r.url.includes("/restrict_chat_setting"))
    ).toBe(true);

    // 3) Group owner violates when exempt_group_admins=false -> NEVER recall/mute or send group warning
    const reqBeforeOwner = h.requests.length;
    await h.sendSignedWebhook({
      op: 0,
      id: "EV_OWNER",
      t: "GROUP_MESSAGE_CREATE",
      d: {
        id: "MSG_OWNER",
        group_openid: "GROUP_A",
        content: "群主测试违禁词",
        author: { member_openid: "OWNER_1", username: "群主", member_role: "owner" },
      },
    });
    const ownerReqs = h.requests.slice(reqBeforeOwner);
    expect(ownerReqs.some((r) => r.method === "DELETE")).toBe(false);
    expect(ownerReqs.some((r) => r.url.includes("/restrict_chat_setting"))).toBe(
      false
    );
    expect(ownerReqs.some((r) => r.url.includes("/groups/GROUP_A/messages"))).toBe(
      false
    );
    // Admin alert still sent
    expect(ownerReqs.some((r) => r.url.includes("/users/ADMIN_USER_1/messages"))).toBe(
      true
    );

    // 4) External Cron Trigger auth check + delayed recall execution
    const unauthCron = await h.app.fetch(
      new Request("https://bot.example.com/api/cron/tick", { method: "POST" }),
      h.env
    );
    expect(unauthCron.status).toBe(401);

    // Advance time by 35 seconds so pending recalls are due
    h.setNow(Date.parse("2026-12-15T14:00:35+08:00"));
    const cronResp = await h.app.fetch(
      new Request("https://bot.example.com/api/cron/tick", {
        method: "POST",
        headers: { Authorization: "Bearer super_cron_secret" },
      }),
      h.env
    );
    expect(cronResp.status).toBe(200);
    const cronBody = (await cronResp.json()) as {
      processed: number;
      recalled: number;
    };
    expect(cronBody.processed).toBe(2);
    expect(cronBody.recalled).toBe(2);
    expect(await h.repo.countPendingRecalls()).toBe(0);
  });

  it("does not bypass image moderation when text matches keyword_allowlist", async () => {
    const h = createTestHarness();
    const cfg = createDefaultConfig();
    cfg.scope.monitored_group_ids = ["GROUP_IMG"];
    cfg.whitelist_and_filter.keyword_allowlist = ["早安"];
    cfg.llm.primary = {
      base_url: "https://llm.test/v1",
      api_key: "sk-test",
      model: "gpt-vision",
    };
    await h.repo.saveConfig(cfg);

    await h.sendSignedWebhook({
      op: 0,
      id: "EV_IMG_1",
      t: "GROUP_MESSAGE_CREATE",
      d: {
        id: "MSG_IMG_1",
        group_openid: "GROUP_IMG",
        content: "早安",
        attachments: [
          { content_type: "image/png", url: "https://img.qq.test/ad.png" },
        ],
        author: { member_openid: "U_IMG", username: "图广告", member_role: "member" },
      },
    });

    // Must have called LLM instead of allowlisting!
    expect(
      h.requests.some((r) => r.url.includes("/chat/completions"))
    ).toBe(true);
  });

  it("supports /audit commands and Admin WebUI auth + secret masking", async () => {
    const h = createTestHarness();

    // /audit enable from configured ADMIN_OPENID_1
    await h.sendSignedWebhook({
      op: 0,
      id: "EV_CMD_1",
      t: "GROUP_MESSAGE_CREATE",
      d: {
        id: "MSG_CMD_1",
        group_openid: "GROUP_NEW",
        content: "/audit enable",
        author: { member_openid: "ADMIN_OPENID_1", username: "管理", member_role: "admin" },
      },
    });
    const updatedCfg = await h.repo.getConfig();
    expect(updatedCfg.scope.monitored_group_ids).toContain("GROUP_NEW");

    // Admin API rejects unauthenticated access
    const unauth = await h.app.fetch(
      new Request("https://bot.example.com/api/config"),
      h.env
    );
    expect(unauth.status).toBe(401);

    // Login -> receives Set-Cookie
    const loginResp = await h.app.fetch(
      new Request("https://bot.example.com/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "super_admin_password" }),
      }),
      h.env
    );
    expect(loginResp.status).toBe(200);
    const cookie = loginResp.headers.get("Set-Cookie")!.split(";")[0];

    // Save config with real API key -> GET returns masked secret -> PUT with masked keeps real secret
    const cfg = createDefaultConfig();
    cfg.llm.primary.api_key = "sk-real-secret-999";
    const putResp = await h.app.fetch(
      new Request("https://bot.example.com/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify(cfg),
      }),
      h.env
    );
    expect(putResp.status).toBe(200);
    const putJson = (await putResp.json()) as { config: typeof cfg };
    expect(putJson.config.llm.primary.api_key).toBe(MASKED_SECRET);

    // Save again sending masked placeholder -> real secret preserved in D1
    putJson.config.enabled = false;
    await h.app.fetch(
      new Request("https://bot.example.com/api/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify(putJson.config),
      }),
      h.env
    );
    const rawInDb = await h.repo.getConfig();
    expect(rawInDb.enabled).toBe(false);
    expect(rawInDb.llm.primary.api_key).toBe("sk-real-secret-999");
  });

  it("auto-initializes tables on an unmigrated D1 database and returns clear JSON error if DB binding is missing", async () => {
    const emptyDb = createMockD1({ skipMigration: true });
    const app = createApp();
    const env: Env = {
      DB: emptyDb,
      ADMIN_PASSWORD: "pw",
    };

    const headers = { Authorization: "Bearer pw" };
    const [dash, cfg, logs, recalls] = await Promise.all([
      app.fetch(new Request("https://bot.example.com/api/dashboard", { headers }), env),
      app.fetch(new Request("https://bot.example.com/api/config", { headers }), env),
      app.fetch(new Request("https://bot.example.com/api/logs?page=1", { headers }), env),
      app.fetch(new Request("https://bot.example.com/api/recalls", { headers }), env),
    ]);

    expect(dash.status).toBe(200);
    expect(cfg.status).toBe(200);
    expect(logs.status).toBe(200);
    expect(recalls.status).toBe(200);

    // Missing env.DB binding should return clear diagnostic JSON 500
    const noDbEnv = { ADMIN_PASSWORD: "pw" } as unknown as Env;
    const noDbResp = await app.fetch(
      new Request("https://bot.example.com/api/dashboard", { headers }),
      noDbEnv
    );
    expect(noDbResp.status).toBe(500);
    const noDbBody = (await noDbResp.json()) as { error: string };
    expect(noDbBody.error).toContain("env.DB");
  });

  it("handles leading-space @bot /audit commands and replies with bootstrap hint when no admins are configured", async () => {
    const h = createTestHarness();
    h.env.ADMIN_OPENIDS = "";

    await h.sendSignedWebhook({
      op: 0,
      id: "EV_AT_CMD",
      t: "GROUP_AT_MESSAGE_CREATE",
      d: {
        id: "MSG_AT_1",
        group_openid: "GROUP_X",
        content: "  <@!1906240487>   /audit status ",
        author: { member_openid: "NEW_USER_1", username: "新管理", member_role: "owner" },
      },
    });

    const sent = h.requests.find(
      (r) => r.method === "POST" && r.url.includes("/groups/GROUP_X/messages")
    );
    expect(sent).toBeDefined();
    expect(String((sent?.body as { content?: string })?.content ?? "")).toContain(
      "NEW_USER_1"
    );
  });

  it("never invokes fetch with QQOfficialClient as `this` (workerd Illegal invocation guard)", async () => {
    const db = createMockD1();
    const repo = new D1Repository(db);
    const { QQOfficialClient } = await import("../src/qq/client");

    const strictFetch = async function (
      this: unknown,
      input: RequestInfo | URL
    ): Promise<Response> {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation");
      }
      if (String(input).includes("getAppAccessToken")) {
        return new Response(
          JSON.stringify({ access_token: "tok_ok", expires_in: 7200 }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ id: "MSG_OK" }), { status: 200 });
    } as typeof fetch;

    const client = new QQOfficialClient(repo, strictFetch);
    const res = await client.sendC2CTextMessage(
      createDefaultConfig(),
      { DB: db, QQ_APP_ID: "123", QQ_APP_SECRET: "sec" },
      "USER_1",
      "hello"
    );
    expect(res.ok).toBe(true);
    expect(res.sentId).toBe("MSG_OK");
  });

  it("persists seen QQ groups, members, and C2C users for dropdown selection and supports alias editing", async () => {
    const h = createTestHarness();
    const headers = {
      Authorization: "Bearer super_admin_password",
      "Content-Type": "application/json",
    };

    // Even when group is NOT monitored yet, receiving a group message should persist group + member
    await h.sendSignedWebhook({
      op: 0,
      id: "EV_ENT_GRP_1",
      t: "GROUP_MESSAGE_CREATE",
      d: {
        id: "MSG_ENT_1",
        group_openid: "GRP_UNMONITORED_1",
        group_name: "测试技术群",
        content: "大家好，这是一条普通消息",
        author: {
          member_openid: "MEM_ALICE",
          username: "爱丽丝",
          member_role: "admin",
        },
      },
    });

    // C2C message (even non-/audit) should persist c2c_user
    await h.sendSignedWebhook({
      op: 0,
      id: "EV_ENT_C2C_1",
      t: "C2C_MESSAGE_CREATE",
      d: {
        id: "MSG_ENT_C2C_1",
        content: "你好机器人",
        author: {
          user_openid: "C2C_BOB",
          username: "鲍勃",
        },
      },
    });

    const listResp = await h.app.fetch(
      new Request("https://bot.example.com/api/entities", { headers }),
      h.env
    );
    expect(listResp.status).toBe(200);
    const listBody = (await listResp.json()) as {
      items: Array<{
        entity_type: string;
        openid: string;
        name: string;
        alias: string;
        last_group_openid: string;
        last_role: string;
        last_preview: string;
        message_count: number;
      }>;
    };

    const grp = listBody.items.find(
      (i) => i.entity_type === "group" && i.openid === "GRP_UNMONITORED_1"
    );
    const mem = listBody.items.find(
      (i) => i.entity_type === "group_member" && i.openid === "MEM_ALICE"
    );
    const c2c = listBody.items.find(
      (i) => i.entity_type === "c2c_user" && i.openid === "C2C_BOB"
    );

    expect(grp).toBeDefined();
    expect(grp?.name).toBe("测试技术群");
    expect(grp?.last_preview).toContain("爱丽丝");
    expect(mem).toBeDefined();
    expect(mem?.name).toBe("爱丽丝");
    expect(mem?.last_group_openid).toBe("GRP_UNMONITORED_1");
    expect(mem?.last_role).toBe("admin");
    expect(c2c).toBeDefined();
    expect(c2c?.name).toBe("鲍勃");

    // Set custom alias on group and ensure subsequent messages do NOT overwrite alias
    const aliasResp = await h.app.fetch(
      new Request("https://bot.example.com/api/entities/alias", {
        method: "PUT",
        headers,
        body: JSON.stringify({
          entity_type: "group",
          openid: "GRP_UNMONITORED_1",
          alias: "我的核心群",
        }),
      }),
      h.env
    );
    expect(aliasResp.status).toBe(200);

    await h.sendSignedWebhook({
      op: 0,
      id: "EV_ENT_GRP_2",
      t: "GROUP_MESSAGE_CREATE",
      d: {
        id: "MSG_ENT_2",
        group_openid: "GRP_UNMONITORED_1",
        content: "第二条消息",
        author: { member_openid: "MEM_ALICE" },
      },
    });

    const listResp2 = await h.app.fetch(
      new Request("https://bot.example.com/api/entities?type=group", { headers }),
      h.env
    );
    const listBody2 = (await listResp2.json()) as {
      items: Array<{ openid: string; alias: string; name: string; message_count: number }>;
    };
    expect(listBody2.items).toHaveLength(1);
    expect(listBody2.items[0].alias).toBe("我的核心群");
    expect(listBody2.items[0].name).toBe("测试技术群");
    expect(listBody2.items[0].message_count).toBe(2);

    // Delete entity
    const delResp = await h.app.fetch(
      new Request(
        "https://bot.example.com/api/entities?entity_type=c2c_user&openid=C2C_BOB",
        { method: "DELETE", headers }
      ),
      h.env
    );
    expect(delResp.status).toBe(200);
    const afterDel = await h.repo.listEntities({ type: "c2c_user" });
    expect(afterDel).toHaveLength(0);
  });

  it("auto-fetches group names via /v2/groups/{id}/info, supports manual sync, and tracks per-group member roles independently", async () => {
    const h = createTestHarness();
    const headers = {
      Authorization: "Bearer super_admin_password",
      "Content-Type": "application/json",
    };

    // Same member USER_MULTI is admin in GRP_ONE, but plain member in GRP_TWO (no group_name in webhook payload)
    await h.sendSignedWebhook({
      op: 0,
      id: "EV_MULTI_1",
      t: "GROUP_MESSAGE_CREATE",
      d: {
        id: "MSG_M_1",
        group_openid: "GRP_ONE",
        content: "群1消息",
        author: {
          member_openid: "USER_MULTI",
          username: "跨群成员",
          member_role: "admin",
        },
      },
    });

    await h.sendSignedWebhook({
      op: 0,
      id: "EV_MULTI_2",
      t: "GROUP_MESSAGE_CREATE",
      d: {
        id: "MSG_M_2",
        group_openid: "GRP_TWO",
        content: "群2消息",
        author: {
          member_openid: "USER_MULTI",
          username: "跨群成员",
          member_role: "member",
        },
      },
    });

    // Should have automatically fetched group names via GET /v2/groups/{id}/info
    expect(
      h.requests.some(
        (r) => r.method === "GET" && r.url.endsWith("/v2/groups/GRP_ONE/info")
      )
    ).toBe(true);
    expect(
      h.requests.some(
        (r) => r.method === "GET" && r.url.endsWith("/v2/groups/GRP_TWO/info")
      )
    ).toBe(true);

    const listResp = await h.app.fetch(
      new Request("https://bot.example.com/api/entities", { headers }),
      h.env
    );
    expect(listResp.status).toBe(200);
    const { items } = (await listResp.json()) as {
      items: Array<{
        entity_type: string;
        openid: string;
        name: string;
        memberships?: Array<{ group_openid: string; role: string }>;
      }>;
    };

    const g1 = items.find(
      (i) => i.entity_type === "group" && i.openid === "GRP_ONE"
    );
    const g2 = items.find(
      (i) => i.entity_type === "group" && i.openid === "GRP_TWO"
    );
    expect(g1?.name).toBe("QQ群-GRP_ONE");
    expect(g2?.name).toBe("QQ群-GRP_TWO");

    // Verify per-group roles are preserved independently without overwriting each other
    const member = items.find(
      (i) => i.entity_type === "group_member" && i.openid === "USER_MULTI"
    );
    expect(member?.memberships).toBeDefined();
    const roleInG1 = member?.memberships?.find(
      (m) => m.group_openid === "GRP_ONE"
    )?.role;
    const roleInG2 = member?.memberships?.find(
      (m) => m.group_openid === "GRP_TWO"
    )?.role;
    expect(roleInG1).toBe("admin");
    expect(roleInG2).toBe("member");

    // Manual sync endpoint works cleanly
    const syncResp = await h.app.fetch(
      new Request("https://bot.example.com/api/entities/sync", {
        method: "POST",
        headers,
        body: JSON.stringify({ group_openid: "GRP_ONE" }),
      }),
      h.env
    );
    expect(syncResp.status).toBe(200);
    const syncData = (await syncResp.json()) as {
      ok: boolean;
      synced_groups: number;
      failed_groups: number;
    };
    expect(syncData.ok).toBe(true);
    expect(syncData.synced_groups).toBe(1);
    expect(syncData.failed_groups).toBe(0);
  });

  it("supports manual time-based and full purge for violation logs, pending recalls, and QQ entities", async () => {
    const tOld = Date.parse("2026-12-01T10:00:00+08:00");
    const tCutoff = Date.parse("2026-12-10T00:00:00+08:00");
    const tNew = Date.parse("2026-12-15T10:00:00+08:00");
    const h = createTestHarness(tOld);
    const headers = {
      Authorization: "Bearer super_admin_password",
      "Content-Type": "application/json",
    };

    // Seed old & new violation logs + runtime stats
    await h.repo.bumpStat("total_checked", 5);
    await h.repo.insertViolationLog({
      group_openid: "G_OLD",
      member_openid: "M_OLD",
      sender_name: "旧用户",
      member_role: "member",
      message_id: "MSG_OLD",
      message_preview: "old",
      image_count: 0,
      category_key: "spam_ad",
      category_name: "广告",
      confidence: 0.9,
      reason: "old",
      source: "llm",
      final_action: "recall_only",
      mute_minutes: 0,
      recalled: true,
      recall_error: "",
      muted: false,
      mute_error: "",
      escalated: false,
      violation_count: 1,
      is_privileged: false,
      punishment_skipped_reason: "",
      created_at: tOld,
    });
    await h.repo.insertViolationLog({
      group_openid: "G_NEW",
      member_openid: "M_NEW",
      sender_name: "新用户",
      member_role: "member",
      message_id: "MSG_NEW",
      message_preview: "new",
      image_count: 0,
      category_key: "spam_ad",
      category_name: "广告",
      confidence: 0.9,
      reason: "new",
      source: "llm",
      final_action: "recall_only",
      mute_minutes: 0,
      recalled: true,
      recall_error: "",
      muted: false,
      mute_error: "",
      escalated: false,
      violation_count: 1,
      is_privileged: false,
      punishment_skipped_reason: "",
      created_at: tNew,
    });

    // Reject purge without all=true or valid before_ms
    const badPurge = await h.app.fetch(
      new Request("https://bot.example.com/api/logs/purge", {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      }),
      h.env
    );
    expect(badPurge.status).toBe(400);

    // Purge logs before tCutoff -> deletes old, keeps new
    const purgeOldLogs = await h.app.fetch(
      new Request("https://bot.example.com/api/logs/purge", {
        method: "POST",
        headers,
        body: JSON.stringify({ before_ms: tCutoff }),
      }),
      h.env
    );
    expect(purgeOldLogs.status).toBe(200);
    expect(((await purgeOldLogs.json()) as { deleted: number }).deleted).toBe(1);
    expect((await h.repo.listViolationLogs()).total).toBe(1);

    // Purge all logs with reset_stats=true
    const purgeAllLogs = await h.app.fetch(
      new Request("https://bot.example.com/api/logs/purge", {
        method: "POST",
        headers,
        body: JSON.stringify({ all: true, reset_stats: true }),
      }),
      h.env
    );
    expect(purgeAllLogs.status).toBe(200);
    expect((await h.repo.listViolationLogs()).total).toBe(0);
    expect((await h.repo.getStats()).total_checked).toBe(0);

    // Seed recalls: 1 old done, 1 old pending, 1 new pending
    await h.repo.enqueuePendingRecall("G_OLD", "R_OLD_DONE", 30, tOld);
    await h.repo.enqueuePendingRecall("G_OLD", "R_OLD_PENDING", 30, tOld);
    await h.repo.enqueuePendingRecall("G_NEW", "R_NEW_PENDING", 30, tNew);
    const recallsInit = await h.repo.listPendingRecalls(10);
    const oldDoneRow = recallsInit.find((r) => r.message_id === "R_OLD_DONE")!;
    await h.repo.updatePendingRecallStatus(oldDoneRow.id, "done", 1, "");

    // Purge recalls before tCutoff with only_finished=true -> deletes only R_OLD_DONE
    const purgeFinishedRecalls = await h.app.fetch(
      new Request("https://bot.example.com/api/recalls/purge", {
        method: "POST",
        headers,
        body: JSON.stringify({ before_ms: tCutoff, only_finished: true }),
      }),
      h.env
    );
    expect(purgeFinishedRecalls.status).toBe(200);
    expect(
      ((await purgeFinishedRecalls.json()) as { deleted: number }).deleted
    ).toBe(1);
    expect((await h.repo.listPendingRecalls(10)).length).toBe(2);

    // Purge all recalls including pending
    const purgeAllRecalls = await h.app.fetch(
      new Request("https://bot.example.com/api/recalls/purge", {
        method: "POST",
        headers,
        body: JSON.stringify({ all: true, only_finished: false }),
      }),
      h.env
    );
    expect(purgeAllRecalls.status).toBe(200);
    expect((await h.repo.listPendingRecalls(10)).length).toBe(0);

    // Seed entities: old unaliased group/member, old aliased group, new group/member
    await h.repo.recordGroupInteraction({
      groupOpenid: "G_OLD_UNALIASED",
      memberOpenid: "M_OLD_1",
      memberName: "旧成员",
      memberRole: "member",
      nowMs: tOld,
    });
    await h.repo.recordGroupInteraction({
      groupOpenid: "G_OLD_ALIASED",
      memberOpenid: "M_NEW_1",
      memberName: "活跃成员",
      memberRole: "admin",
      nowMs: tNew,
    });
    await h.repo.updateEntityAlias("group", "G_OLD_ALIASED", "核心群", tOld);
    // Force G_OLD_ALIASED last_seen_at to tOld to test keep_aliased protection
    await h.env.DB.prepare(
      "UPDATE qq_entities SET last_seen_at = ? WHERE entity_type = 'group' AND openid = 'G_OLD_ALIASED'"
    )
      .bind(tOld)
      .run();

    // Purge entities before tCutoff with keep_aliased=true -> keeps G_OLD_ALIASED & M_NEW_1, deletes G_OLD_UNALIASED & M_OLD_1
    const purgeOldEntities = await h.app.fetch(
      new Request("https://bot.example.com/api/entities/purge", {
        method: "POST",
        headers,
        body: JSON.stringify({ before_ms: tCutoff, keep_aliased: true }),
      }),
      h.env
    );
    expect(purgeOldEntities.status).toBe(200);
    expect(
      ((await purgeOldEntities.json()) as { deleted: number }).deleted
    ).toBe(2);
    const remainingEntities = await h.repo.listEntities();
    expect(remainingEntities.map((e) => e.openid).sort()).toEqual([
      "G_OLD_ALIASED",
      "M_NEW_1",
    ]);

    // Purge all entities including aliased -> table is completely empty
    const purgeAllEntities = await h.app.fetch(
      new Request("https://bot.example.com/api/entities/purge", {
        method: "POST",
        headers,
        body: JSON.stringify({ all: true, keep_aliased: false }),
      }),
      h.env
    );
    expect(purgeAllEntities.status).toBe(200);
    expect((await h.repo.listEntities()).length).toBe(0);
  });

  it("executes delayed recall queue via native Cloudflare Cron scheduled handler without requiring CRON_SECRET", async () => {
    const startMs = Date.parse("2026-12-15T16:00:00+08:00");
    let now = startMs;
    const db = createMockD1();
    const repo = new D1Repository(db);
    const recalledUrls: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("getAppAccessToken")) {
        return new Response(
          JSON.stringify({ access_token: "tok_native_cron", expires_in: 7200 }),
          { status: 200 }
        );
      }
      if (method === "DELETE" && url.includes("/messages/")) {
        recalledUrls.push(url);
        return new Response(null, { status: 204 });
      }
      return new Response("not found", { status: 404 });
    };

    await repo.enqueuePendingRecall("GRP_CRON", "MSG_NOTICE_1", 30, startMs);
    expect(await repo.countPendingRecalls()).toBe(1);

    // Advance 35s and trigger native Cloudflare scheduled() with CRON_SECRET omitted
    now = startMs + 35_000;
    const handler = createWorkerHandler({
      fetchImpl: mockFetch,
      nowMs: () => now,
    });
    const waitPromises: Promise<unknown>[] = [];
    const envNoCronSecret: Env = {
      DB: db,
      QQ_APP_ID: "102000123",
      QQ_APP_SECRET: "secret_123",
    };

    handler.scheduled(
      { cron: "* * * * *", scheduledTime: now } as ScheduledController,
      envNoCronSecret,
      {
        waitUntil: (p: Promise<unknown>) => waitPromises.push(p),
        passThroughOnException: () => undefined,
      } as unknown as ExecutionContext
    );

    await Promise.all(waitPromises);
    expect(recalledUrls.some((u) => u.includes("/groups/GRP_CRON/messages/MSG_NOTICE_1"))).toBe(
      true
    );
    expect(await repo.countPendingRecalls()).toBe(0);
  });

  it("supports manual mute via POST /api/mute with duration validation", async () => {
    const h = createTestHarness();
    const headers = {
      Authorization: "Bearer super_admin_password",
      "Content-Type": "application/json",
    };

    // Out-of-range duration should be rejected with 400
    const badResp = await h.app.fetch(
      new Request("https://bot.example.com/api/mute", {
        method: "POST",
        headers,
        body: JSON.stringify({
          group_openid: "GRP_MUTE",
          member_openid: "MEM_MUTE",
          mute_minutes: 0,
        }),
      }),
      h.env
    );
    expect(badResp.status).toBe(400);

    // Valid manual mute should call QQ restrict_chat_setting with op="add"
    const okResp = await h.app.fetch(
      new Request("https://bot.example.com/api/mute", {
        method: "POST",
        headers,
        body: JSON.stringify({
          group_openid: "GRP_MUTE",
          member_openid: "MEM_MUTE",
          mute_minutes: 45,
        }),
      }),
      h.env
    );
    expect(okResp.status).toBe(200);
    const body = (await okResp.json()) as { ok: boolean; mute_minutes: number };
    expect(body.ok).toBe(true);
    expect(body.mute_minutes).toBe(45);

    const qqReq = h.requests.find(
      (r) =>
        r.method === "POST" &&
        r.url.includes("/groups/GRP_MUTE/restrict_chat_setting")
    );
    expect(qqReq).toBeDefined();
    const members = (
      qqReq?.body as {
        members?: Array<{
          op: string;
          member_openid: string;
          mute_expire_at: string;
        }>;
      }
    )?.members;
    expect(members?.[0]?.op).toBe("add");
    expect(members?.[0]?.member_openid).toBe("MEM_MUTE");
    expect(members?.[0]?.mute_expire_at).toMatch(/^\d{4}-\d{2}-\d{2}T.+\+08:00$/);
  });
});
