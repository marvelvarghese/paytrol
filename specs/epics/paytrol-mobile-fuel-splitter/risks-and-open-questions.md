# paytrol-mobile-fuel-splitter — risks and open questions

Each entry is a letter, a title, and a state: **RISK** (open, with a
mitigation), **RESOLVED** (decided; say what and why), **ACCEPTED** (a cost we
carry knowingly), **SETTLED** (decided for now; revisit on a stated cadence).

## PT-A — SplitEco as the single source of truth for login, groups, people & splits (RESOLVED)

Upstream Paytrol maintains its own Google login, friends table, guest table,
and balance ledger. **Decision (owner):** Paytrol is a SplitEco partner app
(same architecture as Cookpool). Users sign in via SplitEco OIDC + PKCE;
groups and people come directly from SplitEco (`GET /groups`, `POST /groups`,
`POST /groups/{id}/members`); confirmed fuel splits are pushed as finalized
expenses to SplitEco (`POST /expenses`, `source: "paytrol"`, `sourceRef: tripId`);
and balances are read live from SplitEco (`GET /groups/{id}/balances`). This
eliminates duplicate ledgers and keeps all group expenses unified in SplitEco.

## PT-B — Same-account Cloudflare Workers fetch (Error 1042) to SplitEco (RESOLVED)

Cloudflare blocks `fetch()` between two `workers.dev` Workers in the same
account with Error 1042. **Decision:** Bind `SPLITECO_API` as a Cloudflare
Worker Service Binding targeting `opensplit-api-edge-stage` (stage) and
`opensplit-api-edge-prod` (prod) in `identity-worker` and `projects-worker`,
matching Cookpool's `splitecoFetcher` pattern.

## PT-C — SplitEco OAuth client credentials & Gemini API key provisioning (RISK, mitigated)

Live SplitEco OIDC sign-in requires registering a Paytrol OAuth client in
SplitEco and setting `SPLITECO_CLIENT_ID`, `SPLITECO_CLIENT_SECRET`,
`SPLITECO_TOKEN_KEY`, and `OAUTH_STATE_SECRET` in the Paytrol Orunbase
workspace; live Vision AI extraction requires `GEMINI_API_KEY`.
**Mitigation:** All handlers fail closed with explicit, user-friendly config
diagnostics when secrets are missing, and `/v1/paytrol/extract` returns a
structured `manualFallback: true` response so manual trip entry works even
before `GEMINI_API_KEY` is added.

## PT-D — Replacing MongoDB + Azure Blob Storage with Cloudflare D1 + KV (RESOLVED)

Store Paytrol-specific data (`paytrol_profiles`, `paytrol_trips`,
`spliteco_links`) in `cirrus-baseline`'s D1 database and store dashboard photos
in Cloudflare KV with `expirationTtl: 604800` (7 days), served through
`/v1/paytrol/photos/:id`.

## PT-E — Next.js on Cloudflare Workers client-only camera & HEIC APIs (RISK, mitigated)

`navigator.mediaDevices.getUserMedia`, `heic2any`, and service worker
registration are browser-only APIs. **Mitigation:** Keep them strictly inside
`'use client'` components with dynamic `import('heic2any')` inside event
handlers so OpenNext / `workerd` SSR never touches browser globals.
