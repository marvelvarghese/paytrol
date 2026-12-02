-- 210_paytrol_core: Paytrol vehicle profiles, trips synced to SplitEco,
-- 7-day dashboard photo storage, and per-user daily scan rate limits.
--
-- Context: paytrol (hosted in projects-worker)
-- Epic: paytrol-mobile-fuel-splitter (PT2)

CREATE TABLE IF NOT EXISTS paytrol_profiles (
  user_id            TEXT NOT NULL PRIMARY KEY,
  spliteco_sub       TEXT,
  email              TEXT NOT NULL,
  display_name       TEXT NOT NULL,
  photo_url          TEXT,
  default_fuel_type  TEXT NOT NULL DEFAULT 'petrol',
  currency           TEXT NOT NULL DEFAULT 'INR',
  last_fuel_price    REAL NOT NULL DEFAULT 0,
  default_group_id   TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS paytrol_trips (
  id                   TEXT NOT NULL PRIMARY KEY,
  creator_uid          TEXT NOT NULL,
  creator_sub          TEXT NOT NULL,
  creator_name         TEXT NOT NULL,
  spliteco_group_id    TEXT NOT NULL,
  spliteco_group_name  TEXT NOT NULL,
  spliteco_expense_id  TEXT,
  spliteco_updated_at  TEXT,
  changed_in_spliteco  INTEGER NOT NULL DEFAULT 0,
  name                 TEXT,
  trip_date            TEXT,
  photo_id             TEXT,
  distance_km          REAL NOT NULL,
  avg_mileage_kmpl     REAL NOT NULL,
  fuel_price_per_l     REAL NOT NULL,
  fuel_used_liters     REAL NOT NULL,
  total_cost           REAL NOT NULL,
  split_mode           TEXT NOT NULL DEFAULT 'equal',
  participants_json    TEXT NOT NULL,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_paytrol_trips_creator
  ON paytrol_trips (creator_uid, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_paytrol_trips_group
  ON paytrol_trips (spliteco_group_id, created_at DESC);

CREATE TABLE IF NOT EXISTS paytrol_photos (
  id          TEXT NOT NULL PRIMARY KEY,
  user_id     TEXT NOT NULL,
  mime_type   TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_paytrol_photos_expires
  ON paytrol_photos (expires_at);

CREATE TABLE IF NOT EXISTS paytrol_scan_usage (
  user_id       TEXT NOT NULL PRIMARY KEY,
  window_start  TEXT NOT NULL,
  found_count   INTEGER NOT NULL DEFAULT 0,
  attempt_count INTEGER NOT NULL DEFAULT 0
);
