-- 220_paytrol_notifications: in-app notifications, notification preferences
-- and Web Push subscriptions for Paytrol (cloned from SplitEco 280 + 310).
--
-- Context: paytrol (hosted in projects-worker)
-- Epic: paytrol-mobile-fuel-splitter (TSK-10)
--
-- A notification belongs to one recipient Paytrol user (identity user id).
-- Trip participants and group members are SplitEco subs; only those linked to
-- a Paytrol account (identity_spliteco_links) get one. Kept 90 days (pruned in
-- code). Preferences are per user; a missing row means everything is on.
-- Push subscriptions are one row per browser/device. Idempotent.

CREATE TABLE IF NOT EXISTS paytrol_notifications (
  id                  TEXT PRIMARY KEY,
  recipient_user_id   TEXT NOT NULL,
  type                TEXT NOT NULL,
  title               TEXT NOT NULL,
  body                TEXT NOT NULL,
  url                 TEXT,
  group_id            TEXT,
  group_name          TEXT,
  trip_id             TEXT,
  settlement_id       TEXT,
  actor_user_id       TEXT,
  actor_name          TEXT,
  amount_cents        INTEGER,
  currency            TEXT,
  created_at          TEXT NOT NULL,
  read_at             TEXT
);

CREATE INDEX IF NOT EXISTS idx_paytrol_notifications_recipient
  ON paytrol_notifications (recipient_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_paytrol_notifications_created
  ON paytrol_notifications (created_at);

CREATE TABLE IF NOT EXISTS paytrol_notification_preferences (
  user_id             TEXT PRIMARY KEY,
  disabled_types      TEXT NOT NULL DEFAULT '[]',
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS paytrol_push_subscriptions (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  endpoint    TEXT NOT NULL,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  user_agent  TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_paytrol_push_endpoint ON paytrol_push_subscriptions (endpoint);
CREATE INDEX IF NOT EXISTS idx_paytrol_push_user ON paytrol_push_subscriptions (user_id);
