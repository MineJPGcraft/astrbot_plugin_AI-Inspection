import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  FileText,
  ListChecks,
  MessageSquare,
  Plus,
  User,
  Users,
  X,
} from "lucide-react";
import {
  getEntityDisplayName,
  type QQEntityRow,
  type QQEntityType,
  shortOpenid,
} from "../api";

export const ENTITY_TYPE_LABELS: Record<QQEntityType, string> = {
  group: "QQ 群",
  group_member: "群成员",
  c2c_user: "私聊用户",
};

export const ROLE_LABELS: Record<string, string> = {
  owner: "群主",
  admin: "群管",
  member: "成员",
};

export function findEntityByOpenid(
  entities: QQEntityRow[],
  openid: string,
  preferredTypes?: QQEntityType[]
): QQEntityRow | undefined {
  const clean = openid.trim();
  if (!clean) return undefined;
  if (preferredTypes && preferredTypes.length > 0) {
    for (const t of preferredTypes) {
      const hit = entities.find(
        (e) => e.entity_type === t && e.openid === clean
      );
      if (hit) return hit;
    }
  }
  return entities.find((e) => e.openid === clean);
}

export function formatEntityDisplay(
  entity: QQEntityRow,
  groupNameMap?: Map<string, string>
): { title: string; subtitle: string } {
  const display = getEntityDisplayName(entity);
  const defaultTitle =
    entity.entity_type === "group"
      ? "未命名 QQ 群"
      : entity.entity_type === "c2c_user"
        ? "未命名私聊用户"
        : "未命名群成员";

  const title = display || defaultTitle;
  const subParts: string[] = [entity.openid];
  if (entity.alias && entity.name && entity.alias !== entity.name) {
    subParts.unshift(`原名: ${entity.name}`);
  }
  if (entity.entity_type === "group_member" && entity.last_group_openid) {
    const gLabel =
      groupNameMap?.get(entity.last_group_openid) ||
      shortOpenid(entity.last_group_openid);
    subParts.push(`群: ${gLabel}`);
  }
  return { title, subtitle: subParts.join(" · ") };
}

function EntityIcon({ type }: { type: QQEntityType }) {
  if (type === "group") return <Users size={13} />;
  if (type === "c2c_user") return <MessageSquare size={13} />;
  return <User size={13} />;
}

function buildGroupNameMap(entities: QQEntityRow[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of entities) {
    if (e.entity_type === "group") {
      const name = getEntityDisplayName(e);
      if (name) map.set(e.openid, name);
    }
  }
  return map;
}

