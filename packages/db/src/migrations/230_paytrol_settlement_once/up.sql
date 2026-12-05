-- TSK-10: one Paytrol row per SplitEco payment per person, so two concurrent
-- settle-up retries with the same idempotency key cannot both be stored.
CREATE TABLE IF NOT EXISTS paytrol_settlements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  spliteco_group_id TEXT NOT NULL DEFAULT '',
  spliteco_settlement_id TEXT,
  from_user_id TEXT NOT NULL,
  to_user_id TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  amount_cents INTEGER NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'upi',
  note TEXT,
  settled_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS paytrol_settlements_once
  ON paytrol_settlements (user_id, spliteco_settlement_id)
  WHERE spliteco_settlement_id IS NOT NULL;
