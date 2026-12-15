import {
  buildActiveCategories,
  buildKeywordRule,
} from "../config/defaults";
import type { D1Repository } from "../db/repo";
import type { QQOfficialClient } from "../qq/client";
import {
  ACTION_LABELS,
  type AppConfig,
  type Env,
  type MemberRole,
} from "../types";
import { auditMessageWithLlm, checkKeywordBlocklist } from "./llm";
import { getEffectiveBotAdmins, isGroupMonitored } from "./pipeline";
import { evaluateSchedule } from "./schedule";

export async function handleAuditCommand(params: {
  rawText: string;
  groupOpenid: string;
  senderId: string;
  senderName: string;
  memberRole: MemberRole;
  isC2C: boolean;
  config: AppConfig;
  env: Env;
  repo: D1Repository;
  qqClient: QQOfficialClient;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<string | null> {
  const {
    rawText,
    groupOpenid,
    senderId,
    senderName,
    memberRole,
    isC2C,
    config,
    env,
    repo,
    qqClient,
    fetchImpl = fetch,
    nowMs = Date.now(),
  } = params;

  const rest = rawText.replace(/^\/audit\b/i, "").trim();
  const [subRaw, ...argParts] = rest ? rest.split(/\s+/) : ["help"];
  const sub = (subRaw || "help").toLowerCase();

  const admins = getEffectiveBotAdmins(config, env);
  const isAdmin = Boolean(senderId && admins.has(senderId));
  const isGroupPrivileged =
    !isC2C && (memberRole === "owner" || memberRole === "admin");

  if (sub === "id") {
    // Allow configured bot admins, group owners/admins, or anyone during initial bootstrap
    if (!isAdmin && !isGroupPrivileged && admins.size > 0) {
      console.warn(
        `[AI-Inspection] 拒绝未授权用户执行 /audit id: sender=${senderId}, role=${memberRole}, adminsCount=${admins.size}`
      );
      return null;
    }
    if (isC2C) {
      return `会话类型: QQ 私聊 (C2C)\nuser_openid: ${senderId || "(未知)"}`;
    }
    return (
      `group_openid: ${groupOpenid || "(非群聊)"}\n` +
      `member_openid: ${senderId || "(未知)"}\n` +
      `member_role: ${memberRole}`
    );
  }

  if (!isAdmin) {
    console.warn(
      `[AI-Inspection] 拒绝未授权用户执行 /audit ${sub}: sender=${senderId}, role=${memberRole}, adminsCount=${admins.size}`
    );
    if (admins.size === 0) {
      return (
        "⚠️ 尚未配置机器人管理员 OpenID。\n" +
        `您当前的 OpenID 为：${senderId || "(未知)"}\n` +
        "请将其添加到 Web 控制台「黑白名单与敏感词 -> 机器人管理员 OpenID」或环境变量 ADMIN_OPENIDS 后再使用此指令。"
      );
    }
    return null;
  }

  if (sub === "status") {
    const monitored = groupOpenid ? isGroupMonitored(config, groupOpenid) : false;
    const categories = buildActiveCategories(config);
    const sched = evaluateSchedule(config, nowMs);
    const stats = await repo.getStats();
    const pendingRecalls = await repo.countPendingRecalls();
    return (
      "🛡️ AI 群消息审核状态 (Standalone Worker)\n" +
      `总开关: ${config.enabled ? "已开启" : "已关闭"}\n` +
      `当前群监控: ${isC2C ? "私聊会话" : monitored ? "✅ 已启用" : "❌ 未启用"}\n` +
      `时段状态: ${sched.summary}\n` +
      `主 LLM: ${config.llm.primary.model || "未配置"}\n` +
      `启用分类数: ${Object.keys(categories).length}\n` +
      `待撤回队列: ${pendingRecalls}\n` +
      `累计审核: ${stats.total_checked} | 拦截违规: ${stats.total_violated} | ` +
      `撤回成功: ${stats.total_recalled} | 禁言成功: ${stats.total_muted} | 异常: ${stats.total_errors}`
    );
  }

  if (sub === "enable") {
    if (!groupOpenid) {
      return "请在需要开启审核的 QQ 群内发送此指令。";
    }
    const next: AppConfig = JSON.parse(JSON.stringify(config));
    next.scope.ignored_group_ids = next.scope.ignored_group_ids.filter(
      (id) => id !== groupOpenid
    );
    if (!next.scope.monitored_group_ids.includes(groupOpenid)) {
      next.scope.monitored_group_ids.push(groupOpenid);
    }
    await repo.saveConfig(next, nowMs);
    return `✅ 已为当前群 (${groupOpenid}) 开启 AI 消息审核。`;
  }

  if (sub === "disable") {
    if (!groupOpenid) {
      return "请在需要关闭审核的 QQ 群内发送此指令。";
    }
    const next: AppConfig = JSON.parse(JSON.stringify(config));
    next.scope.monitored_group_ids = next.scope.monitored_group_ids.filter(
      (id) => id !== groupOpenid
    );
    if (
      next.scope.audit_all_groups &&
      !next.scope.ignored_group_ids.includes(groupOpenid)
    ) {
      next.scope.ignored_group_ids.push(groupOpenid);
    }
    await repo.saveConfig(next, nowMs);
    return `⏸️ 已为当前群 (${groupOpenid}) 关闭 AI 消息审核。`;
  }

  if (sub === "test") {
    const sample = rest.slice(subRaw.length).trim();
    if (!sample) {
      return "用法：/audit test <需要测试审核的文本内容>";
    }

    const matchedKw = checkKeywordBlocklist(
      sample,
      config.whitelist_and_filter.keyword_blocklist
    );
    if (matchedKw !== null) {
      const kwRule = buildKeywordRule(config);
      const label = ACTION_LABELS[kwRule.action] ?? kwRule.action;
      return (
        "🧪 审核试运行结果（本地敏感词层命中）\n" +
        "是否违规: ⚠️ 是\n" +
        `命中分类: ${kwRule.name} (${kwRule.key})\n` +
        "置信度: 1.00\n" +
        `计划动作: ${label}${kwRule.action.includes("mute") ? `（${kwRule.mute_minutes} 分钟）` : ""}\n` +
        "理由: 命中本地敏感词规则"
      );
    }

    const categories = buildActiveCategories(config);
    if (Object.keys(categories).length === 0) {
      return "当前未启用任何审核分类，无法试运行。";
    }

    try {
      const decision = await auditMessageWithLlm({
        text: sample,
        imageUrls: [],
        senderName: senderName || "测试用户",
        senderId: senderId || "test_user",
        contextLines: [],
        categories,
        config,
        fetchImpl,
      });
      const label = ACTION_LABELS[decision.action] ?? decision.action;
      return (
        "🧪 AI 审核试运行结果\n" +
        `是否违规: ${decision.violated ? "⚠️ 是" : "✅ 否"}\n` +
        `命中分类: ${decision.category_name} (${decision.category_key})\n` +
        `置信度: ${decision.confidence.toFixed(2)} (来源: ${decision.source})\n` +
        `计划动作: ${label}${decision.action.includes("mute") ? `（${decision.mute_minutes} 分钟）` : ""}\n` +
        `理由: ${decision.reason}`
      );
    } catch (err) {
      return `❌ 试运行审核失败：${err instanceof Error ? err.message : String(err)}`;
    }
  }

  if (sub === "unmute") {
    const targetId = (argParts[0] ?? "").trim();
    if (!groupOpenid || !targetId) {
      return "用法（在群内发送）：/audit unmute <member_openid>";
    }
    const res = await qqClient.unmuteGroupMember(
      config,
      env,
      groupOpenid,
      targetId
    );
    return res.ok
      ? `✅ 已请求解除 ${targetId} 的禁言。`
      : `❌ 解除禁言失败：${res.error}`;
  }

  return (
    "🛡️ /audit 管理指令帮助\n" +
    "/audit status - 查看审核状态与统计\n" +
    "/audit id - 查看当前群/用户 OpenID\n" +
    "/audit enable - 在当前群开启审核\n" +
    "/audit disable - 在当前群关闭审核\n" +
    "/audit test <文本> - 试运行敏感词与 AI 审核\n" +
    "/audit unmute <member_openid> - 解除成员禁言"
  );
}
