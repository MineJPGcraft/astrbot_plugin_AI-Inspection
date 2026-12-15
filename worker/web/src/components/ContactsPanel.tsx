import { useMemo, useState } from "react";
import {
  Check,
  CloudDownload,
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
} from "../api";
import {
  buildGroupNameMap,
  ENTITY_TYPE_LABELS,
  getMemberMemberships,
  MemberRoleBadges,
  ROLE_LABELS,
} from "./OpenIdPicker";
import { PurgeModal } from "./PurgeModal";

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
  const [syncingAll, setSyncingAll] = useState(false);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [purging, setPurging] = useState(false);
  const [purgeType, setPurgeType] = useState<QQEntityType | "">("");
  const [keepAliased, setKeepAliased] = useState(true);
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

  const groupNameMap = useMemo(() => buildGroupNameMap(entities), [entities]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entities.filter((e) => {
      if (typeFilter && e.entity_type !== typeFilter) return false;
      if (!q) return true;
      if (
        e.openid.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.alias.toLowerCase().includes(q) ||
        e.last_preview.toLowerCase().includes(q)
      ) {
        return true;
      }
      if (e.entity_type === "group_member") {
        return getMemberMemberships(e).some((m) => {
          const gName = (groupNameMap.get(m.group_openid) ?? "").toLowerCase();
          const roleLabel = (ROLE_LABELS[m.role] ?? m.role).toLowerCase();
          return (
            m.group_openid.toLowerCase().includes(q) ||
            gName.includes(q) ||
            roleLabel.includes(q) ||
            m.role.toLowerCase().includes(q)
          );
        });
      }
      return false;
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

  const syncGroups = async (groupOpenid?: string) => {
    if (groupOpenid) {
      setBusyKey(`group:${groupOpenid}`);
    } else {
      setSyncingAll(true);
    }
    setNotice(null);
    try {
      const res = await api.syncGroupNames(groupOpenid);
      await onRefresh();
      if (res.total === 0) {
        setNotice({ type: "err", text: "暂无已收录的 QQ 群可同步。" });
      } else if (res.failed_groups === 0) {
        setNotice({
          type: "ok",
          text: `成功同步 ${res.synced_groups} 个群名称并写入 D1。`,
        });
      } else {
        const firstErr = res.results.find((r) => !r.ok)?.error ?? "";
        const permHint = firstErr.includes("11253")
          ? "（QQ 开放平台提示 11253 无权限时，可直接在下方手动设置备注名）"
          : "";
        setNotice({
          type: res.synced_groups > 0 ? "ok" : "err",
          text: `同步完成：成功 ${res.synced_groups} 个，失败 ${res.failed_groups} 个。${firstErr ? `详情：${firstErr}` : ""}${permHint}`,
        });
      }
    } catch (e) {
      setNotice({
        type: "err",
        text: e instanceof Error ? e.message : "同步群名失败",
      });
    } finally {
      setBusyKey(null);
      setSyncingAll(false);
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

  const handlePurge = async (range: { all: boolean; before_ms?: number }) => {
    setPurging(true);
    setNotice(null);
    try {
      const res = await api.purgeEntities({
        all: range.all,
        before_ms: range.before_ms,
        entity_type: purgeType,
        keep_aliased: keepAliased,
      });
      setPurgeOpen(false);
      await onRefresh();
      setNotice({
        type: "ok",
        text: `已清理 ${res.deleted} 条通讯录记录${res.deleted_memberships > 0 ? `（含 ${res.deleted_memberships} 条关联群成员身份）` : ""}。`,
      });
    } catch (e) {
      setNotice({
        type: "err",
        text: e instanceof Error ? e.message : "清理通讯录失败",
      });
      setPurgeOpen(false);
    } finally {
      setPurging(false);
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
            自动通过 QQ 官方 <code>GET /v2/groups/&#123;group_openid&#125;/info</code> 拉取群名，并按群分别持久化每个成员的角色身份；也支持手动设置备注名覆盖显示。
          </div>
        </div>
        <div className="spacer" />
        <div className="row" style={{ gap: 8 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void syncGroups()}
            disabled={syncingAll || counts.group === 0}
          >
            <CloudDownload size={13} />
            {syncingAll ? "同步群名中..." : "同步 QQ 群名"}
          </button>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            onClick={() => {
              setPurgeType(typeFilter);
              setPurgeOpen(true);
            }}
            disabled={loading || entities.length === 0}
          >
            <Trash2 size={13} /> 批量清理
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void onRefresh()}
            disabled={loading}
          >
            <RefreshCw size={13} /> 刷新列表
          </button>
        </div>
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
          placeholder="搜索群名 / 备注 / 昵称 / 角色 / OpenID..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="table-wrap">
        <table className="responsive-table">
          <thead>
            <tr>
              <th>类型</th>
              <th>名称与各群身份</th>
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
                    </td>
                    <td data-label="名称与各群身份">
                      {isEditing ? (
                        <div
                          className="row"
                          style={{ gap: 6, flexWrap: "nowrap" }}
                        >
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
                              <div className="hint">原名：{entity.name}</div>
                            )}
                          {entity.entity_type === "group_member" && (
                            <div style={{ marginTop: 5 }}>
                              <MemberRoleBadges
                                entity={entity}
                                groupNameMap={groupNameMap}
                                maxGroups={5}
                              />
                            </div>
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
                        {entity.entity_type === "group" && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={isBusy || syncingAll}
                            onClick={() => void syncGroups(entity.openid)}
                            title="从 QQ API 拉取群名称"
                          >
                            <CloudDownload size={12} /> 拉取群名
                          </button>
                        )}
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

      <PurgeModal
        open={purgeOpen}
        title="批量清理 QQ 通讯录"
        description="按最近活跃时间批量清理 D1 中持久化的群、群成员及私聊用户记录（清理后不会自动回填复活）。"
        timeFieldLabel="最近活跃时间"
        busy={purging}
        onClose={() => setPurgeOpen(false)}
        onConfirm={handlePurge}
      >
        <div className="field">
          <label>清理对象类型</label>
          <select
            className="select"
            value={purgeType}
            disabled={purging}
            onChange={(e) => setPurgeType(e.target.value as QQEntityType | "")}
          >
            <option value="">全部类型（QQ 群 + 群成员 + 私聊用户）</option>
            <option value="group">仅 QQ 群</option>
            <option value="group_member">仅群成员</option>
            <option value="c2c_user">仅私聊用户</option>
          </select>
        </div>

        <label className="check-row">
          <input
            type="checkbox"
            checked={keepAliased}
            disabled={purging}
            onChange={(e) => setKeepAliased(e.target.checked)}
          />
          <div>
            <div style={{ fontWeight: 600 }}>保留已手动设置备注名的记录</div>
            <div className="hint" style={{ marginTop: 2 }}>
              保护已配置备注的核心群和管理员，仅清理未备注的历史记录（全部清空测试数据时可取消勾选）。
            </div>
          </div>
        </label>
      </PurgeModal>
    </div>
  );
}
