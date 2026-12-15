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
  type QQGroupMembership,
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

export function getMemberMemberships(entity: QQEntityRow): QQGroupMembership[] {
  if (entity.entity_type !== "group_member") return [];
  if (Array.isArray(entity.memberships) && entity.memberships.length > 0) {
    return entity.memberships;
  }
  if (entity.last_group_openid) {
    return [
      {
        group_openid: entity.last_group_openid,
        member_openid: entity.openid,
        role: entity.last_role || "member",
        member_name: entity.name,
        last_preview: entity.last_preview,
        message_count: entity.message_count,
        first_seen_at: entity.first_seen_at,
        last_seen_at: entity.last_seen_at,
      },
    ];
  }
  return [];
}

export function getMembershipInGroup(
  entity: QQEntityRow | undefined,
  groupOpenid: string | undefined
): QQGroupMembership | undefined {
  const gid = String(groupOpenid ?? "").trim();
  if (!entity || !gid) return undefined;
  return getMemberMemberships(entity).find((m) => m.group_openid === gid);
}

export function buildGroupNameMap(entities: QQEntityRow[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of entities) {
    if (e.entity_type === "group") {
      const name = getEntityDisplayName(e);
      if (name) map.set(e.openid, name);
    }
  }
  return map;
}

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

export function getRoleBadgeClass(role: string): string {
  if (role === "owner") return "badge-danger";
  if (role === "admin") return "badge-warn";
  return "badge-info";
}

export function MemberRoleBadges({
  entity,
  groupNameMap,
  contextGroupOpenid,
  maxGroups = 3,
}: {
  entity: QQEntityRow;
  groupNameMap: Map<string, string>;
  contextGroupOpenid?: string;
  maxGroups?: number;
}) {
  if (entity.entity_type !== "group_member") return null;
  const memberships = getMemberMemberships(entity);
  if (memberships.length === 0) return null;

  const ctxGid = String(contextGroupOpenid ?? "").trim();
  if (ctxGid) {
    const inGroup = memberships.find((m) => m.group_openid === ctxGid);
    if (inGroup) {
      const roleLabel = ROLE_LABELS[inGroup.role] ?? inGroup.role;
      return (
        <span
          className={`badge ${
            inGroup.role === "owner"
              ? "badge-danger"
              : inGroup.role === "admin"
                ? "badge-warn"
                : "badge-ok"
          }`}
          title={`在所选群中的角色：${roleLabel}`}
        >
          当前群 · {roleLabel}
        </span>
      );
    }
    return (
      <span className="badge badge-info" title="该成员在所选群暂无发言记录">
        其他群成员
      </span>
    );
  }

  // Global context (no specific group selected): ALWAYS pair role with group name
  // because the same user may be an admin in Group A and a normal member in Group B.
  const visible = memberships.slice(0, maxGroups);
  const rest = memberships.length - visible.length;
  const fullSummary = memberships
    .map((m) => {
      const gLabel =
        groupNameMap.get(m.group_openid) || shortOpenid(m.group_openid);
      const rLabel = ROLE_LABELS[m.role] ?? m.role;
      return `${gLabel}: ${rLabel}`;
    })
    .join(" / ");

  return (
    <span className="openid-role-list" title={fullSummary}>
      {visible.map((m) => {
        const gLabel =
          groupNameMap.get(m.group_openid) || shortOpenid(m.group_openid);
        const rLabel = ROLE_LABELS[m.role] ?? m.role;
        return (
          <span
            key={m.group_openid}
            className={`badge ${getRoleBadgeClass(m.role)}`}
          >
            {gLabel}: {rLabel}
          </span>
        );
      })}
      {rest > 0 && <span className="badge badge-info">+{rest}群</span>}
    </span>
  );
}

export function formatEntityDisplay(
  entity: QQEntityRow,
  contextGroupOpenid?: string
): { title: string; subtitle: string; preview: string } {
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

  let preview = entity.last_preview;
  if (entity.entity_type === "group_member" && contextGroupOpenid) {
    const ms = getMembershipInGroup(entity, contextGroupOpenid);
    if (ms?.last_preview) {
      preview = ms.last_preview;
    }
  }

  return { title, subtitle: subParts.join(" · "), preview };
}

function EntityIcon({ type }: { type: QQEntityType }) {
  if (type === "group") return <Users size={13} />;
  if (type === "c2c_user") return <MessageSquare size={13} />;
  return <User size={13} />;
}

