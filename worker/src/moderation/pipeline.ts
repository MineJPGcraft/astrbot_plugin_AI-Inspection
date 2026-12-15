import {
  buildActiveCategories,
  buildKeywordRule,
} from "../config/defaults";
import type { D1Repository } from "../db/repo";
import {
  extractMemberOpenid,
  extractMemberRole,
  type QQOfficialClient,
} from "../qq/client";
import {
  ACTION_LABELS,
  type ActionExecutionResult,
  type AppConfig,
  type AuditDecision,
  type Env,
  type ModerationAction,
  type QQGroupMessageData,
} from "../types";
import { handleAuditCommand } from "./commands";
import {
  auditMessageWithLlm,
  checkKeywordAllowlist,
  checkKeywordBlocklist,
} from "./llm";
import {
  evaluateSchedule,
  MODE_DISABLED,
  MODE_FULL,
  MODE_KEYWORD_ONLY,
} from "./schedule";

export function getEffectiveBotAdmins(config: AppConfig, env: Env): Set<string> {
  const admins = new Set<string>();
  for (const id of config.whitelist_and_filter.bot_admins ?? []) {
    if (id.trim()) admins.add(id.trim());
  }
  for (const id of String(env.ADMIN_OPENIDS ?? "").split(",")) {
    if (id.trim()) admins.add(id.trim());
  }
  return admins;
}

export function isGroupMonitored(
  config: AppConfig,
  groupOpenid: string
): boolean {
  if (!groupOpenid) return false;
  const scope = config.scope;
  if (scope.ignored_group_ids.includes(groupOpenid)) {
    return false;
  }
  if (scope.monitored_group_ids.includes(groupOpenid)) {
    return true;
  }
  return scope.audit_all_groups;
}

export function normalizeCommandText(raw: string): string {
  return String(raw ?? "")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .trim()
    .replace(/^(?:<@!?[^>]+>[\s\u00a0\u2005]*)+/g, "")
    .trim();
}

export function extractMessagePayload(
  data: QQGroupMessageData,
  auditImage: boolean
): { text: string; imageUrls: string[]; isPureEmoji: boolean } {
  const rawContent = String(data.content ?? "");
  const cleanText = rawContent.replace(/<@!?[A-Za-z0-9_-]+>/g, " ").trim();
  const imageUrls: string[] = [];

  if (auditImage && Array.isArray(data.attachments)) {
    for (const att of data.attachments) {
      const url = String(att?.url ?? "").trim();
      if (!url) continue;
      const ct = String(att?.content_type ?? "").toLowerCase();
      const fn = String(att?.filename ?? "").toLowerCase();
      if (
        ct.startsWith("image/") ||
        /\.(png|jpe?g|gif|webp|bmp)(\?|$)/i.test(fn || url)
      ) {
        const normalizedUrl = url.startsWith("//") ? `https:${url}` : url;
        imageUrls.push(normalizedUrl);
      }
    }
  }

  // Pure emoji/face: e.g. QQ slash-face tags like /微笑 or Unicode emojis only
  const strippedEmoji = cleanText
    .replace(/\/[\u4e00-\u9fa5A-Za-z0-9]{1,8}/g, "")
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}\u200d\ufe0f\s]/gu, "");
  const isPureEmoji =
    imageUrls.length === 0 &&
    rawContent.trim().length > 0 &&
    strippedEmoji.length === 0;

  return {
    text: rawContent.trim(),
    imageUrls,
    isPureEmoji,
  };
}

export function renderNotifyTemplate(
  template: string,
  values: Record<string, string>
): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key: string) => {
    return key in values ? values[key] : "";
  });
}

export interface PipelineDeps {
  repo: D1Repository;
  qqClient: QQOfficialClient;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}

const GROUP_NAME_SYNC_COOLDOWN_MS = 10 * 60_000;
const lastGroupNameSyncAttempt = new Map<string, number>();

