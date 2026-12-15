import type { D1Repository } from "../db/repo";
import type {
  AppConfig,
  Env,
  MemberRole,
  QQAuthor,
  QQGroupMessageData,
} from "../types";

const TOKEN_URL = "https://bots.qq.com/app/getAppAccessToken";
const DEFAULT_API_BASE = "https://api.sgroup.qq.com";

export function normalizeRoleValue(val: unknown): MemberRole | null {
  if (val === null || val === undefined || val === "") return null;
  const lowered = String(val).trim().toLowerCase();
  if (lowered === "owner" || lowered === "4" || lowered === "群主") {
    return "owner";
  }
  if (lowered === "admin" || lowered === "2" || lowered === "管理员") {
    return "admin";
  }
  if (lowered === "member" || lowered === "1" || lowered === "普通成员") {
    return "member";
  }
  return null;
}

export function extractMemberRole(
  data: QQGroupMessageData | Record<string, unknown>
): MemberRole {
  const author = (data?.author ?? null) as QQAuthor | null;
  if (author) {
    const direct = normalizeRoleValue(author.member_role ?? author.role);
    if (direct) return direct;
    if (Array.isArray(author.roles)) {
      const roles = new Set(author.roles.map((r) => normalizeRoleValue(r)));
      if (roles.has("owner")) return "owner";
      if (roles.has("admin")) return "admin";
      if (roles.has("member")) return "member";
    }
  }
  const topRole = normalizeRoleValue(
    (data as Record<string, unknown>)?.member_role
  );
  return topRole ?? "member";
}

export function extractMemberOpenid(author?: QQAuthor | null): string {
  if (!author) return "";
  return String(
    author.member_openid ?? author.user_openid ?? author.id ?? ""
  ).trim();
}

export function resolveQQCredentials(
  config: AppConfig,
  env: Env
): { appId: string; appSecret: string } {
  const appId =
    config.qq_official_api.qq_official_appid.trim() ||
    String(env.QQ_APP_ID ?? "").trim();
  const appSecret =
    config.qq_official_api.qq_official_secret.trim() ||
    String(env.QQ_APP_SECRET ?? "").trim();
  return { appId, appSecret };
}

/**
 * Format UTC+8 RFC3339 timestamp for QQ mute_expire_at.
 */
