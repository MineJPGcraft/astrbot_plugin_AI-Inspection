export type ModerationAction =
  | "recall_and_mute"
  | "recall_only"
  | "mute_only"
  | "warn_only";

export const ACTION_OPTIONS: Array<{ value: ModerationAction; label: string }> = [
  { value: "recall_and_mute", label: "撤回并禁言" },
  { value: "recall_only", label: "仅撤回" },
  { value: "mute_only", label: "仅禁言" },
  { value: "warn_only", label: "仅提醒不撤回" },
];

export const PRESET_LABELS: Record<string, string> = {
  spam_ad: "广告引流 / 刷屏推广",
  nsfw_porn: "色情低俗 / 涉黄信息",
  politics_illegal: "涉政敏感 / 违法违规",
  fraud_phishing: "诈骗钓鱼 / 恶意链接",
  harassment_abuse: "人身攻击 / 辱骂引战",
  spoiler_offtopic: "剧透 / 刷屏水群 / 违规话题",
};

export interface CategoryConfigItem {
  enabled: boolean;
  action: ModerationAction;
  mute_minutes: number;
  description: string;
}

export interface CustomCategoryConfigItem extends CategoryConfigItem {
  key: string;
  name: string;
}

export interface AdminNotifyTarget {
  type: "group" | "user";
  openid: string;
  label: string;
}

export interface AppConfig {
  enabled: boolean;
  scope: {
    audit_all_groups: boolean;
    monitored_group_ids: string[];
    ignored_group_ids: string[];
  };
  schedule: {
    enabled: boolean;
    active_ranges: string[];
    off_hours_mode: "keyword_only" | "disable_all";
    active_weekdays: number[];
    timezone_offset_hours: number;
  };
  llm: {
    primary: { base_url: string; api_key: string; model: string };
    fallback: {
      enabled: boolean;
      base_url: string;
      api_key: string;
      model: string;
    };
    extra_system_prompt: string;
    custom_system_prompt: string;
    audit_image: boolean;
    inline_image_base64: boolean;
    audit_context_count: number;
    llm_timeout_seconds: number;
    max_retries: number;
    retry_delay_ms: number;
    temperature: number;
  };
  moderation_policy: {
    confidence_threshold: number;
    enable_recall: boolean;
    enable_mute: boolean;
    default_mute_minutes: number;
    notify_in_group: boolean;
    notify_include_at: boolean;
    notify_template: string;
    auto_delete_notice_seconds: number;
    admin_notify_targets: AdminNotifyTarget[];
  };
  categories: Record<string, CategoryConfigItem>;
  custom_categories: CustomCategoryConfigItem[];
  escalation: {
    enabled: boolean;
    window_minutes: number;
    threshold_count: number;
    escalate_mute_minutes: number;
  };
  whitelist_and_filter: {
    exempt_bot_admins: boolean;
    exempt_group_admins: boolean;
    bot_admins: string[];
    whitelist_users: string[];
    blacklist_users: string[];
    skip_commands: boolean;
    min_text_length: number;
    ignore_pure_emoji_face: boolean;
    keyword_blocklist: string[];
    keyword_category_name: string;
    keyword_action: ModerationAction;
    keyword_mute_minutes: number;
    keyword_allowlist: string[];
    rate_limit_per_group_per_minute: number;
  };
  qq_official_api: {
    api_base_url: string;
    qq_official_appid: string;
    qq_official_secret: string;
    debug_log: boolean;
  };
}

export interface ViolationLogRow {
  id: number;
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
  recalled: number;
  recall_error: string;
  muted: number;
  mute_error: string;
  escalated: number;
  violation_count: number;
  is_privileged: number;
  punishment_skipped_reason: string;
  created_at: number;
}

export interface PendingRecallRow {
  id: number;
  group_openid: string;
  message_id: string;
  recall_at: number;
  created_at: number;
  attempts: number;
  status: string;
  last_error: string;
}

export type QQEntityType = "group" | "group_member" | "c2c_user";

export interface QQGroupMembership {
  group_openid: string;
  member_openid: string;
  role: string;
  member_name: string;
  last_preview: string;
  message_count: number;
  first_seen_at: number;
  last_seen_at: number;
}

export interface QQEntityRow {
  entity_type: QQEntityType;
  openid: string;
  name: string;
  alias: string;
  last_group_openid: string;
  last_role: string;
  last_preview: string;
  message_count: number;
  first_seen_at: number;
  last_seen_at: number;
  memberships?: QQGroupMembership[];
}

export interface DashboardData {
  enabled: boolean;
  schedule: {
    schedule_enabled: boolean;
    in_active_window: boolean;
    mode: string;
    summary: string;
  };
  active_category_count: number;
  monitored_group_count: number;
  audit_all_groups: boolean;
  primary_model: string;
  pending_recalls: number;
  stats: {
    total_checked: number;
    total_violated: number;
    total_recalled: number;
    total_muted: number;
    total_errors: number;
  };
  category_breakdown: Array<{
    category_key: string;
    category_name: string;
    count: number;
  }>;
  recent_violations: ViolationLogRow[];
  env_status: {
    has_qq_env: boolean;
    has_cron_secret: boolean;
    verify_qq_signature: boolean;
  };
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(String(data.error ?? `请求失败 (HTTP ${resp.status})`));
  }
  return data as T;
}