export async function maybeFetchAndSaveGroupName(params: {
  groupOpenid: string;
  eventGroupName: string;
  config: AppConfig;
  env: Env;
  repo: D1Repository;
  qqClient: QQOfficialClient;
  nowMs: number;
}): Promise<void> {
  const { groupOpenid, eventGroupName, config, env, repo, qqClient, nowMs } =
    params;
  if (!groupOpenid || eventGroupName.trim()) return;

  const lastTry = lastGroupNameSyncAttempt.get(groupOpenid) ?? 0;
  if (nowMs - lastTry < GROUP_NAME_SYNC_COOLDOWN_MS) return;

  const existing = await repo.getEntity("group", groupOpenid);
  if (existing?.name?.trim()) return;

  lastGroupNameSyncAttempt.set(groupOpenid, nowMs);
  const info = await qqClient.getGroupInfo(config, env, groupOpenid);
  if (info.ok && info.group_name) {
    await repo.updateEntityName("group", groupOpenid, info.group_name, nowMs);
  }
}

export async function processGroupMessageEvent(
  data: QQGroupMessageData,
  eventId: string,
  env: Env,
  deps: PipelineDeps
): Promise<{ handled: boolean; outcome: string }> {
  const { repo, qqClient, fetchImpl = fetch, nowMs = Date.now() } = deps;
  const messageId = String(data.id ?? "").trim();
  const dedupKey = eventId || messageId;

  if (dedupKey) {
    const claimed = await repo.claimEvent(dedupKey, nowMs);
    if (!claimed) {
      return { handled: false, outcome: "duplicate_event" };
    }
  }

  const groupOpenid = String(data.group_openid ?? data.group_id ?? "").trim();
  if (!groupOpenid) {
    return { handled: false, outcome: "missing_group_openid" };
  }

  const author = data.author;
  if (author?.bot) {
    return { handled: false, outcome: "bot_self" };
  }

  const senderId = extractMemberOpenid(author);
  const rawUsername = String(author?.username ?? author?.nick ?? "").trim();
  const senderName = rawUsername || senderId || "群成员";
  const rawText = normalizeCommandText(String(data.content ?? ""));
  const memberRole = extractMemberRole(data);

  const config = await repo.getConfig();

  // Persist seen group & member identity immediately regardless of enabled/scope/command
  try {
    const groupName = String(data.group_name ?? "").trim();
    const previewParts: string[] = [];
    const cleanPreview = rawText.replace(/<@!?[A-Za-z0-9_-]+>/g, " ").trim();
    if (cleanPreview) previewParts.push(cleanPreview);
    if (Array.isArray(data.attachments) && data.attachments.length > 0) {
      previewParts.push(`[附件x${data.attachments.length}]`);
    }
    await repo.recordGroupInteraction({
      groupOpenid,
      groupName,
      memberOpenid: senderId,
      memberName: rawUsername,
      memberRole,
      preview: previewParts.join(" "),
      nowMs,
    });
    await maybeFetchAndSaveGroupName({
      groupOpenid,
      eventGroupName: groupName,
      config,
      env,
      repo,
      qqClient,
      nowMs,
    });
  } catch (err) {
    console.warn("[AI-Inspection] 持久化群/成员实体信息失败:", err);
  }

  // Always allow /audit commands through regardless of enabled/scope
  if (rawText === "/audit" || rawText.startsWith("/audit ")) {
    console.log(
      `[AI-Inspection] 收到群 /audit 指令: group=${groupOpenid}, sender=${senderId}, role=${memberRole}, text=${rawText}`
    );
    const reply = await handleAuditCommand({
      rawText,
      groupOpenid,
      senderId,
      senderName,
      memberRole,
      isC2C: false,
      config,
      env,
      repo,
      qqClient,
      fetchImpl,
      nowMs,
    });
    if (reply) {
      const sendRes = await qqClient.sendGroupTextMessage(
        config,
        env,
        groupOpenid,
        reply,
        messageId,
        1
      );
      if (!sendRes.ok) {
        console.error(
          `[AI-Inspection] 回复群 /audit 指令失败 (group=${groupOpenid}): ${sendRes.error}`
        );
      }
    }
    return { handled: true, outcome: "audit_command" };
  }

  if (!config.enabled || !isGroupMonitored(config, groupOpenid)) {
    return { handled: false, outcome: "unmonitored_or_disabled" };
  }

  const wf = config.whitelist_and_filter;
  const isBlacklisted = Boolean(
    senderId && wf.blacklist_users.includes(senderId)
  );

  if (!isBlacklisted && wf.skip_commands && rawText.startsWith("/")) {
    return { handled: false, outcome: "skipped_command" };
  }

  const sched = evaluateSchedule(config, nowMs);
  const effectiveMode = isBlacklisted ? MODE_FULL : sched.mode;
  if (effectiveMode === MODE_DISABLED) {
    if (config.qq_official_api.debug_log) {
      console.log(`[AI-Inspection] ${sched.summary}，跳过群 ${groupOpenid} 消息`);
    }
    return { handled: false, outcome: "schedule_disabled" };
  }

  const auditImage =
    config.llm.audit_image && effectiveMode !== MODE_KEYWORD_ONLY;
  const { text, imageUrls, isPureEmoji } = extractMessagePayload(
    data,
    auditImage
  );

  // Fetch recent context BEFORE inserting current message to keep history coherent
  const contextCount = config.llm.audit_context_count;
  const recentContext =
    contextCount > 0 ? await repo.getRecentContext(groupOpenid, contextCount) : [];
  await repo.recordRecentMessage(
    groupOpenid,
    senderName,
    senderId,
    text,
    imageUrls.length,
    nowMs
  );

  const botAdmins = getEffectiveBotAdmins(config, env);

  if (isBlacklisted) {
    if (!text.trim() && imageUrls.length === 0) {
      return { handled: false, outcome: "empty_message" };
    }
  } else {
    if (wf.exempt_bot_admins && senderId && botAdmins.has(senderId)) {
      return { handled: false, outcome: "exempt_bot_admin" };
    }
    if (
      wf.exempt_group_admins &&
      (memberRole === "owner" || memberRole === "admin")
    ) {
      return { handled: false, outcome: "exempt_group_admin" };
    }
    if (senderId && wf.whitelist_users.includes(senderId)) {
      return { handled: false, outcome: "exempt_whitelist" };
    }
    if (isPureEmoji && wf.ignore_pure_emoji_face) {
      return { handled: false, outcome: "ignored_pure_emoji" };
    }
    if (imageUrls.length === 0 && text.trim().length < wf.min_text_length) {
      return { handled: false, outcome: "below_min_length" };
    }
    // Only allowlist pure text messages (never bypass image auditing with safe text)
    if (
      imageUrls.length === 0 &&
      checkKeywordAllowlist(text, wf.keyword_allowlist)
    ) {
      return { handled: false, outcome: "keyword_allowlist" };
    }
  }

  // Local fast-path keyword blocklist (zero LLM cost, independent policy)
  const matchedKw = checkKeywordBlocklist(text, wf.keyword_blocklist);
  if (matchedKw !== null) {
    const kwRule = buildKeywordRule(config);
    const decision: AuditDecision = {
      violated: true,
      category_key: kwRule.key,
      category_name: kwRule.name,
      confidence: 1.0,
      reason: "命中本地敏感词规则",
      action: kwRule.action,
      mute_minutes: kwRule.mute_minutes,
      source: "keyword",
    };
    if (config.qq_official_api.debug_log) {
      console.log(
        `[AI-Inspection] 群 ${groupOpenid} 成员 ${senderId} 命中本地敏感词规则: ${matchedKw}`
      );
    }
    await handleViolation({
      config,
      env,
      repo,
      qqClient,
      groupOpenid,
      senderId,
      senderName,
      memberRole,
      messageId,
      text,
      imageCount: imageUrls.length,
      decision,
      nowMs,
    });
    return { handled: true, outcome: "violated_keyword" };
  }

  if (effectiveMode === MODE_KEYWORD_ONLY) {
    if (config.qq_official_api.debug_log) {
      console.log(`[AI-Inspection] ${sched.summary}，跳过 AI 审核`);
    }
    return { handled: false, outcome: "schedule_keyword_only" };
  }

  const categories = buildActiveCategories(config);
  if (Object.keys(categories).length === 0) {
    return { handled: false, outcome: "no_active_categories" };
  }

  const allowed = await repo.allowAudit(
    groupOpenid,
    wf.rate_limit_per_group_per_minute,
    nowMs
  );
  if (!allowed) {
    if (config.qq_official_api.debug_log) {
      console.log(
        `[AI-Inspection] 群 ${groupOpenid} 触发每分钟审核限流 (${wf.rate_limit_per_group_per_minute})`
      );
    }
    return { handled: false, outcome: "rate_limited" };
  }

  await repo.bumpStat("total_checked");
  let decision: AuditDecision;
  try {
    decision = await auditMessageWithLlm({
      text,
      imageUrls,
      senderName,
      senderId,
      contextLines: recentContext,
      categories,
      config,
      fetchImpl,
    });
  } catch (err) {
    await repo.bumpStat("total_errors");
    console.error("[AI-Inspection] 审核消息时调用 LLM 出错:", err);
    return { handled: false, outcome: "llm_error" };
  }

  const threshold = config.moderation_policy.confidence_threshold;
  if (!decision.violated || decision.confidence < threshold) {
    if (config.qq_official_api.debug_log) {
      console.log(
        `[AI-Inspection] 放行群 ${groupOpenid} 消息: violated=${decision.violated}, conf=${decision.confidence.toFixed(2)}, threshold=${threshold.toFixed(2)}`
      );
    }
    return { handled: true, outcome: "safe" };
  }

  await handleViolation({
    config,
    env,
    repo,
    qqClient,
    groupOpenid,
    senderId,
    senderName,
    memberRole,
    messageId,
    text,
    imageCount: imageUrls.length,
    decision,
    nowMs,
  });
  return { handled: true, outcome: "violated_llm" };
}

