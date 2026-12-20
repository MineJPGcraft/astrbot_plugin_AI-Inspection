import { Fragment, useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import {
  api,
  formatTime,
  getEntityDisplayName,
  type QQEntityRow,
  shortOpenid,
  type ViolationLogRow,
} from "../api";
import { findEntityByOpenid, OpenIdSingleSelect, ROLE_LABELS } from "./OpenIdPicker";
import { PurgeModal } from "./PurgeModal";

const SOURCE_LABELS: Record<string, string> = {
  keyword: "敏感词",
  llm_tool: "LLM 工具",
  llm: "LLM JSON",
  llm_text: "LLM 文本",
};

export function LogsView({ entities }: { entities: QQEntityRow[] }) {
  const [items, setItems] = useState<ViolationLogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [groupOpenid, setGroupOpenid] = useState("");
  const [memberOpenid, setMemberOpenid] = useState("");
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [notice, setNotice] = useState("");
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [purging, setPurging] = useState(false);
  const [resetStats, setResetStats] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const pageSize = 20;

  const load = async (targetPage = page) => {
    setLoading(true);
    setErr("");
    try {
      const res = await api.getLogs({
        page: String(targetPage),
        pageSize: String(pageSize),
        group_openid: groupOpenid,
        member_openid: memberOpenid,
        source,
      });
      setItems(res.items);
      setTotal(res.total);
      setExpandedIds(new Set());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "加载日志失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(page);
  }, [page]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const allExpanded =
    items.length > 0 && items.every((item) => expandedIds.has(item.id));

  const toggleExpand = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleExpandAll = () => {
    if (allExpanded) {
      setExpandedIds(new Set());
    } else {
      setExpandedIds(new Set(items.map((item) => item.id)));
    }
  };

  const copyText = async (key: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => {
        setCopiedKey((cur) => (cur === key ? null : cur));
      }, 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handlePurge = async (range: { all: boolean; before_ms?: number }) => {
    setPurging(true);
    setErr("");
    setNotice("");
    try {
      const res = await api.purgeLogs({
        all: range.all,
        before_ms: range.before_ms,
        reset_stats: resetStats,
      });
      setPurgeOpen(false);
      setNotice(
        `已清理 ${res.deleted} 条审计日志${res.stats_reset ? "，并已重置概览统计计数" : ""}。`
      );
      setPage(1);
      await load(1);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "清理日志失败");
      setPurgeOpen(false);
    } finally {
      setPurging(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>审计日志</h1>
          <div className="page-sub">
            持久化存储在 D1 的违规拦截记录（共 {total} 条，点击任意行可展开完整 OpenID 与详情）
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {items.length > 0 && (
            <button
              type="button"
              className="btn"
              onClick={toggleExpandAll}
              disabled={loading}
            >
              {allExpanded ? (
                <>
                  <ChevronsDownUp size={14} /> 全部折叠
                </>
              ) : (
                <>
                  <ChevronsUpDown size={14} /> 全部展开
                </>
              )}
            </button>
          )}
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              setResetStats(false);
              setPurgeOpen(true);
            }}
            disabled={loading}
          >
            <Trash2 size={14} /> 清理日志
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => load(page)}
            disabled={loading}
          >
            <RefreshCw size={14} /> 刷新
          </button>
        </div>
      </div>

      <div className="card">
        <div className="filter-grid">
          <OpenIdSingleSelect
            value={groupOpenid}
            onChange={setGroupOpenid}
            entities={entities}
            allowedTypes={["group"]}
            placeholder="按 QQ 群 / group_openid 筛选"
          />
          <OpenIdSingleSelect
            value={memberOpenid}
            onChange={setMemberOpenid}
            entities={entities}
            allowedTypes={["group_member"]}
            preferGroupOpenid={groupOpenid.trim() || undefined}
            placeholder="按成员 / member_openid 筛选"
          />
          <select
            className="select"
            value={source}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value="">全部来源</option>
            <option value="keyword">本地敏感词</option>
            <option value="llm_tool">LLM 工具调用</option>
            <option value="llm">LLM JSON</option>
            <option value="llm_text">LLM 纯文本兜底</option>
          </select>
          <button
            type="button"
            className="btn btn-primary mobile-full-btn"
            onClick={() => {
              setPage(1);
              void load(1);
            }}
          >
            <Search size={14} /> 查询
          </button>
        </div>
      </div>

      {notice && <div className="alert alert-ok">{notice}</div>}
      {err && <div className="alert alert-err">{err}</div>}

      <div className="card">
        <div className="table-wrap">
          <table className="responsive-table log-table">
            <thead>
              <tr>
                <th className="log-col-toggle" aria-label="展开详情" />
                <th className="log-col-time">时间</th>
                <th className="log-col-who">群 / 成员</th>
                <th className="log-col-cat">分类与来源</th>
                <th className="log-col-action">处置状态</th>
                <th className="log-col-summary">摘要与原因</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-cell text-muted">
                    暂无匹配记录
                  </td>
                </tr>
              ) : (
                items.map((log) => {
                  const expanded = expandedIds.has(log.id);
                  const groupEntity = findEntityByOpenid(
                    entities,
                    log.group_openid,
                    ["group"]
                  );
                  const groupLabel = getEntityDisplayName(groupEntity);
                  const memberEntity = findEntityByOpenid(
                    entities,
                    log.member_openid,
                    ["group_member"]
                  );
                  const memberLabel =
                    getEntityDisplayName(memberEntity) ||
                    log.sender_name ||
                    shortOpenid(log.member_openid);
                  const groupShort =
                    groupLabel || shortOpenid(log.group_openid);
                  const hasExecError = Boolean(
                    log.recall_error || log.mute_error
                  );

                  return (
                    <Fragment key={log.id}>
                      <tr
                        className={`log-summary-row ${expanded ? "expanded" : ""}`}
                        onClick={() => toggleExpand(log.id)}
                      >
                        <td className="log-toggle-cell">
                          <button
                            type="button"
                            className="log-expand-btn"
                            aria-expanded={expanded}
                            aria-label={expanded ? "折叠详情" : "展开详情"}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpand(log.id);
                            }}
                          >
                            {expanded ? (
                              <ChevronDown size={15} />
                            ) : (
                              <ChevronRight size={15} />
                            )}
                          </button>
                        </td>

                        <td data-label="时间" className="mono log-time-cell">
                          {formatTime(log.created_at)}
                        </td>

                        <td data-label="群 / 成员">
                          <div
                            className="log-primary-line"
                            title={`${memberLabel} (${log.member_openid})`}
                          >
                            <span className="truncate">{memberLabel}</span>
                            {log.member_role !== "member" && (
                              <span className="badge badge-warn">
                                {ROLE_LABELS[log.member_role] ?? log.member_role}
                              </span>
                            )}
                          </div>
                          <div
                            className="hint truncate"
                            title={
                              groupLabel
                                ? `${groupLabel} (${log.group_openid})`
                                : log.group_openid
                            }
                          >
                            {groupShort}
                          </div>
                        </td>

                        <td data-label="分类与来源">
                          <div className="log-primary-line">
                            <span
                              className="badge badge-danger truncate"
                              title={`${log.category_name} (${log.category_key})`}
                            >
                              {log.category_name}
                            </span>
                          </div>
                          <div
                            className="hint truncate"
                            title={`${log.category_key} · ${log.source}`}
                          >
                            {(log.confidence * 100).toFixed(0)}% ·{" "}
                            {SOURCE_LABELS[log.source] ?? log.source}
                          </div>
                        </td>

                        <td data-label="处置状态">
                          {log.is_privileged ? (
                            <span
                              className="badge badge-warn"
                              title={log.punishment_skipped_reason}
                            >
                              群管仅告警
                            </span>
                          ) : (
                            <div className="row" style={{ gap: 4 }}>
                              <span
                                className={`badge ${
                                  log.recalled
                                    ? "badge-ok"
                                    : log.recall_error
                                      ? "badge-danger"
                                      : "badge-info"
                                }`}
                              >
                                撤回:{" "}
                                {log.recalled
                                  ? "成功"
                                  : log.recall_error
                                    ? "失败"
                                    : "否"}
                              </span>
                              <span
                                className={`badge ${
                                  log.muted
                                    ? "badge-warn"
                                    : log.mute_error
                                      ? "badge-danger"
                                      : "badge-info"
                                }`}
                              >
                                禁言:{" "}
                                {log.muted
                                  ? `${log.mute_minutes}m`
                                  : log.mute_error
                                    ? "失败"
                                    : "否"}
                              </span>
                              {log.escalated ? (
                                <span className="badge badge-danger">
                                  累犯#{log.violation_count}
                                </span>
                              ) : null}
                            </div>
                          )}
                          {hasExecError && !expanded && (
                            <div className="hint text-danger truncate">
                              有接口报错（点击展开查看）
                            </div>
                          )}
                        </td>

                        <td data-label="摘要与原因">
                          <div
                            className="log-preview-line"
                            title={log.message_preview}
                          >
                            {log.message_preview}
                          </div>
                          <div
                            className="hint log-reason-line"
                            title={log.reason}
                          >
                            理由：{log.reason}
                          </div>
                        </td>
                      </tr>

                      {expanded && (
                        <tr className="log-detail-row">
                          <td colSpan={6} className="log-detail-cell">
                            <div className="log-detail-panel">
                              <div className="log-detail-grid">
                                <div className="log-detail-item">
                                  <span className="log-detail-label">
                                    来源群
                                  </span>
                                  <div className="log-detail-value">
                                    {groupLabel && (
                                      <span style={{ fontWeight: 600 }}>
                                        {groupLabel}
                                      </span>
                                    )}
                                    <span className="mono text-muted">
                                      {log.group_openid}
                                    </span>
                                    <button
                                      type="button"
                                      className="btn btn-sm log-copy-btn"
                                      onClick={() =>
                                        void copyText(
                                          `g-${log.id}`,
                                          log.group_openid
                                        )
                                      }
                                      title="复制 group_openid"
                                    >
                                      {copiedKey === `g-${log.id}` ? (
                                        <Check size={12} />
                                      ) : (
                                        <Copy size={12} />
                                      )}
                                    </button>
                                  </div>
                                </div>

                                <div className="log-detail-item">
                                  <span className="log-detail-label">
                                    发送成员
                                  </span>
                                  <div className="log-detail-value">
                                    <span style={{ fontWeight: 600 }}>
                                      {memberLabel}
                                    </span>
                                    <span className="badge badge-info">
                                      {ROLE_LABELS[log.member_role] ??
                                        log.member_role}
                                    </span>
                                    <span className="mono text-muted">
                                      {log.member_openid}
                                    </span>
                                    <button
                                      type="button"
                                      className="btn btn-sm log-copy-btn"
                                      onClick={() =>
                                        void copyText(
                                          `m-${log.id}`,
                                          log.member_openid
                                        )
                                      }
                                      title="复制 member_openid"
                                    >
                                      {copiedKey === `m-${log.id}` ? (
                                        <Check size={12} />
                                      ) : (
                                        <Copy size={12} />
                                      )}
                                    </button>
                                  </div>
                                </div>

                                <div className="log-detail-item">
                                  <span className="log-detail-label">
                                    判定元数据
                                  </span>
                                  <div className="log-detail-value mono">
                                    分类: {log.category_key} · 置信度:{" "}
                                    {(log.confidence * 100).toFixed(1)}% · 来源:{" "}
                                    {log.source}
                                    {log.image_count > 0
                                      ? ` · 图片: ${log.image_count} 张`
                                      : ""}
                                    {log.escalated
                                      ? ` · 累犯第 ${log.violation_count} 次升级`
                                      : ""}
                                  </div>
                                </div>

                                {log.message_id && (
                                  <div className="log-detail-item">
                                    <span className="log-detail-label">
                                      消息 ID
                                    </span>
                                    <div className="log-detail-value">
                                      <span className="mono text-muted">
                                        {log.message_id}
                                      </span>
                                      <button
                                        type="button"
                                        className="btn btn-sm log-copy-btn"
                                        onClick={() =>
                                          void copyText(
                                            `mid-${log.id}`,
                                            log.message_id
                                          )
                                        }
                                        title="复制 message_id"
                                      >
                                        {copiedKey === `mid-${log.id}` ? (
                                          <Check size={12} />
                                        ) : (
                                          <Copy size={12} />
                                        )}
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>

                              <div className="log-detail-block">
                                <div className="log-detail-label">
                                  完整消息摘要
                                </div>
                                <div className="log-detail-text">
                                  {log.message_preview}
                                </div>
                              </div>

                              <div className="log-detail-block">
                                <div className="log-detail-label">
                                  完整判定理由
                                </div>
                                <div className="log-detail-text">
                                  {log.reason || "-"}
                                </div>
                              </div>

                              {(log.punishment_skipped_reason ||
                                log.recall_error ||
                                log.mute_error) && (
                                <div className="log-detail-block">
                                  <div className="log-detail-label">
                                    执行说明 / 接口错误
                                  </div>
                                  {log.punishment_skipped_reason && (
                                    <div className="text-warning">
                                      {log.punishment_skipped_reason}
                                    </div>
                                  )}
                                  {log.recall_error && (
                                    <div className="text-danger mono">
                                      撤回错误: {log.recall_error}
                                    </div>
                                  )}
                                  {log.mute_error && (
                                    <div className="text-danger mono">
                                      禁言错误: {log.mute_error}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="row" style={{ marginTop: 14, justifyContent: "flex-end" }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}
          >
            上一页
          </button>
          <span className="hint">
            第 {page} / {totalPages} 页
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            下一页
          </button>
        </div>
      </div>

      <PurgeModal
        open={purgeOpen}
        title="清理审计日志"
        description="按违规记录时间清理 D1 中的历史审计日志，方便维护或私有测试后重置。"
        timeFieldLabel="违规发生时间"
        busy={purging}
        onClose={() => setPurgeOpen(false)}
        onConfirm={handlePurge}
      >
        <label className="check-row">
          <input
            type="checkbox"
            checked={resetStats}
            disabled={purging}
            onChange={(e) => setResetStats(e.target.checked)}
          />
          <div>
            <div style={{ fontWeight: 600 }}>同时清零概览看板运行统计计数</div>
            <div className="hint" style={{ marginTop: 2 }}>
              勾选后会把累计 AI 审核、拦截违规、撤回、禁言与异常计数全部归零。
            </div>
          </div>
        </label>
      </PurgeModal>
    </div>
  );
}