export const api = {
  authMe: () =>
    requestJson<{ configured: boolean; authenticated: boolean }>("/api/auth/me"),
  login: (password: string) =>
    requestJson<{ ok: boolean }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),
  logout: () =>
    requestJson<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  getDashboard: () => requestJson<DashboardData>("/api/dashboard"),
  getConfig: () => requestJson<{ config: AppConfig }>("/api/config"),
  saveConfig: (config: AppConfig) =>
    requestJson<{ ok: boolean; config: AppConfig }>("/api/config", {
      method: "PUT",
      body: JSON.stringify(config),
    }),
  getLogs: (params: Record<string, string>) => {
    const qs = new URLSearchParams(params).toString();
    return requestJson<{ items: ViolationLogRow[]; total: number }>(
      `/api/logs?${qs}`
    );
  },
  getRecalls: () =>
    requestJson<{ items: PendingRecallRow[] }>("/api/recalls"),
  runRecallsNow: () =>
    requestJson<{
      ok: boolean;
      processed: number;
      recalled: number;
      expired: number;
      failed: number;
    }>("/api/recalls/run", { method: "POST" }),
  testModeration: (body: {
    text: string;
    image_urls: string[];
    sender_name: string;
  }) =>
    requestJson<{
      threshold: number;
      keyword: {
        matched: boolean;
        rule: string | null;
        decision: {
          category_name: string;
          action: string;
          mute_minutes: number;
          reason: string;
        } | null;
      };
      llm: {
        violated: boolean;
        category_key: string;
        category_name: string;
        confidence: number;
        action: string;
        mute_minutes: number;
        reason: string;
        source: string;
      } | null;
      llm_error: string;
    }>("/api/test", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  muteMember: (
    group_openid: string,
    member_openid: string,
    mute_minutes: number
  ) =>
    requestJson<{ ok: boolean; mute_minutes: number }>("/api/mute", {
      method: "POST",
      body: JSON.stringify({ group_openid, member_openid, mute_minutes }),
    }),
  unmuteMember: (group_openid: string, member_openid: string) =>
    requestJson<{ ok: boolean }>("/api/unmute", {
      method: "POST",
      body: JSON.stringify({ group_openid, member_openid }),
    }),
  getEntities: (params?: { type?: QQEntityType | ""; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.type) qs.set("type", params.type);
    if (params?.q) qs.set("q", params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<{ items: QQEntityRow[] }>(`/api/entities${suffix}`);
  },
  updateEntityAlias: (
    entity_type: QQEntityType,
    openid: string,
    alias: string
  ) =>
    requestJson<{ ok: boolean; item: QQEntityRow | null }>(
      "/api/entities/alias",
      {
        method: "PUT",
        body: JSON.stringify({ entity_type, openid, alias }),
      }
    ),
  deleteEntity: (entity_type: QQEntityType, openid: string) => {
    const qs = new URLSearchParams({ entity_type, openid }).toString();
    return requestJson<{ ok: boolean; deleted: boolean }>(`/api/entities?${qs}`, {
      method: "DELETE",
    });
  },
  syncGroupNames: (group_openid?: string) =>
    requestJson<{
      ok: boolean;
      total: number;
      synced_groups: number;
      failed_groups: number;
      results: Array<{
        group_openid: string;
        ok: boolean;
        group_name: string;
        error: string;
      }>;
    }>("/api/entities/sync", {
      method: "POST",
      body: JSON.stringify(group_openid ? { group_openid } : {}),
    }),
  purgeLogs: (body: {
    all?: boolean;
    before_ms?: number;
    reset_stats?: boolean;
  }) =>
    requestJson<{ ok: boolean; deleted: number; stats_reset: boolean }>(
      "/api/logs/purge",
      {
        method: "POST",
        body: JSON.stringify(body),
      }
    ),
  purgeRecalls: (body: {
    all?: boolean;
    before_ms?: number;
    only_finished?: boolean;
  }) =>
    requestJson<{ ok: boolean; deleted: number }>("/api/recalls/purge", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  purgeEntities: (body: {
    all?: boolean;
    before_ms?: number;
    entity_type?: QQEntityType | "";
    keep_aliased?: boolean;
  }) =>
    requestJson<{
      ok: boolean;
      deleted: number;
      deleted_memberships: number;
    }>("/api/entities/purge", {
      method: "POST",
      body: JSON.stringify(body),
    }),
};

export function getEntityDisplayName(entity?: QQEntityRow | null): string {
  if (!entity) return "";
  if (entity.alias.trim()) return entity.alias.trim();
  if (entity.name.trim()) return entity.name.trim();
  return "";
}

export function shortOpenid(openid: string): string {
  const s = openid.trim();
  if (s.length <= 14) return s;
  return `${s.slice(0, 6)}…${s.slice(-4)}`;
}

export function formatTime(ms: number): string {
  if (!ms) return "-";
  const d = new Date(ms);
  return d.toLocaleString("zh-CN", { hour12: false });
}
