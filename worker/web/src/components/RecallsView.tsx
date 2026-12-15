import { useEffect, useState } from "react";
import { Play, RefreshCw } from "lucide-react";
import {
  api,
  formatTime,
  getEntityDisplayName,
  type PendingRecallRow,
  type QQEntityRow,
} from "../api";
import { findEntityByOpenid } from "./OpenIdPicker";

export function RecallsView({ entities }: { entities: QQEntityRow[] }) {
  const [items, setItems] = useState<PendingRecallRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await api.getRecalls();
      setItems(res.items);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const triggerNow = async () => {
    setRunning(true);
    setNotice("");
    setErr("");
    try {
      const res = await api.runRecallsNow();
      setNotice(
        `执行完成：处理 ${res.processed} 条，成功撤回 ${res.recalled} 条，超时过期 ${res.expired} 条，失败 ${res.failed} 条。`
      );
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "执行失败");
    } finally {
      setRunning(false);
    }
  };

  const statusBadge = (status: string) => {
    if (status === "done") return <span className="badge badge-ok">已撤回</span>;
    if (status === "pending")
      return <span className="badge badge-info">等待触发</span>;
    if (status === "expired")
      return <span className="badge badge-warn">已超2分钟窗口</span>;
    return <span className="badge badge-danger">失败</span>;
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>延时撤回队列</h1>
          <div className="page-sub">
            外部定时服务周期请求 <code>POST /api/cron/tick</code>（携带{" "}
            <code>Authorization: Bearer &lt;CRON_SECRET&gt;</code>）消费本队列
          </div>
        </div>
        <div className="row">
          <button className="btn" onClick={load} disabled={loading}>
            <RefreshCw size={14} /> 刷新
          </button>
          <button
            className="btn btn-primary"
            onClick={triggerNow}
            disabled={running}
          >
            <Play size={14} /> {running ? "执行中..." : "立即触发 Tick"}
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
                <th>ID</th>
                <th>状态</th>
                <th>群 OpenID</th>
                <th>消息 ID</th>
                <th>计划撤回时间</th>
                <th>尝试次数</th>
                <th>错误信息</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty-cell text-muted">
                    队列为空
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const groupLabel = getEntityDisplayName(
                    findEntityByOpenid(entities, item.group_openid, ["group"])
                  );
                  return (
                  <tr key={item.id}>
                    <td data-label="ID" className="mono">
                      #{item.id}
                    </td>
                    <td data-label="状态">{statusBadge(item.status)}</td>
                    <td data-label="群 OpenID">
                      {groupLabel && (
                        <div style={{ fontWeight: 600 }}>{groupLabel}</div>
                      )}
                      <div className="mono hint" style={{ marginTop: 0 }}>
                        {item.group_openid}
                      </div>
                    </td>
                    <td data-label="消息 ID" className="mono">
                      {item.message_id}
                    </td>
                    <td data-label="计划撤回时间" className="mono">
                      {formatTime(item.recall_at)}
                    </td>
                    <td data-label="尝试次数">{item.attempts}</td>
                    <td data-label="错误信息" className="hint">
                      {item.last_error || "-"}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
