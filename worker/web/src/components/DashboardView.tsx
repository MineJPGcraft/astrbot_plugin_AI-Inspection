import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  api,
  type DashboardData,
  formatTime,
  getEntityDisplayName,
  type QQEntityRow,
  shortOpenid,
} from "../api";
import { findEntityByOpenid } from "./OpenIdPicker";

export function DashboardView({ entities }: { entities: QQEntityRow[] }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  const load = async () => {
    setLoading(true);
    setErr("");
    try {
      setData(await api.getDashboard());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>概览看板</h1>
          <div className="page-sub">
            实时运行状态、D1 统计计数与最近违规拦截记录
          </div>
        </div>
        <button className="btn" onClick={load} disabled={loading}>
          <RefreshCw size={14} />
          刷新
        </button>
      </div>

      {err && <div className="alert alert-err">{err}</div>}
      {!data ? (
        <div className="card text-muted">加载中...</div>
      ) : (
        <>
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-label">累计 AI 审核</div>
              <div className="stat-value">{data.stats.total_checked}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">累计拦截违规</div>
              <div className="stat-value text-danger">
                {data.stats.total_violated}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">撤回成功</div>
              <div className="stat-value text-primary">
                {data.stats.total_recalled}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">禁言成功</div>
              <div className="stat-value text-warning">
                {data.stats.total_muted}
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-label">待撤回队列</div>
              <div className="stat-value">{data.pending_recalls}</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">LLM 异常次数</div>
              <div className="stat-value">{data.stats.total_errors}</div>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <h2>运行环境与开关状态</h2>
              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-label">总开关</span>
                  <span className="kv-value">
                    <span
                      className={`badge ${data.enabled ? "badge-ok" : "badge-danger"}`}
                    >
                      {data.enabled ? "已开启" : "已关闭"}
                    </span>
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">当前时段状态</span>
                  <span className="kv-value">{data.schedule.summary}</span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">监控群范围</span>
                  <span className="kv-value">
                    {data.audit_all_groups
                      ? "全量监控（除忽略列表）"
                      : `指定 ${data.monitored_group_count} 个群`}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">主审核模型</span>
                  <span className="kv-value mono">
                    {data.primary_model || "(未配置)"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">启用分类数</span>
                  <span className="kv-value">
                    {data.active_category_count} 类
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">QQ 凭证环境</span>
                  <span className="kv-value">
                    <span
                      className={`badge ${data.env_status.has_qq_env ? "badge-ok" : "badge-warn"}`}
                    >
                      {data.env_status.has_qq_env
                        ? "已配置 Secrets"
                        : "依赖 D1 手动配置"}
                    </span>
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">定时撤回触发</span>
                  <span className="kv-value">
                    <span
                      className={`badge ${data.env_status.has_cron_secret ? "badge-ok" : "badge-info"}`}
                    >
                      {data.env_status.has_cron_secret
                        ? "原生 Cron + 外部 /api/cron/tick"
                        : "原生 Cron（未启用外部令牌）"}
                    </span>
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Webhook 验签</span>
                  <span className="kv-value">
                    <span
                      className={`badge ${data.env_status.verify_qq_signature ? "badge-ok" : "badge-warn"}`}
                    >
                      {data.env_status.verify_qq_signature
                        ? "Ed25519 强制校验"
                        : "已关闭（仅调试）"}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            <div className="card">
              <h2>违规分类分布</h2>
              {data.category_breakdown.length === 0 ? (
                <div className="hint">暂无违规拦截数据</div>
              ) : (
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>分类</th>
                        <th>标识</th>
                        <th>次数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.category_breakdown.map((row) => (
                        <tr key={row.category_key}>
                          <td>{row.category_name}</td>
                          <td className="mono">{row.category_key}</td>
                          <td>
                            <span className="badge badge-info">{row.count}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          <div className="card">
            <h2>最近违规记录</h2>
            {data.recent_violations.length === 0 ? (
              <div className="hint">暂无拦截记录</div>
            ) : (
              <div className="table-wrap">
                <table className="responsive-table dashboard-log-table">
                  <thead>
                    <tr>
                      <th className="log-col-time">时间</th>
                      <th className="log-col-who">群 / 发送者</th>
                      <th className="log-col-cat">分类与置信度</th>
                      <th className="log-col-action">处置结果</th>
                      <th className="log-col-summary">消息摘要</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recent_violations.map((log) => {
                      const groupLabel = getEntityDisplayName(
                        findEntityByOpenid(entities, log.group_openid, ["group"])
                      );
                      const memberLabel =
                        getEntityDisplayName(
                          findEntityByOpenid(entities, log.member_openid, [
                            "group_member",
                          ])
                        ) ||
                        log.sender_name ||
                        shortOpenid(log.member_openid);
                      const groupShort =
                        groupLabel || shortOpenid(log.group_openid);
                      return (
                      <tr key={log.id}>
                        <td
                          data-label="时间"
                          className="mono log-time-cell"
                        >
                          {formatTime(log.created_at)}
                        </td>
                        <td data-label="群 / 发送者">
                          <div
                            className="truncate"
                            title={`${memberLabel} (${log.member_openid})`}
                          >
                            {memberLabel}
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
                        <td data-label="分类与置信度">
                          <div>
                            <span className="badge badge-danger truncate">
                              {log.category_name}
                            </span>
                          </div>
                          <div className="hint truncate">
                            {(log.confidence * 100).toFixed(0)}% · {log.source}
                          </div>
                        </td>
                        <td data-label="处置结果">
                          {log.is_privileged ? (
                            <span className="badge badge-warn">群管仅告警</span>
                          ) : (
                            <div className="row" style={{ gap: 4 }}>
                              {log.recalled ? (
                                <span className="badge badge-ok">已撤回</span>
                              ) : null}
                              {log.muted ? (
                                <span className="badge badge-warn">
                                  禁言 {log.mute_minutes}m
                                </span>
                              ) : null}
                              {!log.recalled && !log.muted ? (
                                <span className="badge badge-info">
                                  {log.final_action}
                                </span>
                              ) : null}
                            </div>
                          )}
                        </td>
                        <td data-label="消息摘要">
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
                            原因：{log.reason}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