function filterAndSortEntities(
  entities: QQEntityRow[],
  allowedTypes: QQEntityType[],
  query: string,
  preferGroupOpenid?: string
): QQEntityRow[] {
  const typeSet = new Set(allowedTypes);
  const q = query.trim().toLowerCase();
  const groupNameMap = buildGroupNameMap(entities);

  // When multiple user types are allowed (e.g. bot_admins), deduplicate identical openids
  // keeping the first matching allowedTypes priority.
  const filtered = entities.filter((e) => {
    if (!typeSet.has(e.entity_type)) return false;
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

  return [...filtered].sort((a, b) => {
    if (preferGroupOpenid) {
      const aMatch = a.last_group_openid === preferGroupOpenid ? 1 : 0;
      const bMatch = b.last_group_openid === preferGroupOpenid ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    return b.last_seen_at - a.last_seen_at;
  });
}

export interface OpenIdSingleSelectProps {
  value: string;
  onChange: (value: string) => void;
  onSelectEntity?: (entity: QQEntityRow) => void;
  entities: QQEntityRow[];
  allowedTypes: QQEntityType[];
  preferGroupOpenid?: string;
  placeholder?: string;
  emptyHint?: string;
}

export function OpenIdSingleSelect({
  value,
  onChange,
  onSelectEntity,
  entities,
  allowedTypes,
  preferGroupOpenid,
  placeholder = "输入或下拉选择 OpenID",
  emptyHint = "暂无历史记录，收到 QQ 消息后将自动收录，也可直接粘贴 OpenID",
}: OpenIdSingleSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (ev: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(ev.target as Node)
      ) {
        setOpen(false);
        setSearch("");
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const groupNameMap = useMemo(() => buildGroupNameMap(entities), [entities]);
  const options = useMemo(
    () =>
      filterAndSortEntities(
        entities,
        allowedTypes,
        open ? search : "",
        preferGroupOpenid
      ),
    [entities, allowedTypes, open, search, preferGroupOpenid]
  );

  const matched = useMemo(
    () => findEntityByOpenid(entities, value, allowedTypes),
    [entities, value, allowedTypes]
  );
  const matchedName = getEntityDisplayName(matched);
  const showTypeBadge = allowedTypes.length > 1;

  return (
    <div className="openid-picker" ref={containerRef}>
      <div className="openid-input-wrap">
        <input
          className="input mono openid-input"
          value={value}
          placeholder={placeholder}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            setSearch(e.target.value);
            setOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              setSearch("");
            }
          }}
        />
        <div className="openid-input-actions">
          {value && (
            <button
              type="button"
              className="openid-icon-btn"
              title="清空"
              onClick={() => {
                onChange("");
                setSearch("");
              }}
            >
              <X size={13} />
            </button>
          )}
          <button
            type="button"
            className={`openid-icon-btn ${open ? "open" : ""}`}
            title="展开历史列表"
            onClick={() => {
              setOpen((prev) => !prev);
              setSearch("");
            }}
          >
            <ChevronDown size={14} />
          </button>
        </div>
      </div>

      {matched && matchedName && (
        <div className="openid-matched-hint">
          <EntityIcon type={matched.entity_type} />
          <span>{matchedName}</span>
          {matched.last_role && matched.last_role !== "member" && (
            <span className="badge badge-warn">
              {ROLE_LABELS[matched.last_role] ?? matched.last_role}
            </span>
          )}
        </div>
      )}

      {open && (
        <div className="openid-dropdown" role="listbox">
          <div className="openid-dropdown-search">
            <input
              className="input openid-search-input"
              placeholder="按备注名 / 昵称 / OpenID / 最近消息筛选..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setOpen(false);
                  setSearch("");
                }
              }}
            />
          </div>
          <div className="openid-dropdown-list">
            {options.length === 0 ? (
              <div className="openid-dropdown-empty">{emptyHint}</div>
            ) : (
              options.map((entity) => {
                const selected = value.trim() === entity.openid;
                const { title, subtitle } = formatEntityDisplay(
                  entity,
                  groupNameMap
                );
                const isSameGroup =
                  Boolean(preferGroupOpenid) &&
                  entity.last_group_openid === preferGroupOpenid;
                return (
                  <button
                    key={`${entity.entity_type}:${entity.openid}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`openid-option ${selected ? "selected" : ""}`}
                    onClick={() => {
                      onChange(entity.openid);
                      onSelectEntity?.(entity);
                      setOpen(false);
                      setSearch("");
                    }}
                  >
                    <div className="openid-option-main">
                      <div className="openid-option-title">
                        <EntityIcon type={entity.entity_type} />
                        <span className="openid-option-name">{title}</span>
                        {showTypeBadge && (
                          <span className="badge badge-info">
                            {ENTITY_TYPE_LABELS[entity.entity_type]}
                          </span>
                        )}
                        {entity.last_role && entity.last_role !== "member" && (
                          <span className="badge badge-warn">
                            {ROLE_LABELS[entity.last_role] ?? entity.last_role}
                          </span>
                        )}
                        {isSameGroup && (
                          <span className="badge badge-ok">当前群</span>
                        )}
                      </div>
                      <div className="openid-option-sub mono">{subtitle}</div>
                      {entity.last_preview && (
                        <div className="openid-option-preview">
                          最近：{entity.last_preview}
                        </div>
                      )}
                    </div>
                    {selected && (
                      <span className="openid-option-check">
                        <Check size={14} />
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export interface OpenIdMultiSelectProps {
  values: string[];
  onChange: (next: string[]) => void;
  entities: QQEntityRow[];
  allowedTypes: QQEntityType[];
  placeholder?: string;
  emptyHint?: string;
}

export function OpenIdMultiSelect({
  values,
  onChange,
  entities,
  allowedTypes,
  placeholder = "下拉选择历史记录，或输入新 OpenID 按回车添加",
  emptyHint = "暂无历史记录，收到 QQ 消息后将自动收录，也可直接输入 OpenID 添加",
}: OpenIdMultiSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [rawMode, setRawMode] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (ev: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(ev.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const groupNameMap = useMemo(() => buildGroupNameMap(entities), [entities]);
  const selectedSet = useMemo(() => new Set(values), [values]);
  const options = useMemo(
    () => filterAndSortEntities(entities, allowedTypes, search),
    [entities, allowedTypes, search]
  );

  const toggleValue = (openid: string) => {
    const clean = openid.trim();
    if (!clean) return;
    if (selectedSet.has(clean)) {
      onChange(values.filter((v) => v !== clean));
    } else {
      onChange([...values, clean]);
    }
  };

  const addManual = () => {
    const tokens = search
      .split(/[\s,，]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (tokens.length === 0) return;
    const next = [...values];
    for (const t of tokens) {
      if (!next.includes(t)) next.push(t);
    }
    onChange(next);
    setSearch("");
  };

  const trimmedSearch = search.trim();
  const canQuickAddManual =
    trimmedSearch.length > 0 &&
    !selectedSet.has(trimmedSearch) &&
    !options.some((o) => o.openid === trimmedSearch);
  const showTypeBadge = allowedTypes.length > 1;

  if (rawMode) {
    return (
      <div className="openid-multi">
        <div className="openid-multi-toolbar">
          <span className="hint" style={{ margin: 0 }}>
            每行一个 OpenID（共 {values.length} 项）
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setRawMode(false)}
          >
            <ListChecks size={13} /> 切回下拉选择
          </button>
        </div>
        <textarea
          className="textarea"
          value={(values ?? []).join("\n")}
          onChange={(e) =>
            onChange(
              e.target.value
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean)
            )
          }
          placeholder="每行粘贴一个 OpenID"
        />
      </div>
    );
  }

  return (
    <div className="openid-multi" ref={containerRef}>
      <div className="openid-multi-toolbar">
        <span className="hint" style={{ margin: 0 }}>
          已选 {values.length} 项
        </span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setOpen(false);
            setRawMode(true);
          }}
        >
          <FileText size={13} /> 批量文本
        </button>
      </div>

      {values.length > 0 && (
        <div className="openid-chips">
          {values.map((id) => {
            const entity = findEntityByOpenid(entities, id, allowedTypes);
            const label = getEntityDisplayName(entity);
            return (
              <span key={id} className="openid-chip" title={id}>
                {entity && <EntityIcon type={entity.entity_type} />}
                {label ? (
                  <>
                    <span className="openid-chip-name">{label}</span>
                    <span className="openid-chip-id mono">
                      {shortOpenid(id)}
                    </span>
                  </>
                ) : (
                  <span className="openid-chip-id mono">{id}</span>
                )}
                <button
                  type="button"
                  className="openid-chip-remove"
                  aria-label={`移除 ${id}`}
                  onClick={() => onChange(values.filter((v) => v !== id))}
                >
                  <X size={12} />
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="openid-picker">
        <div className="openid-input-wrap">
          <input
            className="input openid-input"
            value={search}
            placeholder={placeholder}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setSearch(e.target.value);
              setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && trimmedSearch) {
                e.preventDefault();
                addManual();
              } else if (e.key === "Escape") {
                setOpen(false);
              }
            }}
          />
          <div className="openid-input-actions">
            {trimmedSearch && (
              <button
                type="button"
                className="openid-icon-btn"
                title="添加输入的 OpenID"
                onClick={addManual}
              >
                <Plus size={14} />
              </button>
            )}
            <button
              type="button"
              className={`openid-icon-btn ${open ? "open" : ""}`}
              title="展开历史列表"
              onClick={() => setOpen((prev) => !prev)}
            >
              <ChevronDown size={14} />
            </button>
          </div>
        </div>

        {open && (
          <div className="openid-dropdown" role="listbox">
            <div className="openid-dropdown-list">
              {canQuickAddManual && (
                <button
                  type="button"
                  className="openid-option openid-option-manual"
                  onClick={addManual}
                >
                  <div className="openid-option-main">
                    <div className="openid-option-title">
                      <Plus size={13} />
                      <span>手动添加 OpenID：</span>
                      <span className="mono">{trimmedSearch}</span>
                    </div>
                  </div>
                </button>
              )}

              {options.length === 0 && !canQuickAddManual ? (
                <div className="openid-dropdown-empty">{emptyHint}</div>
              ) : (
                options.map((entity) => {
                  const selected = selectedSet.has(entity.openid);
                  const { title, subtitle } = formatEntityDisplay(
                    entity,
                    groupNameMap
                  );
                  return (
                    <button
                      key={`${entity.entity_type}:${entity.openid}`}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`openid-option ${selected ? "selected" : ""}`}
                      onClick={() => toggleValue(entity.openid)}
                    >
                      <div className="openid-option-main">
                        <div className="openid-option-title">
                          <EntityIcon type={entity.entity_type} />
                          <span className="openid-option-name">{title}</span>
                          {showTypeBadge && (
                            <span className="badge badge-info">
                              {ENTITY_TYPE_LABELS[entity.entity_type]}
                            </span>
                          )}
                          {entity.last_role && entity.last_role !== "member" && (
                            <span className="badge badge-warn">
                              {ROLE_LABELS[entity.last_role] ?? entity.last_role}
                            </span>
                          )}
                        </div>
                        <div className="openid-option-sub mono">{subtitle}</div>
                        {entity.last_preview && (
                          <div className="openid-option-preview">
                            最近：{entity.last_preview}
                          </div>
                        )}
                      </div>
                      <span
                        className={`openid-option-check ${selected ? "checked" : ""}`}
                      >
                        {selected && <Check size={14} />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