async function handleViolation(params: {
  config: AppConfig;
  env: Env;
  repo: D1Repository;
  qqClient: QQOfficialClient;
  groupOpenid: string;
  senderId: string;
  senderName: string;
  memberRole: "owner" | "admin" | "member";
  messageId: string;
  text: string;
  imageCount: number;
  decision: AuditDecision;
  nowMs: number;
}): Promise<void> {
  const {
    config,
    env,
    repo,
    qqClient,
    groupOpenid,
    senderId,
    senderName,
    memberRole,
    messageId,
    text,
    imageCount,
    decision,
    nowMs,
  } = params;

  await repo.bumpStat("total_violated");
  const isPrivileged = memberRole === "owner" || memberRole === "admin";
  let execRes: ActionExecutionResult;

  if (isPrivileged) {
    const roleLabel = memberRole === "owner" ? "群主" : "群管理员";
    execRes = {
      recalled: false,
      recall_error: "",
      muted: false,
      mute_error: "",
      escalated: false,
      violation_count: 0,
      final_action: "warn_only",
      final_mute_minutes: 0,
      punishment_skipped_reason: `发送者为 QQ ${roleLabel}，跳过接口处罚，仅记录告警`,
    };
    console.warn(
      `[AI-Inspection] 检测到群 ${groupOpenid} ${roleLabel} ${senderName}(${senderId}) 触发违规（仅日志与告警）: 分类=${decision.category_name}, 原因=${decision.reason}`
    );
  } else {
    execRes = await executeActions({
      config,
      env,
      repo,
      qqClient,
      groupOpenid,
      memberOpenid: senderId,
      messageId,
      decision,
      nowMs,
    });
  }

  let preview = text.trim().replace(/\s+/g, " ");
  if (preview.length > 120) preview = preview.slice(0, 120) + "...";
  if (!preview) preview = "(无文本)";
  if (imageCount > 0) preview += ` [图片x${imageCount}]`;

  await repo.insertViolationLog({
    group_openid: groupOpenid,
    member_openid: senderId,
    sender_name: senderName,
    member_role: memberRole,
    message_id: messageId,
    message_preview: preview,
    image_count: imageCount,
    category_key: decision.category_key,
    category_name: decision.category_name,
    confidence: decision.confidence,
    reason: decision.reason,
    source: decision.source,
    final_action: execRes.final_action,
    mute_minutes: execRes.final_mute_minutes,
    recalled: execRes.recalled,
    recall_error: execRes.recall_error,
    muted: execRes.muted,
    mute_error: execRes.mute_error,
    escalated: execRes.escalated,
    violation_count: execRes.violation_count,
    is_privileged: isPrivileged,
    punishment_skipped_reason: execRes.punishment_skipped_reason,
    created_at: nowMs,
  });

  await sendNotifications({
    config,
    env,
    repo,
    qqClient,
    groupOpenid,
    memberOpenid: senderId,
    senderName,
    messageId,
    preview,
    decision,
    execRes,
    nowMs,
  });
}

