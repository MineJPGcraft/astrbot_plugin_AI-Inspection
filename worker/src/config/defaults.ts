import {
  type AppConfig,
  type CategoryRule,
  type ModerationAction,
  VALID_ACTIONS,
} from "../types";

export const MASKED_SECRET = "••••••••";

export const PRESET_CATEGORY_NAMES: Record<
  keyof AppConfig["categories"],
  string
> = {
  spam_ad: "广告引流 / 刷屏推广",
  nsfw_porn: "色情低俗 / 涉黄信息",
  politics_illegal: "涉政敏感 / 违法违规",
  fraud_phishing: "诈骗钓鱼 / 恶意链接",
  harassment_abuse: "人身攻击 / 辱骂引战",
  spoiler_offtopic: "剧透 / 刷屏水群 / 违规话题",
};

export function createDefaultConfig(): AppConfig {
  return {
    enabled: true,
    scope: {
      audit_all_groups: false,
      monitored_group_ids: [],
      ignored_group_ids: [],
    },
    schedule: {
      enabled: false,
      active_ranges: ["22:00-08:00"],
      off_hours_mode: "keyword_only",
      active_weekdays: [],
      timezone_offset_hours: 8,
    },
    llm: {
      primary: {
        base_url: "https://api.openai.com/v1",
        api_key: "",
        model: "gpt-4o-mini",
      },
      fallback: {
        enabled: false,
        base_url: "",
        api_key: "",
        model: "",
      },
      extra_system_prompt: "",
      custom_system_prompt: "",
      audit_image: true,
      inline_image_base64: true,
      audit_context_count: 3,
      llm_timeout_seconds: 15,
      max_retries: 2,
      retry_delay_ms: 1000,
      temperature: 0.1,
    },
    moderation_policy: {
      confidence_threshold: 0.75,
      enable_recall: true,
      enable_mute: true,
      default_mute_minutes: 10,
      notify_in_group: true,
      notify_include_at: true,
      notify_template:
        "⚠️ 检测到违规消息（分类：{category}），已执行{action}。原因：{reason}",
      auto_delete_notice_seconds: 0,
      admin_notify_targets: [],
    },
    categories: {
      spam_ad: {
        enabled: true,
        action: "recall_and_mute",
        mute_minutes: 60,
        description:
          "未经允许的商业广告、引流二维码、加群/加微推广、刷屏营销、卖号代练推广等。",
      },
      nsfw_porn: {
        enabled: true,
        action: "recall_and_mute",
        mute_minutes: 1440,
        description:
          "色情、露骨性暗示、低俗擦边图片或文字、涉黄资源传播与引导。",
      },
      politics_illegal: {
        enabled: true,
        action: "recall_and_mute",
        mute_minutes: 1440,
        description:
          "涉政敏感言论、暴恐血腥、赌博毒品、黑灰产教学、违法犯罪或危害国家安全的内容。",
      },
      fraud_phishing: {
        enabled: true,
        action: "recall_and_mute",
        mute_minutes: 1440,
        description:
          "电信网络诈骗、刷单兼职骗局、盗号钓鱼链接、假冒官方/管理员诱导转账或索要验证码。",
      },
      harassment_abuse: {
        enabled: true,
        action: "recall_only",
        mute_minutes: 30,
        description:
          "恶意辱骂、人身攻击、仇恨歧视、人肉开盒威胁或恶意引战挑衅（不含朋友间无恶意的正常玩笑）。",
      },
      spoiler_offtopic: {
        enabled: false,
        action: "warn_only",
        mute_minutes: 10,
        description:
          "无意义的恶意刷屏、高频无意义字符轰炸，或在群规禁止的情况下发布剧透内容。",
      },
    },
    custom_categories: [],
    escalation: {
      enabled: true,
      window_minutes: 60,
      threshold_count: 3,
      escalate_mute_minutes: 120,
    },
    whitelist_and_filter: {
      exempt_bot_admins: true,
      exempt_group_admins: true,
      bot_admins: [],
      whitelist_users: [],
      blacklist_users: [],
      skip_commands: true,
      min_text_length: 1,
      ignore_pure_emoji_face: false,
      keyword_blocklist: [],
      keyword_category_name: "敏感词违规",
      keyword_action: "recall_only",
      keyword_mute_minutes: 10,
      keyword_allowlist: [],
      rate_limit_per_group_per_minute: 60,
    },
    qq_official_api: {
      api_base_url: "https://api.sgroup.qq.com",
      qq_official_appid: "",
      qq_official_secret: "",
      debug_log: false,
    },
  };
}

