-- 200_identity_spliteco_links: Paytrol signs in with SplitEco (OIDC + PKCE).
--
-- Context: identity
-- Epic: paytrol-mobile-fuel-splitter (PT1)
--
-- One row per Paytrol user, unique on the SplitEco sub. Token columns hold
-- AES-256-GCM ciphertext envelopes only, never plaintext.

CREATE TABLE IF NOT EXISTS identity_spliteco_links (
  user_id              TEXT NOT NULL PRIMARY KEY REFERENCES identity_users(id),
  spliteco_sub         TEXT NOT NULL UNIQUE CHECK (length(spliteco_sub) BETWEEN 1 AND 255),
  access_token_enc     TEXT NOT NULL,
  refresh_token_enc    TEXT,
  access_expires_at    TEXT NOT NULL,
  scope                TEXT NOT NULL DEFAULT '',
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
