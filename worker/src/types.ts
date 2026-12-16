export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  QQ_APP_ID?: string;
  QQ_APP_SECRET?: string;
  ADMIN_PASSWORD?: string;
  CRON_SECRET?: string;
  SESSION_SECRET?: string;
  ADMIN_OPENIDS?: string;
  VERIFY_QQ_SIGNATURE?: string;
}

export type ModerationAction =
  | "recall_and_mute"
  | "recall_only"
  | "mute_only"
  | "warn_only";

export const VALID_ACTIONS: readonly ModerationAction[] = [
  "recall_and_mute",
  "recall_only",
  "mute_only",
  "warn_only",
] as const;

export const ACTION_LABELS: Record<ModerationAction, string> = {
  recall_and_mute: "撤回并禁言",
  recall_only: "撤回消息",
  mute_only: "禁言处理",
  warn_only: "警告提醒",
};

export interface LlmProviderConfig {
  base_url: string;
  api_key: string;
  model: string;
}

export interface FallbackLlmProviderConfig extends LlmProviderConfig {
  enabled: boolean;
}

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
    primary: LlmProviderConfig;
    fallback: FallbackLlmProviderConfig;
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
  categories: {
    spam_ad: CategoryConfigItem;
    nsfw_porn: CategoryConfigItem;
    politics_illegal: CategoryConfigItem;
    fraud_phishing: CategoryConfigItem;
    harassment_abuse: CategoryConfigItem;
    spoiler_offtopic: CategoryConfigItem;
  };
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

export interface CategoryRule {
  key: string;
  name: string;
  description: string;
  enabled: boolean;
  action: ModerationAction;
  mute_minutes: number;
}

export interface AuditDecision {
  violated: boolean;
  category_key: string;
  category_name: string;
  confidence: number;
  reason: string;
  action: ModerationAction;
  mute_minutes: number;
  source: "keyword" | "llm_tool" | "llm" | "llm_text";
  raw_response?: string;
}

export interface ActionExecutionResult {
  recalled: boolean;
  recall_error: string;
  muted: boolean;
  mute_error: string;
  escalated: boolean;
  violation_count: number;
  final_action: ModerationAction;
  final_mute_minutes: number;
  punishment_skipped_reason: string;
}

export type MemberRole = "owner" | "admin" | "member";

export interface QQAttachment {
  content_type?: string;
  filename?: string;
  height?: number;
  width?: number;
  size?: number;
  url?: string;
}

export interface QQAuthor {
  id?: string;
  username?: string;
  nick?: string;
  bot?: boolean;
  member_openid?: string;
  user_openid?: string;
  union_openid?: string;
  member_role?: string;
  role?: string;
  roles?: string[];
}

export interface QQGroupMessageData {
  id?: string;
  content?: string;
  timestamp?: string;
  group_openid?: string;
  group_id?: string;
  group_name?: string;
  author?: QQAuthor;
  attachments?: QQAttachment[];
  message_type?: number;
}

export interface QQC2CMessageData {
  id?: string;
  content?: string;
  timestamp?: string;
  author?: QQAuthor;
  attachments?: QQAttachment[];
}

export interface QQWebhookPayload {
  op?: number;
  id?: string;
  s?: number;
  t?: string;
  d?: Record<string, unknown>;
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

export interface RuntimeStats {
  total_checked: number;
  total_violated: number;
  total_recalled: number;
  total_muted: number;
  total_errors: number;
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