export function formatMuteExpireAt(
  muteMinutes: number,
  nowMs = Date.now()
): string {
  const clamped = Math.max(1, Math.min(43200, Math.trunc(muteMinutes)));
  const expireUtcMs = nowMs + clamped * 60_000;
  const cnMs = expireUtcMs + 8 * 3600_000;
  const d = new Date(cnMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}+08:00`
  );
}

export class QQOfficialClient {
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly repo: D1Repository,
    fetchImpl?: typeof fetch
  ) {
    // Wrap in arrow function so global `fetch` is never invoked with `this = QQOfficialClient`
    // (Cloudflare Workers throws "Illegal invocation" otherwise).
    this.fetchImpl = fetchImpl
      ? (input, init) => fetchImpl(input, init)
      : (input, init) => globalThis.fetch(input, init);
  }

  private async getAccessToken(
    appId: string,
    appSecret: string,
    forceRefresh = false
  ): Promise<string> {
    if (!forceRefresh) {
      const cached = await this.repo.getCachedToken(appId);
      if (cached) return cached;
    }

    const resp = await this.fetchImpl(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ appId, clientSecret: appSecret }),
    });

    const text = await resp.text();
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(text) as Record<string, unknown>;
    } catch {
      body = { raw: text };
    }

    if (!resp.ok || typeof body.access_token !== "string") {
      throw new Error(
        `获取 QQ 官机 access_token 失败 (HTTP ${resp.status}): ${JSON.stringify(body)}`
      );
    }

    const expiresInSec = Number(body.expires_in) || 7200;
    const ttlMs = Math.max(60, expiresInSec - 300) * 1000;
    await this.repo.saveToken(appId, body.access_token, Date.now() + ttlMs);
    return body.access_token;
  }

  private async request(
    config: AppConfig,
    env: Env,
    method: string,
    path: string,
    jsonBody?: Record<string, unknown>,
    options?: { includeUnionAppid?: boolean }
  ): Promise<{ ok: boolean; data: unknown; error: string }> {
    const { appId, appSecret } = resolveQQCredentials(config, env);
    if (!appId || !appSecret) {
      const errMsg =
        "未配置 QQ 官方机器人 AppID / AppSecret（请设置 QQ_APP_ID / QQ_APP_SECRET 环境变量或后台配置）";
      console.error(`[AI-Inspection] QQ API 调用中止 (${method} ${path}): ${errMsg}`);
      return {
        ok: false,
        data: null,
        error: errMsg,
      };
    }

    const baseUrl = (
      config.qq_official_api.api_base_url || DEFAULT_API_BASE
    ).replace(/\/+$/, "");
    const url = `${baseUrl}${path}`;

    for (let attempt = 0; attempt < 2; attempt++) {
      let token: string;
      try {
        token = await this.getAccessToken(appId, appSecret, attempt === 1);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[AI-Inspection] 获取 QQ access_token 异常: ${msg}`);
        return {
          ok: false,
          data: null,
          error: msg,
        };
      }

      try {
        const headers: Record<string, string> = {
          Authorization: `QQBot ${token}`,
          "Content-Type": "application/json",
        };
        if (options?.includeUnionAppid) {
          headers["X-Union-Appid"] = appId;
        }
        const resp = await this.fetchImpl(url, {
          method,
          headers,
          body: jsonBody ? JSON.stringify(jsonBody) : undefined,
        });

        const rawText = await resp.text();
        let data: unknown = null;
        if (rawText) {
          try {
            data = JSON.parse(rawText);
          } catch {
            data = rawText;
          }
        }

        if (resp.status === 401 && attempt === 0) {
          continue;
        }
        if (resp.status >= 200 && resp.status < 300) {
          if (config.qq_official_api.debug_log) {
            console.log(`[AI-Inspection] QQ API 成功: ${method} ${path}`);
          }
          return { ok: true, data, error: "" };
        }
        const errMsg = `HTTP ${resp.status}: ${
          typeof data === "string" ? data : JSON.stringify(data)
        }`;
        console.error(`[AI-Inspection] QQ API 失败 (${method} ${path}): ${errMsg}`);
        return { ok: false, data, error: errMsg };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[AI-Inspection] QQ API 网络异常 (${method} ${path}): ${msg}`);
        return {
          ok: false,
          data: null,
          error: msg,
        };
      }
    }

    return { ok: false, data: null, error: "QQ OpenAPI 请求认证失败" };
  }

  async recallGroupMessage(
    config: AppConfig,
    env: Env,
    groupOpenid: string,
    messageId: string
  ): Promise<{ ok: boolean; error: string }> {
    if (!groupOpenid || !messageId) {
      return { ok: false, error: "缺少 group_openid 或 message_id，无法撤回" };
    }
    const res = await this.request(
      config,
      env,
      "DELETE",
      `/v2/groups/${encodeURIComponent(groupOpenid)}/messages/${encodeURIComponent(messageId)}`
    );
    return { ok: res.ok, error: res.error };
  }

  async muteGroupMember(
    config: AppConfig,
    env: Env,
    groupOpenid: string,
    memberOpenid: string,
    muteMinutes: number
  ): Promise<{ ok: boolean; error: string }> {
    if (!groupOpenid || !memberOpenid) {
      return { ok: false, error: "缺少 group_openid 或 member_openid，无法禁言" };
    }
    const res = await this.request(
      config,
      env,
      "POST",
      `/v2/groups/${encodeURIComponent(groupOpenid)}/restrict_chat_setting`,
      {
        members: [
          {
            op: "add",
            member_openid: memberOpenid,
            mute_expire_at: formatMuteExpireAt(muteMinutes),
          },
        ],
      }
    );
    return { ok: res.ok, error: res.error };
  }

  async unmuteGroupMember(
    config: AppConfig,
    env: Env,
    groupOpenid: string,
    memberOpenid: string
  ): Promise<{ ok: boolean; error: string }> {
    if (!groupOpenid || !memberOpenid) {
      return { ok: false, error: "缺少 group_openid 或 member_openid，无法解禁" };
    }
    const res = await this.request(
      config,
      env,
      "POST",
      `/v2/groups/${encodeURIComponent(groupOpenid)}/restrict_chat_setting`,
      {
        members: [
          {
            op: "del",
            member_openid: memberOpenid,
          },
        ],
      }
    );
    return { ok: res.ok, error: res.error };
  }

  async sendGroupTextMessage(
    config: AppConfig,
    env: Env,
    groupOpenid: string,
    content: string,
    msgId = "",
    msgSeq = 1
  ): Promise<{ ok: boolean; sentId: string; error: string }> {
    if (!groupOpenid || !content) {
      return { ok: false, sentId: "", error: "缺少 group_openid 或消息内容" };
    }
    const payload: Record<string, unknown> = {
      content,
      msg_type: 0,
    };
    if (msgId) {
      payload.msg_id = msgId;
      payload.msg_seq = msgSeq;
    }
    const res = await this.request(
      config,
      env,
      "POST",
      `/v2/groups/${encodeURIComponent(groupOpenid)}/messages`,
      payload
    );
    let sentId = "";
    if (res.ok && res.data && typeof res.data === "object") {
      const d = res.data as Record<string, unknown>;
      sentId = String(d.id ?? d.msg_id ?? "");
    }
    return { ok: res.ok, sentId, error: res.error };
  }

  async sendC2CTextMessage(
    config: AppConfig,
    env: Env,
    userOpenid: string,
    content: string,
    msgId = "",
    msgSeq = 1
  ): Promise<{ ok: boolean; sentId: string; error: string }> {
    if (!userOpenid || !content) {
      return { ok: false, sentId: "", error: "缺少 user_openid 或消息内容" };
    }
    const payload: Record<string, unknown> = {
      content,
      msg_type: 0,
    };
    if (msgId) {
      payload.msg_id = msgId;
      payload.msg_seq = msgSeq;
    }
    const res = await this.request(
      config,
      env,
      "POST",
      `/v2/users/${encodeURIComponent(userOpenid)}/messages`,
      payload
    );
    let sentId = "";
    if (res.ok && res.data && typeof res.data === "object") {
      const d = res.data as Record<string, unknown>;
      sentId = String(d.id ?? d.msg_id ?? "");
    }
    return { ok: res.ok, sentId, error: res.error };
  }

  /**
   * Fetch group basic info (group_name, group_member_num, etc.) via QQ Official API v2.
   * Endpoint: GET /v2/groups/{group_openid}/info (rate limit 30 QPM).
   */
  async getGroupInfo(
    config: AppConfig,
    env: Env,
    groupOpenid: string
  ): Promise<{
    ok: boolean;
    group_name: string;
    member_num: number;
    error: string;
  }> {
    if (!groupOpenid) {
      return {
        ok: false,
        group_name: "",
        member_num: 0,
        error: "缺少 group_openid",
      };
    }
    const res = await this.request(
      config,
      env,
      "GET",
      `/v2/groups/${encodeURIComponent(groupOpenid)}/info`,
      undefined,
      { includeUnionAppid: true }
    );
    if (!res.ok) {
      return { ok: false, group_name: "", member_num: 0, error: res.error };
    }
    const d =
      res.data && typeof res.data === "object"
        ? (res.data as Record<string, unknown>)
        : {};
    const nested =
      d.group_info && typeof d.group_info === "object"
        ? (d.group_info as Record<string, unknown>)
        : d.info && typeof d.info === "object"
          ? (d.info as Record<string, unknown>)
          : d;
    const groupName = String(
      nested.group_name ?? d.group_name ?? nested.name ?? d.name ?? ""
    ).trim();
    const memberNum = Number(
      nested.group_member_num ?? d.group_member_num ?? 0
    );
    return {
      ok: true,
      group_name: groupName,
      member_num: Number.isFinite(memberNum) ? memberNum : 0,
      error: "",
    };
  }

  /**
   * Fetch specific group member profile (username, member_role) via QQ Official API v2.
   * Endpoint: GET /v2/groups/{group_openid}/members/{member_openid}.
   */
  async getGroupMemberInfo(
    config: AppConfig,
    env: Env,
    groupOpenid: string,
    memberOpenid: string
  ): Promise<{
    ok: boolean;
    username: string;
    member_role: MemberRole | "";
    error: string;
  }> {
    if (!groupOpenid || !memberOpenid) {
      return {
        ok: false,
        username: "",
        member_role: "",
        error: "缺少 group_openid 或 member_openid",
      };
    }
    const res = await this.request(
      config,
      env,
      "GET",
      `/v2/groups/${encodeURIComponent(groupOpenid)}/members/${encodeURIComponent(memberOpenid)}`,
      undefined,
      { includeUnionAppid: true }
    );
    if (!res.ok) {
      return { ok: false, username: "", member_role: "", error: res.error };
    }
    const d =
      res.data && typeof res.data === "object"
        ? (res.data as Record<string, unknown>)
        : {};
    const username = String(d.username ?? d.nick ?? "").trim();
    const role = normalizeRoleValue(d.member_role ?? d.role) ?? "";
    return { ok: true, username, member_role: role, error: "" };
  }
}