async function executeActions(params: {
  config: AppConfig;
  env: Env;
  repo: D1Repository;
  qqClient: QQOfficialClient;
  groupOpenid: string;
  memberOpenid: string;
  messageId: string;
  decision: AuditDecision;
  nowMs: number;
}): Promise<ActionExecutionResult> {
  const {
    config,
    env,
    repo,
    qqClient,
    groupOpenid,
    memberOpenid,
    messageId,
    decision,
    nowMs,
  } = params;
  const policy = config.moderation_policy;
  const esc = config.escalation;

  let finalAction: ModerationAction = decision.action;
  let finalMuteMinutes = decision.mute_minutes || policy.default_mute_minutes;
  let escalated = false;
  let violationCount = 1;

  if (esc.enabled && memberOpenid) {
    const prior = await repo.countRecentViolations(
      groupOpenid,
      memberOpenid,
      esc.window_minutes,
      nowMs
    );
    violationCount = prior + 1;
    if (violationCount >= Math.max(2, esc.threshold_count)) {
      escalated = true;
      finalMuteMinutes = Math.max(finalMuteMinutes, esc.escalate_mute_minutes);
      if (finalAction === "recall_only" || finalAction === "recall_and_mute") {
        finalAction = "recall_and_mute";
      } else {
        finalAction = "mute_only";
      }
    }
  }

  const res: ActionExecutionResult = {
    recalled: false,
    recall_error: "",
    muted: false,
    mute_error: "",
    escalated,
    violation_count: violationCount,
    final_action: finalAction,
    final_mute_minutes: finalMuteMinutes,
    punishment_skipped_reason: "",
  };

  const shouldRecall =
    policy.enable_recall &&
    (finalAction === "recall_only" || finalAction === "recall_and_mute");
  const shouldMute =
    policy.enable_mute &&
    (finalAction === "mute_only" || finalAction === "recall_and_mute");

  if (shouldRecall) {
    const r = await qqClient.recallGroupMessage(
      config,
      env,
      groupOpenid,
      messageId
    );
    res.recalled = r.ok;
    res.recall_error = r.error;
    if (r.ok) {
      await repo.bumpStat("total_recalled");
    } else {
      console.warn(
        `[AI-Inspection] 撤回消息失败 (group=${groupOpenid}, msg=${messageId}): ${r.error}`
      );
    }
  }

  if (shouldMute) {
    const m = await qqClient.muteGroupMember(
      config,
      env,
      groupOpenid,
      memberOpenid,
      finalMuteMinutes
    );
    res.muted = m.ok;
    res.mute_error = m.error;
    if (m.ok) {
      await repo.bumpStat("total_muted");
    } else {
      console.warn(
        `[AI-Inspection] 禁言成员失败 (group=${groupOpenid}, user=${memberOpenid}): ${m.error}`
      );
    }
  }

  return res;
}

