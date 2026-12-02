# paytrol-mobile-fuel-splitter (PT) — Implementation status

As-built ≠ intent. This file records what actually shipped, and every place
the code departed from `design.md`.

| Milestone | State | PR |
|---|---|---|
| PT0 — the spec | ✅ Done | #2 |
| PT1 — SplitEco OIDC sign-in & encrypted token store | ✅ Done | #3 |
| PT2 — Paytrol D1 schema, SplitEco client, trips API & Vision AI | ✅ Done | #4 |
| PT3 — Mobile-native PWA shell, live camera & trip review | ✅ Done | #5 |
| PT4 — Groups & people, trip history, SplitEco balances & UPI settlement | ✅ Done | #6 |

## Departures from the design

### D1 photo storage (`paytrol_photos`) instead of KV
`design.md` proposed storing 7-day dashboard photos in Cloudflare KV. Because `projects-worker` already binds `PLATFORM_DB` (D1) on `stage` and `prod` without extra KV wiring, PT2 stores dashboard photos in `paytrol_photos` with an `expires_at` timestamp (7-day TTL) cleaned on trip delete and via `/v1/paytrol/retention/cleanup`.

### SplitEco `/splits/scan` instead of Gemini API (PR #7, `PT-6`)
Per owner direction (matching Cookpool SX-7), `/v1/paytrol/extract` delegates dashboard scanning to SplitEco's `POST /v1/organizations/{org}/splits/scan` (`hint: "odometer"`) using the user's SplitEco token. Paytrol holds zero AI keys (`GEMINI_API_KEY` removed).
