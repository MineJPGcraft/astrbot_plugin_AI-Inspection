import { useMemo, useState } from "react";
import {
  Check,
  Copy,
  Edit3,
  MessageSquare,
  RefreshCw,
  Trash2,
  User,
  Users,
  X,
} from "lucide-react";
import {
  api,
  formatTime,
  getEntityDisplayName,
  type QQEntityRow,
  type QQEntityType,
  shortOpenid,
} from "../api";
import { ENTITY_TYPE_LABELS, ROLE_LABELS } from "./OpenIdPicker";

export function ContactsPanel({
  entities,
  loading,
  onRefresh,
}: {
  entities: QQEntityRow[];
  loading: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [typeFilter, setTypeFilter] = useState<QQEntityType | "">("");
  const [search, setSearch] = useState("");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftAlias, setDraftAlias] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const counts = useMemo(() => {
    let group = 0;
    let member = 0;
    let c2c = 0;
    for (const e of entities) {
      if (e.entity_type === "group") group++;
      else if (e.entity_type === "group_member") member++;
      else if (e.entity_type === "c2c_user") c2c++;
    }
    return { all: entities.length, group, member, c2c };
  }, [entities]);

  const groupNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of entities) {
      if (e.entity_type === "group") {
        const name = getEntityDisplayName(e);
        if (name) map.set(e.openid, name);
      }
    }
    return map;
  }, [entities]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entities.filter((e) => {
      if (typeFilter && e.entity_type !== typeFilter) return false;
      if (!q) return true;
      const gName = e.last_group_openid
        ? groupNameMap.get(e.last_group_openid) ?? ""
        : "";
      return (
        e.openid.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.alias.toLowerCase().includes(q) ||
        e.last_preview.toLowerCase().includes(q) ||
        e.last_group_openid.toLowerCase().includes(q) ||
        gName.toLowerCase().includes(q)
      );
    });
  }, [entities, typeFilter, search, groupNameMap]);

  const startEdit = (entity: QQEntityRow) => {
    setEditingKey(`${entity.entity_type}:${entity.openid}`);
    setDraftAlias(entity.alias);
    setNotice(null);
  };

  const saveAlias = async (entity: QQEntityRow) => {
    const key = `${entity.entity_type}:${entity.openid}`;
    setBusyKey(key);
    setNotice(null);
    try {
      await api.updateEntityAlias(entity.entity_type, entity.openid, draftAlias);
      setEditingKey(null);
      await onRefresh();
      setNotice({ type: "ok", text: "备注名称已保存到 Cloudflare D1" });
    } catch (e) {
      setNotice({
        type: "err",
        text: e instanceof Error ? e.message : "保存备注失败",
      });
    } finally {
      setBusyKey(null);
    }
  };

  const removeEntity = async (entity: QQEntityRow) => {
    const key = `${entity.entity_type}:${entity.openid}`;
    setBusyKey(key);
    setNotice(null);
    try {
      await api.deleteEntity(entity.entity_type, entity.openid);
      await onRefresh();
      setNotice({ type: "ok", text: "已移除该历史记录" });
    } catch (e) {
      setNotice({
        type: "err",
        text: e instanceof Error ? e.message : "删除失败",
      });
    } finally {
      setBusyKey(null);
    }
  };

  const copyId = async (openid: string) => {
    try {
      await navigator.clipboard.writeText(openid);
      setCopiedId(openid);
      setTimeout(() => {
        setCopiedId((cur) => (cur === openid ? null : cur));
      }, 1500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="card">
      <div className="row" style={{ marginBottom: 12 }}>
        <div>
          <h2 style={{ margin: 0 }}>QQ 历史通讯录（持久化名称与 OpenID）</h2>
          <div className="hint">
            自动持久化收过消息的 QQ 群、群成员与私聊用户。QQ 官方接口默认不下发群名，可在此设置备注名，所有下拉选择框将同步展示。
          </div>
        </div>
        <div className="spacer" />
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void onRefresh()}
          disabled={loading}
        >
          <RefreshCw size={13} /> 刷新列表
        </button>
      </div>

      {notice && (
        <div
          className={`alert ${notice.type === "ok" ? "alert-ok" : "alert-err"}`}
        >
          {notice.text}
        </div>
      )}

      <div className="contacts-toolbar">
        <div className="chip-group">
          <button
            type="button"
            className={`chip-btn ${typeFilter === "" ? "active" : ""}`}
            onClick={() => setTypeFilter("")}
          >
            全部 ({counts.all})
          </button>
          <button
            type="button"
            className={`chip-btn ${typeFilter === "group" ? "active" : ""}`}
            onClick={() => setTypeFilter("group")}
          >
            <Users size={12} style={{ verticalAlign: "-1px", marginRight: 4 }} />
            QQ 群 ({counts.group})
          </button>
          <button
            type="button"
            className={`chip-btn ${typeFilter === "group_member" ? "active" : ""}`}
            onClick={() => setTypeFilter("group_member")}
          >
            <User size={12} style={{ verticalAlign: "-1px", marginRight: 4 }} />
            群成员 ({counts.member})
          </button>
          <button
            type="button"
            className={`chip-btn ${typeFilter === "c2c_user" ? "active" : ""}`}
            onClick={() => setTypeFilter("c2c_user")}
          >
            <MessageSquare
              size={12}
              style={{ verticalAlign: "-1px", marginRight: 4 }}
            />
            私聊用户 ({counts.c2c})
          </button>
        </div>

        <input
          className="input contacts-search"
          placeholder="搜索备注 / 昵称 / OpenID / 最近发言..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="table-wrap">
        <table className="responsive-table">
          <thead>
            <tr>
              <th>类型</th>
              <th>名称与备注</th>
              <th>OpenID</th>
              <th>最近消息与活跃</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} className="empty-cell text-muted">
                  {entities.length === 0
                    ? "暂未收到 QQ 消息，在群里或私聊给机器人发一条消息后即自动收录"
                    : "无匹配的通讯录记录"}
                </td>
              </tr>
            ) : (
              filtered.map((entity) => {
                const key = `${entity.entity_type}:${entity.openid}`;
                const isEditing = editingKey === key;
                const isBusy = busyKey === key;
                const displayName = getEntityDisplayName(entity);
                const groupLabel =
                  entity.entity_type === "group_member" &&
                  entity.last_group_openid
                    ? groupNameMap.get(entity.last_group_openid) ||
                      shortOpenid(entity.last_group_openid)
                    : "";

                return (
                  <tr key={key}>
                    <td data-label="类型" style={{ whiteSpace: "nowrap" }}>
                      <span
                        className={`badge ${
                          entity.entity_type === "group"
                            ? "badge-ok"
                            : entity.entity_type === "c2c_user"
                              ? "badge-info"
                              : "badge-warn"
                        }`}
                      >
                        {ENTITY_TYPE_LABELS[entity.entity_type]}
                      </span>
                      {entity.last_role && entity.last_role !== "member" && (
                        <span
                          className="badge badge-danger"
                          style={{ marginLeft: 4 }}
                        >
                          {ROLE_LABELS[entity.last_role] ?? entity.last_role}
                        </span>
                      )}
                    </td>
                    <td data-label="名称与备注">
                      {isEditing ? (
                        <div className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                          <input
                            className="input"
                            style={{ minHeight: 32, padding: "4px 8px" }}
                            value={draftAlias}
                            onChange={(e) => setDraftAlias(e.target.value)}
                            placeholder="输入易识别的备注名..."
                            autoFocus
                            onKeyDown={(e) => {
                              if (e.key === "Enter") void saveAlias(entity);
                              if (e.key === "Escape") setEditingKey(null);
                            }}
                          />
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={isBusy}
                            onClick={() => void saveAlias(entity)}
                            title="保存备注"
                          >
                            <Check size={13} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={isBusy}
                            onClick={() => setEditingKey(null)}
                            title="取消"
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ) : (
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {displayName || (
                              <span className="text-muted">（未命名）</span>
                            )}
                          </div>
                          {entity.alias &&
                            entity.name &&
                            entity.alias !== entity.name && (
                              <div className="hint">原昵称：{entity.name}</div>
                            )}
                          {groupLabel && (
                            <div className="hint">最近所在群：{groupLabel}</div>
                          )}
                        </div>
                      )}
                    </td>
                    <td data-label="OpenID">
                      <div className="row" style={{ gap: 6 }}>
                        <span className="mono">{entity.openid}</span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ minHeight: 24, padding: "2px 6px" }}
                          onClick={() => void copyId(entity.openid)}
                          title="复制 OpenID"
                        >
                          {copiedId === entity.openid ? (
                            <Check size={12} />
                          ) : (
                            <Copy size={12} />
                          )}
                        </button>
                      </div>
                    </td>
                    <td data-label="最近消息与活跃">
                      <div>
                        {entity.last_preview || (
                          <span className="text-muted">-</span>
                        )}
                      </div>
                      <div className="hint">
                        {formatTime(entity.last_seen_at)} · 消息{" "}
                        {entity.message_count} 条
                      </div>
                    </td>
                    <td data-label="操作" style={{ whiteSpace: "nowrap" }}>
                      <div className="row" style={{ gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={isBusy}
                          onClick={() => startEdit(entity)}
                        >
                          <Edit3 size={12} /> 备注
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          disabled={isBusy}
                          onClick={() => void removeEntity(entity)}
                          title="从通讯录移除"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