function filterAndSortEntities(params: {
  entities: QQEntityRow[];
  allowedTypes: QQEntityType[];
  query: string;
  filterGroupOpenid?: string;
  preferGroupOpenid?: string;
}): QQEntityRow[] {
  const {
    entities,
    allowedTypes,
    query,
    filterGroupOpenid,
    preferGroupOpenid,
  } = params;
  const typeSet = new Set(allowedTypes);
  const q = query.trim().toLowerCase();
  const groupNameMap = buildGroupNameMap(entities);
  const activeGroup = String(filterGroupOpenid ?? "").trim();
  const priorityGroup = activeGroup || String(preferGroupOpenid ?? "").trim();

  const filtered = entities.filter((e) => {
    if (!typeSet.has(e.entity_type)) return false;

    if (activeGroup && e.entity_type === "group_member") {
      const memberships = getMemberMemberships(e);
      if (!memberships.some((m) => m.group_openid === activeGroup)) {
        return false;
      }
    } else if (activeGroup && e.entity_type !== "group_member") {
      // When filtering by a specific group, hide non-member entities (e.g. c2c_user)
      return false;
    }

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
      const memberships = getMemberMemberships(e);
      return memberships.some((m) => {
        const gName = (groupNameMap.get(m.group_openid) ?? "").toLowerCase();
        const roleLabel = (ROLE_LABELS[m.role] ?? m.role).toLowerCase();
        return (
          m.group_openid.toLowerCase().includes(q) ||
          gName.includes(q) ||
          m.role.toLowerCase().includes(q) ||
          roleLabel.includes(q) ||
          m.last_preview.toLowerCase().includes(q)
        );
      });
    }

    return false;
  });

  return [...filtered].sort((a, b) => {
    if (priorityGroup) {
      const aMs = getMembershipInGroup(a, priorityGroup);
      const bMs = getMembershipInGroup(b, priorityGroup);
      const aMatch = aMs ? 1 : 0;
      const bMatch = bMs ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
      if (aMs && bMs && aMs.last_seen_at !== bMs.last_seen_at) {
        return bMs.last_seen_at - aMs.last_seen_at;
      }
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
  const [groupFilter, setGroupFilter] = useState<string>("");
  const [onlyPreferGroup, setOnlyPreferGroup] = useState(true);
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
  const knownGroups = useMemo(
    () => entities.filter((e) => e.entity_type === "group"),
    [entities]
  );

  const supportsGroupFilter =
    allowedTypes.includes("group_member") && knownGroups.length > 0;
  const trimmedPreferGroup = String(preferGroupOpenid ?? "").trim();

  // Check if preferred group has any recorded members; if not, don't hide everyone
  const preferGroupMemberCount = useMemo(() => {
    if (!trimmedPreferGroup) return 0;
    return entities.filter(
      (e) =>
        e.entity_type === "group_member" &&
        Boolean(getMembershipInGroup(e, trimmedPreferGroup))
    ).length;
  }, [entities, trimmedPreferGroup]);

  const effectiveFilterGroup = trimmedPreferGroup
    ? onlyPreferGroup && preferGroupMemberCount > 0
      ? trimmedPreferGroup
      : ""
    : groupFilter;

  const effectiveContextGroup = trimmedPreferGroup || groupFilter;

  const options = useMemo(
    () =>
      filterAndSortEntities({
        entities,
        allowedTypes,
        query: open ? search : "",
        filterGroupOpenid: effectiveFilterGroup,
        preferGroupOpenid: trimmedPreferGroup,
      }),
    [
      entities,
      allowedTypes,
      open,
      search,
      effectiveFilterGroup,
      trimmedPreferGroup,
    ]
  );

  const matched = useMemo(
    () => findEntityByOpenid(entities, value, allowedTypes),
    [entities, value, allowedTypes]
  );
  const matchedName = getEntityDisplayName(matched);
  const showTypeBadge = allowedTypes.length > 1;
  const preferGroupLabel = trimmedPreferGroup
    ? groupNameMap.get(trimmedPreferGroup) || shortOpenid(trimmedPreferGroup)
    : "";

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

      {matched && (matchedName || matched.entity_type === "group_member") && (
        <div className="openid-matched-hint">
          <EntityIcon type={matched.entity_type} />
          <span>{matchedName || "未命名"}</span>
          <MemberRoleBadges
            entity={matched}
            groupNameMap={groupNameMap}
            contextGroupOpenid={trimmedPreferGroup}
            maxGroups={2}
          />
        </div>
      )}

      {open && (
        <div className="openid-dropdown" role="listbox">
          <div className="openid-dropdown-search">
            <input
              className="input openid-search-input"
              placeholder="按群名 / 备注 / 昵称 / 角色 / OpenID 搜索..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setOpen(false);
                  setSearch("");
                }
              }}
            />

            {supportsGroupFilter && trimmedPreferGroup && (
              <div className="openid-group-bar">
                <button
                  type="button"
                  className={`openid-filter-pill ${
                    onlyPreferGroup && preferGroupMemberCount > 0 ? "active" : ""
                  }`}
                  disabled={preferGroupMemberCount === 0}
                  onClick={() => setOnlyPreferGroup(true)}
                >
                  仅当前群 {preferGroupLabel} ({preferGroupMemberCount})
                </button>
                <button
                  type="button"
                  className={`openid-filter-pill ${
                    !onlyPreferGroup || preferGroupMemberCount === 0
                      ? "active"
                      : ""
                  }`}
                  onClick={() => setOnlyPreferGroup(false)}
                >
                  全部成员
                </button>
              </div>
            )}

            {supportsGroupFilter && !trimmedPreferGroup && (
              <div className="openid-group-bar">
                <select
                  className="select openid-group-select"
                  value={groupFilter}
                  onChange={(e) => setGroupFilter(e.target.value)}
                  aria-label="按群筛选成员"
                >
                  <option value="">按群筛选：全部历史记录</option>
                  {knownGroups.map((g) => {
                    const label =
                      getEntityDisplayName(g) || shortOpenid(g.openid);
                    return (
                      <option key={g.openid} value={g.openid}>
                        仅看群「{label}」成员
                      </option>
                    );
                  })}
                </select>
              </div>
            )}
          </div>

          <div className="openid-dropdown-list">
            {options.length === 0 ? (
              <div className="openid-dropdown-empty">{emptyHint}</div>
            ) : (
              options.map((entity) => {
                const selected = value.trim() === entity.openid;
                const { title, subtitle, preview } = formatEntityDisplay(
                  entity,
                  effectiveContextGroup
                );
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
                      </div>
                      {entity.entity_type === "group_member" && (
                        <div className="openid-option-roles">
                          <MemberRoleBadges
                            entity={entity}
                            groupNameMap={groupNameMap}
                            contextGroupOpenid={effectiveContextGroup}
                          />
                        </div>
                      )}
                      <div className="openid-option-sub mono">{subtitle}</div>
                      {preview && (
                        <div className="openid-option-preview">
                          最近：{preview}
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
  const [groupFilter, setGroupFilter] = useState("");
  const [rawMode, setRawMode] = useState(false);
  const [rawDraft, setRawDraft] = useState(() => (values ?? []).join("\n"));
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!rawMode) {
      setRawDraft((values ?? []).join("\n"));
    }
  }, [values, rawMode]);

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
  const knownGroups = useMemo(
    () => entities.filter((e) => e.entity_type === "group"),
    [entities]
  );
  const supportsGroupFilter =
    allowedTypes.includes("group_member") && knownGroups.length > 0;

  const selectedSet = useMemo(() => new Set(values), [values]);
  const options = useMemo(
    () =>
      filterAndSortEntities({
        entities,
        allowedTypes,
        query: search,
        filterGroupOpenid: groupFilter,
      }),
    [entities, allowedTypes, search, groupFilter]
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
          value={rawDraft}
          onChange={(e) => {
            const raw = e.target.value;
            setRawDraft(raw);
            onChange(
              raw
                .split(/\r?\n/)
                .map((s) => s.trim())
                .filter(Boolean)
            );
          }}
          onBlur={() => {
            const parsed = rawDraft
              .split(/\r?\n/)
              .map((s) => s.trim())
              .filter(Boolean);
            setRawDraft(parsed.join("\n"));
            onChange(parsed);
          }}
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
            const memberships = entity ? getMemberMemberships(entity) : [];
            const chipTitle =
              memberships.length > 0
                ? `${id}\n${memberships
                    .map(
                      (m) =>
                        `${groupNameMap.get(m.group_openid) || shortOpenid(m.group_openid)}: ${ROLE_LABELS[m.role] ?? m.role}`
                    )
                    .join(" / ")}`
                : id;
            return (
              <span key={id} className="openid-chip" title={chipTitle}>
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
            {supportsGroupFilter && (
              <div className="openid-dropdown-search">
                <select
                  className="select openid-group-select"
                  value={groupFilter}
                  onChange={(e) => setGroupFilter(e.target.value)}
                  aria-label="按群筛选成员"
                >
                  <option value="">按群筛选：全部历史记录</option>
                  {knownGroups.map((g) => {
                    const label =
                      getEntityDisplayName(g) || shortOpenid(g.openid);
                    return (
                      <option key={g.openid} value={g.openid}>
                        仅看群「{label}」成员
                      </option>
                    );
                  })}
                </select>
              </div>
            )}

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
                  const { title, subtitle, preview } = formatEntityDisplay(
                    entity,
                    groupFilter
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
                        </div>
                        {entity.entity_type === "group_member" && (
                          <div className="openid-option-roles">
                            <MemberRoleBadges
                              entity={entity}
                              groupNameMap={groupNameMap}
                              contextGroupOpenid={groupFilter}
                            />
                          </div>
                        )}
                        <div className="openid-option-sub mono">{subtitle}</div>
                        {preview && (
                          <div className="openid-option-preview">
                            最近：{preview}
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
