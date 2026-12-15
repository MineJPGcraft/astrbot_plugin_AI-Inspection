import { Hono } from "hono";
import { D1Repository } from "../db/repo";
import { handleAuditCommand } from "../moderation/commands";
import {
  maybeFetchAndSaveGroupName,
  normalizeCommandText,
  processGroupMessageEvent,
} from "../moderation/pipeline";
import {
  extractMemberOpenid,
  QQOfficialClient,
  resolveQQCredentials,
} from "../qq/client";
import { signQQValidation, verifyQQWebhookSignature } from "../qq/signature";
import type {
  Env,
  QQC2CMessageData,
  QQGroupMessageData,
  QQWebhookPayload,
} from "../types";

export interface WebhookRouteDeps {
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  awaitBackground?: boolean;
}

export function createWebhookRoutes(deps: WebhookRouteDeps = {}) {
  const router = new Hono<{ Bindings: Env }>();

  router.post("/qq", async (c) => {
    const rawBody = await c.req.text();
    let payload: QQWebhookPayload;
    try {
      payload = JSON.parse(rawBody) as QQWebhookPayload;
    } catch {
      return c.json({ error: "Invalid JSON payload" }, 400);
    }

    const repo = new D1Repository(c.env.DB);
    const fetchImpl = deps.fetchImpl ?? fetch;
    const qqClient = new QQOfficialClient(repo, fetchImpl);
    const nowMs = deps.nowMs ? deps.nowMs() : Date.now();

    const getAppSecret = async (): Promise<string> => {
      const envSecret = String(c.env.QQ_APP_SECRET ?? "").trim();
      if (envSecret) return envSecret;
      const cfg = await repo.getConfig();
      return resolveQQCredentials(cfg, c.env).appSecret;
    };

    // op=13: QQ Open Platform Webhook URL Validation Challenge
    if (
      payload.op === 13 ||
      payload.t === "URL_VERIFICATION" ||
      (payload.d && typeof payload.d.plain_token === "string")
    ) {
      const plainToken = String(payload.d?.plain_token ?? "");
      const eventTs = String(
        payload.d?.event_ts ?? c.req.header("X-Signature-Timestamp") ?? ""
      );
      if (!plainToken || !eventTs) {
        return c.json({ error: "Missing plain_token or event_ts" }, 400);
      }
      const secret = await getAppSecret();
      if (!secret) {
        return c.json({ error: "QQ_APP_SECRET not configured" }, 500);
      }
      const signature = await signQQValidation(secret, eventTs, plainToken);
      return c.json({ plain_token: plainToken, signature });
    }

    // Verify Ed25519 signature for dispatch events unless explicitly disabled
    const verifyEnabled =
      String(c.env.VERIFY_QQ_SIGNATURE ?? "true").toLowerCase() !== "false";
    if (verifyEnabled) {
      const sigHeader = c.req.header("X-Signature-Ed25519") ?? "";
      const tsHeader = c.req.header("X-Signature-Timestamp") ?? "";
      const secret = await getAppSecret();
      const valid = await verifyQQWebhookSignature(
        secret,
        sigHeader,
        tsHeader,
        rawBody
      );
      if (!valid) {
        return c.json({ error: "Invalid Ed25519 signature" }, 401);
      }
    }

    // op=0: Dispatch Event
    if (payload.op === 0 && payload.d) {
      const eventType = String(payload.t ?? "");
      const eventId = String(payload.id ?? "");

      const runTask = async () => {
        try {
          if (
            eventType === "GROUP_MESSAGE_CREATE" ||
            eventType === "GROUP_AT_MESSAGE_CREATE"
          ) {
            const res = await processGroupMessageEvent(
              payload.d as unknown as QQGroupMessageData,
              eventId,
              c.env,
              { repo, qqClient, fetchImpl, nowMs }
            );
            console.log(
              `[AI-Inspection] 事件处理完成: t=${eventType}, id=${eventId}, outcome=${res.outcome}`
            );
          } else if (eventType === "C2C_MESSAGE_CREATE") {
            const c2c = payload.d as unknown as QQC2CMessageData;
            const msgId = String(c2c.id ?? "").trim();
            const dedupKey = eventId || msgId;
            if (dedupKey) {
              const claimed = await repo.claimEvent(dedupKey, nowMs);
              if (!claimed) return;
            }
            const senderId = extractMemberOpenid(c2c.author);
            const rawUsername = String(
              c2c.author?.username ?? c2c.author?.nick ?? ""
            ).trim();
            const rawText = normalizeCommandText(String(c2c.content ?? ""));

            // Persist seen C2C user immediately regardless of command
            if (senderId) {
              try {
                const previewParts: string[] = [];
                if (rawText) previewParts.push(rawText);
                if (Array.isArray(c2c.attachments) && c2c.attachments.length > 0) {
                  previewParts.push(`[附件x${c2c.attachments.length}]`);
                }
                await repo.recordC2CInteraction({
                  userOpenid: senderId,
                  userName: rawUsername,
                  preview: previewParts.join(" "),
                  nowMs,
                });
              } catch (err) {
                console.warn("[AI-Inspection] 持久化私聊用户实体信息失败:", err);
              }
            }

            if (
              senderId &&
              (rawText === "/audit" || rawText.startsWith("/audit "))
            ) {
              console.log(
                `[AI-Inspection] 收到私聊 /audit 指令: sender=${senderId}, text=${rawText}`
              );
              const config = await repo.getConfig();
              const reply = await handleAuditCommand({
                rawText,
                groupOpenid: "",
                senderId,
                senderName: rawUsername || senderId,
                memberRole: "member",
                isC2C: true,
                config,
                env: c.env,
                repo,
                qqClient,
                fetchImpl,
                nowMs,
              });
              if (reply) {
                const sendRes = await qqClient.sendC2CTextMessage(
                  config,
                  c.env,
                  senderId,
                  reply,
                  msgId,
                  1
                );
                if (!sendRes.ok) {
                  console.error(
                    `[AI-Inspection] 回复私聊 /audit 指令失败 (user=${senderId}): ${sendRes.error}`
                  );
                }
              }
            } else {
              console.log(
                `[AI-Inspection] 忽略非 /audit 私聊消息: sender=${senderId}, text=${rawText.slice(0, 40)}`
              );
            }
          } else if (eventType === "GROUP_ADD_ROBOT") {
            const d = payload.d as Record<string, unknown>;
            const groupOpenid = String(d.group_openid ?? d.group_id ?? "").trim();
            const opMemberOpenid = String(d.op_member_openid ?? "").trim();
            const groupName = String(d.group_name ?? "").trim();
            if (groupOpenid) {
              await repo.recordGroupInteraction({
                groupOpenid,
                groupName,
                memberOpenid: opMemberOpenid,
                preview: "[机器人加入群聊]",
                nowMs,
              });
              const config = await repo.getConfig();
              await maybeFetchAndSaveGroupName({
                groupOpenid,
                eventGroupName: groupName,
                config,
                env: c.env,
                repo,
                qqClient,
                nowMs,
              });
            }
          } else if (eventType === "FRIEND_ADD") {
            const d = payload.d as Record<string, unknown>;
            const userOpenid = String(d.openid ?? d.user_openid ?? "").trim();
            if (userOpenid) {
              await repo.recordC2CInteraction({
                userOpenid,
                preview: "[添加机器人为好友]",
                nowMs,
              });
            }
          } else {
            console.log(
              `[AI-Inspection] 忽略未订阅处理的事件类型: t=${eventType}, op=${payload.op}`
            );
          }
        } catch (err) {
          console.error(`[AI-Inspection] 处理 QQ 事件 (${eventType}) 异常:`, err);
        }
      };

      if (deps.awaitBackground) {
        await runTask();
      } else {
        try {
          c.executionCtx.waitUntil(runTask());
        } catch {
          await runTask();
        }
      }
    }

    // Immediate HTTP 200 ACK per QQ Webhook 3-second requirement
    return c.json({ op: 12, d: 0 }, 200);
  });

  return router;
}
