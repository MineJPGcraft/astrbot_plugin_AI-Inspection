import { useEffect, useState } from "react";
import { RefreshCw, Search, Trash2 } from "lucide-react";
import {
  api,
  formatTime,
  getEntityDisplayName,
  type QQEntityRow,
  type ViolationLogRow,
} from "../api";
import { findEntityByOpenid, OpenIdSingleSelect } from "./OpenIdPicker";
import { PurgeModal } from "./PurgeModal";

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
          <div className="page-sub">持久化存储在 D1 的全部违规拦截记录（共 {total} 条）</div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button
            className="btn btn-danger"
            onClick={() => {
              setResetStats(false);
              setPurgeOpen(true);
            }}
            disabled={loading}
          >
            <Trash2 size={14} /> 清理日志
          </button>
          <button className="btn" onClick={() => load(page)} disabled={loading}>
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
          <table className="responsive-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>群 / 成员</th>
                <th>分类与来源</th>
                <th>执行与接口状态</th>
                <th>摘要与原因</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-cell text-muted">
                    暂无匹配记录
                  </td>
                </tr>
              ) : (
                items.map((log) => {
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
                    getEntityDisplayName(memberEntity) || log.sender_name;
                  return (
                  <tr key={log.id}>
                    <td
                      data-label="时间"
                      className="mono"
                      style={{ whiteSpace: "nowrap" }}
                    >
                      {formatTime(log.created_at)}
                    </td>
                    <td data-label="群 / 成员">
                      <div>
                        {memberLabel}{" "}
                        {log.member_role !== "member" && (
                          <span className="badge badge-warn">
                            {log.member_role}
                          </span>
                        )}
                      </div>
                      <div className="hint mono">成员: {log.member_openid}</div>
                      <div className="hint mono">
                        群: {groupLabel ? `${groupLabel} (${log.group_openid})` : log.group_openid}
                      </div>
                    </td>
                    <td data-label="分类与来源">
                      <div>
                        <span className="badge badge-danger">
                          {log.category_name}
                        </span>
                      </div>
                      <div className="hint mono">
                        {log.category_key} · {(log.confidence * 100).toFixed(0)}%
                      </div>
                      <div className="hint">来源: {log.source}</div>
                    </td>
                    <td data-label="执行与接口状态">
                      {log.is_privileged ? (
                        <span className="badge badge-warn">
                          {log.punishment_skipped_reason}
                        </span>
                      ) : (
                        <>
                          <div className="row" style={{ gap: 4 }}>
                            <span
                              className={`badge ${log.recalled ? "badge-ok" : "badge-info"}`}
                            >
                              撤回:{" "}
                              {log.recalled
                                ? "成功"
                                : log.recall_error
                                  ? "失败"
                                  : "否"}
                            </span>
                            <span
                              className={`badge ${log.muted ? "badge-warn" : "badge-info"}`}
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
                                累犯第 {log.violation_count} 次升级
                              </span>
                            ) : null}
                          </div>
                          {log.recall_error && (
                            <div className="hint">
                              撤回错误: {log.recall_error}
                            </div>
                          )}
                          {log.mute_error && (
                            <div className="hint">
                              禁言错误: {log.mute_error}
                            </div>
                          )}
                        </>
                      )}
                    </td>
                    <td data-label="摘要与原因">
                      <div>{log.message_preview}</div>
                      <div className="hint">理由：{log.reason}</div>
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="row" style={{ marginTop: 14, justifyContent: "flex-end" }}>
          <button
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
