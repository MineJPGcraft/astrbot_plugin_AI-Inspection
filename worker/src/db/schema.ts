/**
 * Embedded idempotent D1 schema statements (mirrors migrations/0001_init.sql).
 * Executed lazily once per Worker isolate so a freshly bound D1 database works
 * even if remote migrations were not run manually beforehand.
 */
export const SCHEMA_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS qq_tokens (
    app_id TEXT PRIMARY KEY,
    access_token TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS processed_events (
    event_id TEXT PRIMARY KEY,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_processed_events_created_at
    ON processed_events (created_at)`,
  `CREATE TABLE IF NOT EXISTS group_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_openid TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_group_messages_group_time
    ON group_messages (group_openid, created_at DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS rate_limit_buckets (
    group_openid TEXT NOT NULL,
    minute_bucket INTEGER NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (group_openid, minute_bucket)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rate_limit_bucket
    ON rate_limit_buckets (minute_bucket)`,
  `CREATE TABLE IF NOT EXISTS violation_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_openid TEXT NOT NULL,
    member_openid TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    member_role TEXT NOT NULL DEFAULT 'member',
    message_id TEXT NOT NULL DEFAULT '',
    message_preview TEXT NOT NULL DEFAULT '',
    image_count INTEGER NOT NULL DEFAULT 0,
    category_key TEXT NOT NULL,
    category_name TEXT NOT NULL,
    confidence REAL NOT NULL DEFAULT 0.0,
    reason TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'llm',
    final_action TEXT NOT NULL DEFAULT 'warn_only',
    mute_minutes INTEGER NOT NULL DEFAULT 0,
    recalled INTEGER NOT NULL DEFAULT 0,
    recall_error TEXT NOT NULL DEFAULT '',
    muted INTEGER NOT NULL DEFAULT 0,
    mute_error TEXT NOT NULL DEFAULT '',
    escalated INTEGER NOT NULL DEFAULT 0,
    violation_count INTEGER NOT NULL DEFAULT 1,
    is_privileged INTEGER NOT NULL DEFAULT 0,
    punishment_skipped_reason TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_violation_logs_created_at
    ON violation_logs (created_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_violation_logs_escalation
    ON violation_logs (group_openid, member_openid, is_privileged, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_violation_logs_group
    ON violation_logs (group_openid, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS pending_recalls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    group_openid TEXT NOT NULL,
    message_id TEXT NOT NULL,
    recall_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    last_error TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pending_recalls_due
    ON pending_recalls (status, recall_at)`,
  `CREATE TABLE IF NOT EXISTS runtime_stats (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS qq_entities (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_qq_entities_type_seen
    ON qq_entities (entity_type, last_seen_at DESC)`,
  `CREATE TABLE IF NOT EXISTS qq_group_memberships (
    group_openid TEXT NOT NULL,
    member_openid TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    member_name TEXT NOT NULL DEFAULT '',
    last_preview TEXT NOT NULL DEFAULT '',
    message_count INTEGER NOT NULL DEFAULT 1,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    PRIMARY KEY (group_openid, member_openid)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_qq_group_memberships_member
    ON qq_group_memberships (member_openid, last_seen_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_qq_group_memberships_group
    ON qq_group_memberships (group_openid, last_seen_at DESC)`,
];
