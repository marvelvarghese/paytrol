# paytrol-mobile-fuel-splitter — implementation plan

Milestones land in order. Each is one or more tasks, each task one pull
request, each pull request landed through the provenance pen (`orun/<KEY>-<slug>`,
`Orun-Task:` trailer, manifest block). A milestone is marked ✅ here when its
"done when" list is true, and recorded in `IMPLEMENTATION-STATUS.md`.

## PT0 — the spec ✅

This doc set (`README.md`, `design.md`, `implementation-plan.md`,
`risks-and-open-questions.md`, `IMPLEMENTATION-STATUS.md`) and
`tasks/PT-1.TaskContract.yaml`, merged to `main` and attached to the epic.

**Done when**
- the five epic documents and `tasks/PT-1.TaskContract.yaml` are on `main`
- `task_get PT-1` reads `done` and the epic `paytrol-mobile-fuel-splitter` shows PT0–PT4

## PT1 — SplitEco OIDC sign-in & encrypted token store ✅

Implement SplitEco OIDC Relying Party authentication in `apps/identity-worker`
and `apps/api-edge` (matching Cookpool SX-3): D1 migration for `spliteco_links`,
PKCE S256 + state + nonce authorization start/callback, ES256/RS256 JWKS ID token
verification, AES-GCM encrypted access/refresh token storage, automatic token
refresh, internal `/v1/internal/spliteco/token` and `/v1/internal/spliteco/disconnect`
endpoints, and `SPLITECO_API` service binding (`opensplit-api-edge-{stage,prod}`).

**Done when**
- D1 migration for `spliteco_links` applies cleanly on `stage` and `prod`
- Unit & route tests pass for OIDC discovery, PKCE, JWKS verification, token encryption/refresh, and 401 disconnect
- `/v1/auth/oauth/spliteco/start` and `/v1/auth/oauth/spliteco/callback` are wired and live on `stage` and `prod`

## PT2 — Paytrol D1 schema, SplitEco client, trips API & Vision AI ✅

Add D1 migrations for `paytrol_profiles` and `paytrol_trips` in `packages/db`;
add shared fuel-cost math, equal/custom % splitters, trip label/date helpers,
and wire contracts in `packages/contracts` + `packages/shared`; implement the
SplitEco API client (groups, members, expenses, balances) and all
`/v1/paytrol/*` routes (`profile`, `groups`, `trips` with SplitEco expense sync,
`balances`, `extract` with Gemini Vision + KV 7-day photo TTL + rate limiting,
`photos/:id`, and `retention/cleanup`) in `apps/projects-worker` + `apps/api-edge`.

**Done when**
- D1 migrations apply cleanly on `stage` and `prod`
- Vitest unit & route tests pass for fuel math, equal/custom splits, SplitEco group/expense/balance sync, "Changed in SplitEco" detection, Gemini Vision parsing, and KV photo storage
- All `/v1/paytrol/*` routes deploy and respond on `stage` and `prod`

## PT3 — Mobile-native PWA shell, live camera & trip review ✅

Transform `apps/web-console-next` into Paytrol's mobile-native PWA: add
`public/manifest.json`, `public/sw.js`, PWA icons & iPhone splash assets,
`InstallPrompt`, fixed 5-slot `BottomNav` with floating center Scan/Capture
shutter button, `/` ("Continue with SplitEco") and `/setup` (vehicle fuel type,
currency, default price), and `/home` with `HomeScanner` (live rear camera,
gallery upload with HEIC conversion, manual entry) and `TripSheet` (photo
preview toggle, editable readings, low-confidence banner, live fuel/cost math,
SplitEco group selector, SplitEco rider toggles + inline Add Rider, equal &
custom % splits, trip name & date).

**Done when**
- `apps/web-console-next` builds cleanly for Cloudflare Workers (`opennextjs-cloudflare`) and passes typecheck/lint/tests
- PWA manifest, service worker, and mobile-first `/` → `/setup` → `/home` flow deploy and render cleanly on `stage` and `prod`
- Confirming a trip in `TripSheet` saves to D1 and pushes the finalized fuel expense to SplitEco

## PT4 — Groups & people, trip history, SplitEco balances & UPI settlement ✅

Implement the remaining mobile tabs in `apps/web-console-next`: `/history`
(trip cards with SplitEco group badge, photo proof, formula breakdown, rider
shares, sync status badge, creator Edit/Delete synced to SplitEco), `/friends`
(SplitEco groups & members list, Create/Rename group, Add/Remove members via
SplitEco), `/balances` (live SplitEco balances across groups, simplified
transfers, 1-tap `upi://pay` deep link + Open in SplitEco), and `/profile`
(fuel defaults, default SplitEco group, account status, sign out). Run live
smoke checks on `stage` and `prod` and close the epic.

**Done when**
- All five tabs (`/home`, `/history`, `/friends`, `/balances`, `/profile`) are wired to `/v1/paytrol/*` and SplitEco
- Trip edit/delete, group member management, and balance views work end-to-end
- Live smoke checks pass on `stage` and `prod` and README status is marked `✅ Shipped`

## Sequencing note

PT1 establishes SplitEco identity and server-side token custody. PT2 builds the
Paytrol D1 schema, SplitEco groups/expenses/balances client, and Vision AI
extraction on top of PT1. PT3 delivers the mobile-native PWA shell and primary
camera-to-SplitEco split loop. PT4 completes all remaining tabs and verifies
everything live.
