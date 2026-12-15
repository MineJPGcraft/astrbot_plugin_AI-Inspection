-- Migration v2: Persist seen QQ groups, group members, and C2C users for dropdown selection

CREATE TABLE IF NOT EXISTS qq_entities (
  entity_type TEXT NOT NULL,
  openid TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  alias TEXT NOT NULL DEFAULT '',
  last_group_openid TEXT NOT NULL DEFAULT '',
  last_role TEXT NOT NULL DEFAULT '',
  last_preview TEXT NOT NULL DEFAULT '',
  message_count INTEGER NOT NULL DEFAULT 1,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (entity_type, openid)
);
CREATE INDEX IF NOT EXISTS idx_qq_entities_type_seen
  ON qq_entities (entity_type, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS qq_group_memberships (
  group_openid TEXT NOT NULL,
  member_openid TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  member_name TEXT NOT NULL DEFAULT '',
  last_preview TEXT NOT NULL DEFAULT '',
  message_count INTEGER NOT NULL DEFAULT 1,
  first_seen_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (group_openid, member_openid)
);
CREATE INDEX IF NOT EXISTS idx_qq_group_memberships_member
  ON qq_group_memberships (member_openid, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_qq_group_memberships_group
  ON qq_group_memberships (group_openid, last_seen_at DESC);
