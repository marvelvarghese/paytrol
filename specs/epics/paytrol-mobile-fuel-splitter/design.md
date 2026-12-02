# paytrol-mobile-fuel-splitter — design

## 1. The model

Paytrol is a SplitEco partner app (same hub-and-spoke architecture as Cookpool):

```
 SplitEco (hub: opensplit-api-edge)       Paytrol (mobile PWA + Workers)
 ──────────────────────────────────       ──────────────────────────────
 OIDC sign-in (PKCE + JWKS) ────────────▶ session (SplitEco sub + encrypted app token, server-side)
 groups & members ◀──list/create/add────  group picker & rider toggles on TripSheet + Groups tab
                                          live camera / gallery ──▶ Gemini Vision (/v1/paytrol/extract)
                                          7-day dashboard photo ──▶ Cloudflare KV (TTL 604800s)
                                          fuel math & split     ──▶ paytrol_trips (D1)
 finalized fuel expense ◀──create/patch── trip saved/edited/deleted (source: paytrol, sourceRef: tripId)
 balances & settle up ──────read────────▶ Balances tab (group nets + 1-tap UPI link + Open in SplitEco)
```

## 2. The resource (D1 + KV)

Paytrol reuses `cirrus-baseline`'s `users` and sessions in `identity-worker`, adds `spliteco_links` (encrypted SplitEco access/refresh tokens keyed by `user_id` + `spliteco_sub`, matching Cookpool), and adds two Paytrol-specific D1 tables. Groups, people/members, expenses, and balances are **not duplicated** in D1 — they are read from and written to SplitEco through the user's server-side token.

```
spliteco_links (in identity-worker / packages/db)
  user_id             text        PK, references users(id)
  spliteco_sub        text        unique not null (SplitEco user id)
  access_token_enc    text        not null (AES-GCM encrypted with SPLITECO_TOKEN_KEY)
  refresh_token_enc   text        nullable (AES-GCM encrypted)
  expires_at          text        ISO-8601
  scope               text        not null
  updated_at          text        ISO-8601

paytrol_profiles
  user_id             text        PK, references users(id)
  spliteco_sub        text        not null
  email               text        not null
  display_name        text        not null
  photo_url           text        nullable
  default_fuel_type   text        'petrol' | 'diesel' | 'cng' (default 'petrol')
  currency            text        default 'INR'
  last_fuel_price     real        default 0
  default_group_id    text        nullable (last-used SplitEco group id)
  created_at          text        ISO-8601
  updated_at          text        ISO-8601

paytrol_trips
  id                  text        PK, trp_…
  creator_uid         text        not null (Paytrol user_id)
  creator_sub         text        not null (SplitEco sub)
  creator_name        text        not null
  spliteco_group_id   text        not null (SplitEco group id)
  spliteco_group_name text        not null (snapshot for fast list rendering)
  spliteco_expense_id text        nullable (SplitEco expense id once synced)
  spliteco_updated_at text        nullable (detects edits made inside SplitEco)
  changed_in_spliteco integer     default 0 (1 if edited directly in SplitEco)
  name                text        nullable (e.g. "Goa weekend")
  trip_date           text        nullable ("YYYY-MM-DD" when backdated)
  photo_key           text        nullable (KV key `paytrol:photo:<id>`, 7-day TTL)
  distance_km         real        not null (> 0)
  avg_mileage_kmpl    real        not null (> 0)
  fuel_price_per_l    real        not null (> 0)
  fuel_used_liters    real        not null (distance_km / avg_mileage_kmpl)
  total_cost          real        not null (fuel_used_liters * fuel_price_per_l)
  split_mode          text        'equal' | 'custom'
  participants_json   text        not null (JSON array of { sub, displayName, email, shareAmount, customPercentage })
  created_at          text        ISO-8601
  updated_at          text        ISO-8601
```

## 3. The API

### Authentication (`apps/identity-worker` + `apps/api-edge`)
```
GET    /v1/auth/oauth/spliteco/start       # PKCE S256 + state + nonce redirect to SplitEco authorize_endpoint
GET    /v1/auth/oauth/spliteco/callback    # exchanges code, verifies id_token against SplitEco JWKS, upserts user + encrypted tokens, sets session cookie
POST   /v1/internal/spliteco/token         # service-to-service: returns valid (auto-refreshed) SplitEco access token for userId
POST   /v1/internal/spliteco/disconnect    # service-to-service: revokes Paytrol sessions when SplitEco answers 401
```

### Paytrol domain & SplitEco proxy (`apps/projects-worker` + `apps/api-edge`)
All routes require a valid Paytrol session and return the baseline `{ data, meta }` envelope. A `401` from SplitEco disconnects the session and returns `401 { error: { code: "spliteco_disconnected" } }`.

