# Epic: paytrol-mobile-fuel-splitter (PT)

**Paytrol today runs as a standalone Azure App Service + MongoDB + Azure Blob Storage Next.js app with its own isolated Google login, friends list, and ledger. This epic ports Paytrol with full mobile-native PWA feature parity onto `cirrus-baseline` (Cloudflare Workers, D1, KV, Next.js on OpenNext) as a SplitEco partner app — matching Cookpool's architecture: people sign in with SplitEco (OIDC + PKCE), groups and riders come directly from SplitEco, dashboard camera scans + Gemini Vision fuel math stay in Paytrol, and every confirmed fuel split is posted as a finalized expense into SplitEco where balances and settling up live.**

Drivers and carpoolers open Paytrol on their phones right after a trip, sign in once with SplitEco, snap the car's instrument cluster from the live camera viewfinder (or pick a gallery photo / enter readings manually), verify distance, average mileage, and fuel price in one bottom sheet, pick a SplitEco group and the riders who joined (equal or custom % split), and save — immediately pushing the finalized fuel split to SplitEco while keeping photo proof (7-day KV retention), fuel math, and trip history in Paytrol.

## Status

| Field | Value |
|-------|-------|
| Status | ✅ Shipped |
| Cluster | **PT** (PT0–PT4) |
| Owner(s) | `apps/identity-worker` (SplitEco OIDC + encrypted token store) · `apps/projects-worker` + `apps/api-edge` (Paytrol trips, Vision AI, SplitEco client) · `packages/db` + `packages/contracts` (D1 schema & wire) · `apps/web-console-next` (mobile-native PWA) |
| Builds on | `cirrus-baseline baseline-v29` — extends `identity-worker`, `projects-worker`, `api-edge`, `packages/db`, and `apps/web-console-next`, and connects to SplitEco (`opensplit-api-edge-{stage,prod}`) via `SPLITECO_API` service binding |
| Changes | Adds SplitEco OIDC login & encrypted token storage, SplitEco group/member/expense/balance client, Paytrol D1 trip/profile tables, Gemini Vision dashboard extraction + 7-day KV photo storage, and Paytrol's mobile-native 5-tab PWA |
| Decisions locked | (1) **SplitEco is the single sign-in and source of truth for groups, people, expenses, and balances** (matching `cookpool-on-spliteco`: OIDC + PKCE in `identity-worker`, server-side encrypted tokens, `SPLITECO_API` Cloudflare service binding to `opensplit-api-edge-{stage,prod}`). (2) **Paytrol owns the vehicle/fuel domain**: vehicle fuel defaults (`paytrol_profiles`), dashboard Vision AI extraction (`POST /v1/paytrol/extract`), 7-day KV photo proof, fuel-cost formula, and trip records (`paytrol_trips`) linked to `spliteco_group_id` + `spliteco_expense_id`. (3) **Finalized fuel splits sync to SplitEco**: creating, editing, or deleting a trip in Paytrol creates/updates/deletes the corresponding SplitEco expense (respecting `changed_in_spliteco` if edited there). (4) **Mobile-native PWA** in `apps/web-console-next` (`max-w-md` portrait frame, fixed 5-slot `BottomNav` with floating center camera shutter, `manifest.json`, `sw.js`, iOS splash screens, `InstallPrompt`, 1-tap `upi://pay` deep links + Open in SplitEco). |
| Gate | PT1 lands SplitEco OIDC + client + Paytrol D1 schema/API. PT3 is the first user-visible mobile PWA surface. |
| Shipped as | PR #2 (PT0), PR #3 (PT1), PR #4 (PT2), PR #5 (PT3), PR #6 (PT4) |

## Read order

1. `design.md` — the SplitEco + Paytrol architecture, D1 schema, API routes, mobile PWA surfaces, Vision AI & KV photo retention, and out of scope
2. `implementation-plan.md` — milestones PT0–PT4 and observable "done when" criteria
3. `risks-and-open-questions.md` — risks, mitigations, and settled architectural decisions
4. `IMPLEMENTATION-STATUS.md` — what actually shipped (kept distinct from intent)

## Milestones at a glance

| Milestone | What it lands | Done when |
|---|---|---|
| PT0 — the spec | this doc set + `PT-1.TaskContract.yaml` | merged to `main` and attached to the epic |
| PT1 — SplitEco OIDC sign-in & encrypted token store | SplitEco OIDC + PKCE flow, JWKS verification, encrypted token storage & refresh, internal token/disconnect endpoints in `identity-worker` + `api-edge` + `SPLITECO_API` binding | "Continue with SplitEco" OAuth start/callback, token refresh, and 401-disconnect tests green and deployed to `stage` & `prod` |
| PT2 — Paytrol D1 schema, SplitEco client, trips API & Vision AI | D1 migrations (`paytrol_profiles`, `paytrol_trips`), SplitEco groups/members/expenses/balances client, `/v1/paytrol/*` routes (profile, groups, trips with SplitEco expense sync, balances), Gemini Vision `/v1/paytrol/extract`, 7-day KV photo storage & retention cleanup | migrations applied on `stage` & `prod`; money/split/ledger/Vision/SplitEco-sync unit & route tests green |
| PT3 — Mobile-native PWA shell, live camera & trip review | PWA manifest/SW/icons/splash, `InstallPrompt`, `BottomNav` floating shutter, SplitEco sign-in `/` & `/setup` onboarding, `/home` with `HomeScanner` (live camera + gallery + HEIC + manual) and `TripSheet` (group selector, SplitEco riders, equal & custom % split, live fuel math) | installable mobile PWA builds for Cloudflare Workers and deploys cleanly to `stage` & `prod`; scan-to-split flow creates a trip & pushes to SplitEco |
| PT4 — Groups & people, trip history, SplitEco balances & UPI settlement | `/history` (trip cards with photo proof, formula breakdown, creator edit/delete synced to SplitEco + "Changed in SplitEco" badge), `/friends` (SplitEco groups list, create/import group, view & add/remove members via SplitEco), `/balances` (live SplitEco group balances, 1-tap `upi://pay` deep link + Open in SplitEco), `/profile` (fuel defaults, SplitEco account status, sign out) | full mobile-native Paytrol + SplitEco parity verified live on `stage` & `prod` |