export function normalizeAction(
  raw: unknown,
  fallback: ModerationAction = "recall_only"
): ModerationAction {
  const s = String(raw ?? "").trim() as ModerationAction;
  return VALID_ACTIONS.includes(s) ? s : fallback;
}

export function clampInt(
  val: unknown,
  fallback: number,
  min = 0,
  max = 43200
): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(num)));
}

export function clampFloat(
  val: unknown,
  fallback: number,
  min = 0,
  max = 1
): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function cleanStringList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  return input.map((v) => String(v ?? "").trim()).filter(Boolean);
}

function cleanWeekdayList(input: unknown): number[] {
  if (!Array.isArray(input)) return [];
  const set = new Set<number>();
  for (const item of input) {
    const n = Number(String(item ?? "").trim());
    if (Number.isInteger(n) && n >= 1 && n <= 7) {
      set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

function asObj(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

export function mergeWithDefaults(partial: unknown): AppConfig {
  const def = createDefaultConfig();
  const root = asObj(partial);

  const scope = asObj(root.scope);
  const schedule = asObj(root.schedule);
  const llm = asObj(root.llm);
  const llmPrimary = asObj(llm.primary);
  const llmFallback = asObj(llm.fallback);
  const policy = asObj(root.moderation_policy);
  const cats = asObj(root.categories);
  const esc = asObj(root.escalation);
  const wf = asObj(root.whitelist_and_filter);
  const qqApi = asObj(root.qq_official_api);

  const mergedCategories = { ...def.categories };
  for (const key of Object.keys(def.categories) as Array<
    keyof AppConfig["categories"]
  >) {
    const dItem = def.categories[key];
    const uItem = asObj(cats[key]);
    mergedCategories[key] = {
      enabled:
        typeof uItem.enabled === "boolean" ? uItem.enabled : dItem.enabled,
      action: normalizeAction(uItem.action, dItem.action),
      mute_minutes: clampInt(uItem.mute_minutes, dItem.mute_minutes, 1, 43200),
      description:
        typeof uItem.description === "string" && uItem.description.trim()
          ? uItem.description.trim()
          : dItem.description,
    };
  }

  const customCategories: AppConfig["custom_categories"] = [];
  if (Array.isArray(root.custom_categories)) {
    root.custom_categories.forEach((raw, idx) => {
      const item = asObj(raw);
      const rawKey = String(item.key ?? `custom_rule_${idx + 1}`).trim();
      const key = rawKey.replace(/\s+/g, "_") || `custom_rule_${idx + 1}`;
      const name = String(item.name ?? key).trim() || key;
      const desc = String(item.description ?? name).trim() || name;
      customCategories.push({
        key,
        name,
        enabled: typeof item.enabled === "boolean" ? item.enabled : true,
        action: normalizeAction(item.action, "recall_and_mute"),
        mute_minutes: clampInt(item.mute_minutes, 30, 1, 43200),
        description: desc,
      });
    });
  }

  const notifyTargets: AppConfig["moderation_policy"]["admin_notify_targets"] =
    [];
  if (Array.isArray(policy.admin_notify_targets)) {
    for (const raw of policy.admin_notify_targets) {
      const item = asObj(raw);
      const openid = String(item.openid ?? "").trim();
      if (!openid) continue;
      const type = item.type === "user" ? "user" : "group";
      const label = String(item.label ?? "").trim();
      notifyTargets.push({ type, openid, label });
    }
  }

  return {
    enabled: typeof root.enabled === "boolean" ? root.enabled : def.enabled,
    scope: {
      audit_all_groups:
        typeof scope.audit_all_groups === "boolean"
          ? scope.audit_all_groups
          : def.scope.audit_all_groups,
      monitored_group_ids:
        "monitored_group_ids" in scope
          ? cleanStringList(scope.monitored_group_ids)
          : def.scope.monitored_group_ids,
      ignored_group_ids:
        "ignored_group_ids" in scope
          ? cleanStringList(scope.ignored_group_ids)
          : def.scope.ignored_group_ids,
    },
    schedule: {
      enabled:
        typeof schedule.enabled === "boolean"
          ? schedule.enabled
          : def.schedule.enabled,
      active_ranges:
        "active_ranges" in schedule
          ? cleanStringList(schedule.active_ranges)
          : def.schedule.active_ranges,
      off_hours_mode:
        schedule.off_hours_mode === "disable_all"
          ? "disable_all"
          : "keyword_only",
      active_weekdays:
        "active_weekdays" in schedule
          ? cleanWeekdayList(schedule.active_weekdays)
          : def.schedule.active_weekdays,
      timezone_offset_hours: clampInt(
        schedule.timezone_offset_hours,
        def.schedule.timezone_offset_hours,
        -12,
        14
      ),
    },
    llm: {
      primary: {
        base_url: String(
          llmPrimary.base_url ?? def.llm.primary.base_url
        ).trim(),
        api_key: String(llmPrimary.api_key ?? def.llm.primary.api_key).trim(),
        model: String(llmPrimary.model ?? def.llm.primary.model).trim(),
      },
      fallback: {
        enabled:
          typeof llmFallback.enabled === "boolean"
            ? llmFallback.enabled
            : def.llm.fallback.enabled,
        base_url: String(
          llmFallback.base_url ?? def.llm.fallback.base_url
        ).trim(),
        api_key: String(
          llmFallback.api_key ?? def.llm.fallback.api_key
        ).trim(),
        model: String(llmFallback.model ?? def.llm.fallback.model).trim(),
      },
      extra_system_prompt: String(
        llm.extra_system_prompt ?? def.llm.extra_system_prompt
      ),
      custom_system_prompt: String(
        llm.custom_system_prompt ?? def.llm.custom_system_prompt
      ),
      audit_image:
        typeof llm.audit_image === "boolean"
          ? llm.audit_image
          : def.llm.audit_image,
      inline_image_base64:
        typeof llm.inline_image_base64 === "boolean"
          ? llm.inline_image_base64
          : def.llm.inline_image_base64,
      audit_context_count: clampInt(
        llm.audit_context_count,
        def.llm.audit_context_count,
        0,
        10
      ),
      llm_timeout_seconds: clampInt(
        llm.llm_timeout_seconds,
        def.llm.llm_timeout_seconds,
        5,
        60
      ),
      max_retries: clampInt(llm.max_retries, def.llm.max_retries, 0, 5),
      retry_delay_ms: clampInt(
        llm.retry_delay_ms,
        def.llm.retry_delay_ms,
        100,
        10000
      ),
      temperature: clampFloat(llm.temperature, def.llm.temperature, 0, 1),
    },
    moderation_policy: {
      confidence_threshold: clampFloat(
        policy.confidence_threshold,
        def.moderation_policy.confidence_threshold,
        0.1,
        1.0
      ),
      enable_recall:
        typeof policy.enable_recall === "boolean"
          ? policy.enable_recall
          : def.moderation_policy.enable_recall,
      enable_mute:
        typeof policy.enable_mute === "boolean"
          ? policy.enable_mute
          : def.moderation_policy.enable_mute,
      default_mute_minutes: clampInt(
        policy.default_mute_minutes,
        def.moderation_policy.default_mute_minutes,
        1,
        43200
      ),
      notify_in_group:
        typeof policy.notify_in_group === "boolean"
          ? policy.notify_in_group
          : def.moderation_policy.notify_in_group,
      notify_include_at:
        typeof policy.notify_include_at === "boolean"
          ? policy.notify_include_at
          : def.moderation_policy.notify_include_at,
      notify_template:
        typeof policy.notify_template === "string" &&
        policy.notify_template.trim()
          ? policy.notify_template
          : def.moderation_policy.notify_template,
      auto_delete_notice_seconds: clampInt(
        policy.auto_delete_notice_seconds,
        def.moderation_policy.auto_delete_notice_seconds,
        0,
        120
      ),
      admin_notify_targets: notifyTargets,
    },
    categories: mergedCategories,
    custom_categories: customCategories,
    escalation: {
      enabled:
        typeof esc.enabled === "boolean" ? esc.enabled : def.escalation.enabled,
      window_minutes: clampInt(
        esc.window_minutes,
        def.escalation.window_minutes,
        5,
        1440
      ),
      threshold_count: clampInt(
        esc.threshold_count,
        def.escalation.threshold_count,
        2,
        20
      ),
      escalate_mute_minutes: clampInt(
        esc.escalate_mute_minutes,
        def.escalation.escalate_mute_minutes,
        1,
        43200
      ),
    },
    whitelist_and_filter: {
      exempt_bot_admins:
        typeof wf.exempt_bot_admins === "boolean"
          ? wf.exempt_bot_admins
          : def.whitelist_and_filter.exempt_bot_admins,
      exempt_group_admins:
        typeof wf.exempt_group_admins === "boolean"
          ? wf.exempt_group_admins
          : def.whitelist_and_filter.exempt_group_admins,
      bot_admins:
        "bot_admins" in wf
          ? cleanStringList(wf.bot_admins)
          : def.whitelist_and_filter.bot_admins,
      whitelist_users:
        "whitelist_users" in wf
          ? cleanStringList(wf.whitelist_users)
          : def.whitelist_and_filter.whitelist_users,
      blacklist_users:
        "blacklist_users" in wf
          ? cleanStringList(wf.blacklist_users)
          : def.whitelist_and_filter.blacklist_users,
      skip_commands:
        typeof wf.skip_commands === "boolean"
          ? wf.skip_commands
          : def.whitelist_and_filter.skip_commands,
      min_text_length: clampInt(
        wf.min_text_length,
        def.whitelist_and_filter.min_text_length,
        0,
        50
      ),
      ignore_pure_emoji_face:
        typeof wf.ignore_pure_emoji_face === "boolean"
          ? wf.ignore_pure_emoji_face
          : def.whitelist_and_filter.ignore_pure_emoji_face,
      keyword_blocklist:
        "keyword_blocklist" in wf
          ? cleanStringList(wf.keyword_blocklist)
          : def.whitelist_and_filter.keyword_blocklist,
      keyword_category_name:
        String(
          wf.keyword_category_name ??
            def.whitelist_and_filter.keyword_category_name
        ).trim() || "敏感词违规",
      keyword_action: normalizeAction(
        wf.keyword_action,
        def.whitelist_and_filter.keyword_action
      ),
      keyword_mute_minutes: clampInt(
        wf.keyword_mute_minutes,
        def.whitelist_and_filter.keyword_mute_minutes,
        1,
        43200
      ),
      keyword_allowlist:
        "keyword_allowlist" in wf
          ? cleanStringList(wf.keyword_allowlist)
          : def.whitelist_and_filter.keyword_allowlist,
      rate_limit_per_group_per_minute: clampInt(
        wf.rate_limit_per_group_per_minute,
        def.whitelist_and_filter.rate_limit_per_group_per_minute,
        0,
        300
      ),
    },
    qq_official_api: {
      api_base_url:
        String(
          qqApi.api_base_url ?? def.qq_official_api.api_base_url
        ).trim() || "https://api.sgroup.qq.com",
      qq_official_appid: String(
        qqApi.qq_official_appid ?? def.qq_official_api.qq_official_appid
      ).trim(),
      qq_official_secret: String(
        qqApi.qq_official_secret ?? def.qq_official_api.qq_official_secret
      ).trim(),
      debug_log:
        typeof qqApi.debug_log === "boolean"
          ? qqApi.debug_log
          : def.qq_official_api.debug_log,
    },
  };
}

export function redactConfigSecrets(config: AppConfig): AppConfig {
  const clone: AppConfig = JSON.parse(JSON.stringify(config));
  if (clone.llm.primary.api_key) {
    clone.llm.primary.api_key = MASKED_SECRET;
  }
  if (clone.llm.fallback.api_key) {
    clone.llm.fallback.api_key = MASKED_SECRET;
  }
  if (clone.qq_official_api.qq_official_secret) {
    clone.qq_official_api.qq_official_secret = MASKED_SECRET;
  }
  return clone;
}

export function restoreUnchangedSecrets(
  incoming: AppConfig,
  existing: AppConfig
): AppConfig {
  const next: AppConfig = JSON.parse(JSON.stringify(incoming));
  if (next.llm.primary.api_key === MASKED_SECRET) {
    next.llm.primary.api_key = existing.llm.primary.api_key;
  }
  if (next.llm.fallback.api_key === MASKED_SECRET) {
    next.llm.fallback.api_key = existing.llm.fallback.api_key;
  }
  if (next.qq_official_api.qq_official_secret === MASKED_SECRET) {
    next.qq_official_api.qq_official_secret =
      existing.qq_official_api.qq_official_secret;
  }
  return next;
}

export function buildActiveCategories(
  config: AppConfig
): Record<string, CategoryRule> {
  const rules: Record<string, CategoryRule> = {};
  for (const key of Object.keys(config.categories) as Array<
    keyof AppConfig["categories"]
  >) {
    const item = config.categories[key];
    if (!item.enabled) continue;
    rules[key] = {
      key,
      name: PRESET_CATEGORY_NAMES[key],
      description: item.description,
      enabled: true,
      action: item.action,
      mute_minutes: item.mute_minutes,
    };
  }
  for (const item of config.custom_categories) {
    if (!item.enabled) continue;
    rules[item.key] = {
      key: item.key,
      name: item.name,
      description: item.description,
      enabled: true,
      action: item.action,
      mute_minutes: item.mute_minutes,
    };
  }
  return rules;
}

export function buildKeywordRule(config: AppConfig): CategoryRule {
  const wf = config.whitelist_and_filter;
  return {
    key: "keyword_blocklist",
    name: wf.keyword_category_name || "敏感词违规",
    description: "命中本地敏感词规则",
    enabled: true,
    action: wf.keyword_action,
    mute_minutes:
      wf.keyword_mute_minutes || config.moderation_policy.default_mute_minutes,
  };
}