```
GET    /v1/paytrol/profile                 # returns/auto-creates paytrol_profiles + SplitEco home org slug
POST   /v1/paytrol/profile                 # updates defaultFuelType, currency, lastFuelPrice, defaultGroupId

GET    /v1/paytrol/groups                  # lists user's active SplitEco groups (with members)
POST   /v1/paytrol/groups                  # { name } -> creates a SplitEco group
PATCH  /v1/paytrol/groups/:id              # { name } -> renames a SplitEco group
POST   /v1/paytrol/groups/:id/members      # { displayName, email?, userId? } -> adds friend/placeholder member in SplitEco
DELETE /v1/paytrol/groups/:id/members/:sub # removes member from SplitEco group

GET    /v1/paytrol/trips                   # lists user's trips (newest first), clears expired (>7d) photo_key
POST   /v1/paytrol/trips                   # validates readings & SplitEco group riders, computes fuel/cost/shares, saves trip, posts finalized expense to SplitEco (idempotencyKey = tripId)
PATCH  /v1/paytrol/trips/:id               # creator-only edit; recomputes shares and PATCHes SplitEco expense (unless changed_in_spliteco)
DELETE /v1/paytrol/trips/:id               # creator-only delete; DELETEs SplitEco expense, removes KV photo & D1 trip

GET    /v1/paytrol/balances                # aggregates live SplitEco balances across user's groups + returns SplitEco deep-link URLs
POST   /v1/paytrol/extract                 # multipart `photo` (<=10MB): KV rate-limited, Gemini Vision extraction + 7d KV photo storage
GET    /v1/paytrol/photos/:id              # serves stored dashboard photo bytes (Cache-Control: private, max-age=3600)
POST   /v1/paytrol/retention/cleanup       # bearer CRON_SECRET sweep clearing photo_key on trips older than 7 days
```

## 4. The console (Mobile-native PWA)

`apps/web-console-next` delivers a portrait-first (`max-w-md mx-auto`), touch-native Progressive Web App matching Paytrol's visual design (`#f4f6f1` canvas, `#166534` emerald primary, safe-area padding, `manifest.json`, `sw.js`, iOS splash screens, `InstallPrompt`):

- **`/` (Continue with SplitEco)**: Single-button SplitEco OIDC login screen with Paytrol branding and feature highlights. Redirects signed-in users to `/setup` (if `lastFuelPrice === 0`) or `/home`.
- **`/setup` (Vehicle & Fuel Onboarding)**: Set default fuel type (`Petrol`, `Diesel`, `CNG`), currency (`INR ₹`), and last-paid fuel price per liter.
- **Persistent 5-slot `BottomNav`**: `Trips` · `Groups` · **floating center `Scan` / `Capture` shutter button** · `Balances` · `Profile`.
- **`/home` (Live Scanner & Quick Overview)**: Live rear-camera viewfinder (`HomeScanner`), gallery photo picker (with HEIC conversion), manual entry button, and `TripSheet` bottom-sheet:
  - Expandable dashboard photo preview + yellow low-confidence warning banner.
  - Editable Distance (km), Avg Mileage (km/L), Fuel Price (₹/L) with real-time `Fuel Used` & `Total Cost` math.
  - **SplitEco Group selector** (defaults to `defaultGroupId`) + rider checkboxes populated live from that SplitEco group's members + `Include me` toggle + inline "Add rider to group" (`POST /v1/paytrol/groups/:id/members`).
  - **Equal Split** or **Custom Percentage %** split modes, optional trip name & trip date.
  - Saving creates the trip and pushes the finalized fuel split directly to SplitEco.
- **`/history` (Trips)**: Chronological trip feed with SplitEco group badge, dashboard photo proof, formula breakdown (`Distance ÷ Mileage = Liters × Price`), individual shares, SplitEco sync status ("Synced to SplitEco" / "Changed in SplitEco"), and creator Edit/Delete.
- **`/friends` (Groups & People — powered by SplitEco)**: Lists all SplitEco groups and their members, Create Group, Rename Group, Add Member (by name + optional email — SplitEco automatically resolves existing users or creates placeholder members), and Remove Member.
- **`/balances` (Balances — powered by SplitEco)**: Live net balances per SplitEco group and per person ("Owed to you" / "You owe"), simplified transfers, 1-tap **Pay via UPI** deep link (`upi://pay?pa=...&am=...&cu=INR&tn=Paytrol+fuel+split`), and **Open in SplitEco** button to settle up in SplitEco.
- **`/profile` (Profile & Vehicle Defaults)**: SplitEco identity summary, default fuel type, currency, fuel price, default SplitEco group, PWA install status, and Sign Out.

## 5. Events, secrets, and integrations

- **Cloudflare bindings**: D1 (`DB`), KV (`KV` for 7-day photos + 24h scan rate-limit counters), and Worker Service Binding `SPLITECO_API` (`opensplit-api-edge-stage` / `opensplit-api-edge-prod`) so server-to-server calls avoid Cloudflare 1042 same-account `workers.dev` fetch restrictions.
- **Secrets (in Orunbase, never in repo)**:
  - `SPLITECO_CLIENT_ID`, `SPLITECO_CLIENT_SECRET`, `SPLITECO_TOKEN_KEY`, `OAUTH_STATE_SECRET` (SplitEco OIDC client credentials & token encryption key)
  - `GEMINI_API_KEY` (optional; enables live Gemini Vision extraction, with graceful manual-entry fallback when unset)
  - `CRON_SECRET` (optional; protects `/v1/paytrol/retention/cleanup`)

## 6. Out of scope

- Maintaining a separate Paytrol-only ledger or settle-up database — SplitEco is the single source of truth for balances and settlements (matching Cookpool).
- Native iOS/Android app-store binaries — Paytrol ships as an installable mobile-native PWA.