async function sendNotifications(params: {
  config: AppConfig;
  env: Env;
  repo: D1Repository;
  qqClient: QQOfficialClient;
  groupOpenid: string;
  memberOpenid: string;
  senderName: string;
  messageId: string;
  preview: string;
  decision: AuditDecision;
  execRes: ActionExecutionResult;
  nowMs: number;
}): Promise<void> {
  const {
    config,
    env,
    repo,
    qqClient,
    groupOpenid,
    memberOpenid,
    senderName,
    messageId,
    preview,
    decision,
    execRes,
    nowMs,
  } = params;

  const policy = config.moderation_policy;
  let actionText: string;

  if (execRes.punishment_skipped_reason) {
    actionText = `仅记录告警（${execRes.punishment_skipped_reason}）`;
  } else {
    const actionParts: string[] = [];
    if (execRes.recalled) actionParts.push("撤回消息");
    if (execRes.muted) actionParts.push(`禁言 ${execRes.final_mute_minutes} 分钟`);
    if (actionParts.length === 0) {
      actionParts.push(ACTION_LABELS[execRes.final_action] ?? "警告提醒");
    }
    actionText = actionParts.join("并");
    if (execRes.escalated) {
      actionText += `（累犯第 ${execRes.violation_count} 次升级处罚）`;
    }
  }

  // Group reminder (never sent for privileged owner/admin protection branch)
  if (!execRes.punishment_skipped_reason && policy.notify_in_group) {
    const noticeText = renderNotifyTemplate(policy.notify_template, {
      user: senderName,
      category: decision.category_name,
      reason: decision.reason,
      action: actionText,
      mute_minutes: String(execRes.final_mute_minutes),
      confidence: decision.confidence.toFixed(2),
    });

    const prefix =
      policy.notify_include_at && memberOpenid ? `<@${memberOpenid}> ` : "";
    const sendRes = await qqClient.sendGroupTextMessage(
      config,
      env,
      groupOpenid,
      `${prefix}${noticeText}`,
      messageId,
      1
    );

    if (sendRes.ok && sendRes.sentId && policy.auto_delete_notice_seconds > 0) {
      await repo.enqueuePendingRecall(
        groupOpenid,
        sendRes.sentId,
        policy.auto_delete_notice_seconds,
        nowMs
      );
    } else if (!sendRes.ok) {
      console.warn(`[AI-Inspection] 发送群内提醒失败: ${sendRes.error}`);
    }
  }

  // Fixed QQ session admin audit notifications (group or C2C)
  const targets = policy.admin_notify_targets ?? [];
  if (targets.length > 0) {
    const recallStatus = execRes.punishment_skipped_reason
      ? `已跳过（${execRes.punishment_skipped_reason}）`
      : execRes.recalled
        ? "成功"
        : execRes.recall_error
          ? `未执行/失败: ${execRes.recall_error}`
          : "未启用";
    const muteStatus = execRes.punishment_skipped_reason
      ? `已跳过（${execRes.punishment_skipped_reason}）`
      : execRes.muted
        ? "成功"
        : execRes.mute_error
          ? `未执行/失败: ${execRes.mute_error}`
          : "未启用";

    let groupDisplay = groupOpenid;
    try {
      const groupEntity = await repo.getEntity("group", groupOpenid);
      const groupName =
        groupEntity?.alias?.trim() || groupEntity?.name?.trim() || "";
      if (groupName) {
        groupDisplay = `${groupName} (${groupOpenid})`;
      }
    } catch {
      // fallback to raw group_openid
    }

    const report =
      "🛡️ AI 群消息审计通知\n" +
      `来源群: ${groupDisplay}\n` +
      `发送者: ${senderName} (${memberOpenid})\n` +
      `违规分类: ${decision.category_name} (${decision.category_key})\n` +
      `判定置信度: ${decision.confidence.toFixed(2)} (来源: ${decision.source})\n` +
      `判定原因: ${decision.reason}\n` +
      `执行结果: ${actionText}\n` +
      `撤回状态: ${recallStatus}\n` +
      `禁言状态: ${muteStatus}\n` +
      `消息摘要: ${preview}`;

    for (const target of targets) {
      if (!target.openid) continue;
      const pushRes =
        target.type === "user"
          ? await qqClient.sendC2CTextMessage(config, env, target.openid, report)
          : await qqClient.sendGroupTextMessage(
              config,
              env,
              target.openid,
              report
            );
      if (!pushRes.ok) {
        console.warn(
          `[AI-Inspection] 推送审计通知到 ${target.type}:${target.openid} 失败: ${pushRes.error}`
        );
      }
    }
  }
}
