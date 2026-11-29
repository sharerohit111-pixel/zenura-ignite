# S-TRADE Workstream 5 — Live Market Data & Provider APIs

**Branch:** feature/s-trade-live-market-data-provider-apis-2026-11-29  
**Disposition:** Draft engineering work only. No provider credentials, subscription purchase, live feed activation, deployment, hosted writes or merge.

## Official provider terms and access evidence (reviewed 2026-11-29)

| Provider | Official technical/API access evidence | Published pricing evidence | Public S-TRADE paper-trading/display decision |
|---|---|---|---|
| Upstox | REST quotes/candles, V3 WebSocket, LTPC/Full depth and instrument master. Standard limits include 50 REST req/sec; V3 has 2 connections/user, LTPC up to 5,000 keys, Full up to 2,000 individual / 1,500 combined. | Standard API plan is stated as no-cost; Plus is paid for expanded feed capacity and expired-instrument data. | **PROHIBITED.** Current API Usage Policy explicitly says showing API market data to other users is not allowed, including free/paid platforms; educational and paper-trading platforms cannot show it. It says no redistribution arrangement is offered. |
| FYERS | Quotes, depth, Data Socket and historical candles. Standard Data Socket: 100 symbols; Prime: 5,000. Standard historical plan: 5 years daily / 1 year intraday; Prime expands history. | FYERS currently advertises API, quotes and historical/market data access at zero API subscription fee for its clients; Prime is paid for higher limits/history. | **PROHIBITED for this use.** API Terms §11 expressly say exchange data shall not be used to develop charting/technical tools, paper trading, gaming or virtual trading. §12 requires prior written consent for public display, redistribution and cached copies. Public-platform clauses in §§2/8 do not override the express §11 prohibition. No written exception for S-TRADE exists. |
| Angel One SmartAPI | LTP/OHLC/FULL quote modes, market depth, historical candles and WebSocket streaming are technically documented. | SmartAPI FAQ says SmartAPI, including historical data, is free. This establishes API pricing only, not data redistribution rights. | **PROHIBITED for public redistribution on current evidence.** SmartAPI moderator guidance says broker feed may be supplied to its client but the client cannot further redistribute it, including public dashboards. No written S-TRADE exception exists. |
| Dhan / Zerodha | Not evaluated. | Not evaluated. | Explicitly excluded by owner request. |

### Official source evidence
- Upstox API Usage Policy: https://upstox.com/developer/api-documentation/api-usage-policy/
- Upstox rate limits: https://upstox.com/developer/api-documentation/rate-limiting/
- Upstox V3 WebSocket: https://upstox.com/developer/api-documentation/v3/get-market-data-feed/
- Upstox historical candle coverage: https://upstox.com/developer/api-documentation/v3/get-historical-candle-data/
- FYERS API Terms §§2, 8, 11, 12: https://fyers.in/terms-and-conditions-api
- FYERS API pricing/support: https://support.fyers.in/portal/en/kb/articles/does-fyers-charge-any-subscription-fees-for-trading-api
- FYERS plan limits: https://support.fyers.in/portal/en/kb/articles/what-are-the-fyers-api-rate-limits-for-standard-and-prime-plans
- FYERS WebSocket limits/reconnect: https://fyers.in/api-docs/v3/api/websockets/
- FYERS historical candle coverage: https://fyers.in/api-docs/v3/api/market-data/historical-data
- Angel One SmartAPI FAQ: https://smartapi.angelone.in/faq
- Angel One SmartAPI moderator redistribution statement: https://smartapi.angelbroking.com/smartapi/forum/groups/global-moderators
- Angel One SmartAPI market-data API: https://smartapi.angelone.in/docs/MarketData
- SEBI real-time price-data sharing circular (24 May 2024): https://www.sebi.gov.in/sebi_data/attachdocs/may-2024/1716559553659.pdf

## Implementation and contract audit
- Existing Upstox and Angel One adapters remain in `lib/provider-market-data-adapters.js`; the FYERS adapter remains isolated in `lib/fyers-market-data-adapter.js`. No adapter is connected to a real provider by import.
- Provider-neutral contract and router enforce normalized response shape, requested provider/instrument/exchange identity, source attribution, timestamp freshness, bounded candle/depth/instrument-master sizes and user-scoped entitlements.
- **Instrument identity:** provider-native resolvers now fail closed unless the resolved key includes the exact canonical instrument ID and exchange, provider ID, provider-native key/symbol, and SHA-256/date provenance from a validated instrument master. Upstox instrument keys, Angel One symbol tokens and FYERS symbols are bound to those provenance-bearing mappings. This is a structural guard; it does not replace validating the source master against the exchange/provider before ingestion.
- **Rate limits:** Upstox official rate limits and FYERS plan-based quotas are documented above. Router construction now requires an injected shared distributed quota service; there is no in-memory or missing-limiter fallback. Provider-specific 429 / Retry-After behavior still needs adapter integration coverage. Angel One's public docs/FAQ evidence reviewed here does not establish a single universal current quota; do not hard-code an unverified rate number.
- **Quote freshness:** 15-second default freshness exists in the router/adapter paths. It is a safety policy, not a provider guarantee; future timestamps and stale responses must fail closed.
- **WebSocket:** provider-neutral heartbeat watchdog and bounded reconnect supervisor exist. Heartbeats are separate from trade ticks; retry count is finite and resets only after a verified heartbeat. Provider-specific heartbeat frames, auth expiry, protobuf decoding and actual disconnect/reconnect behavior remain unverified without provider-authorized test accounts.
- **Historical candles:** adapter normalizes OHLCV and enforces chronological order, but no single cross-provider history promise exists. Upstox, FYERS and Angel One plan/interval/date-range differences must be requested per provider and validated against the returned range; partial candles must not be treated as completed.
- **Entitlements:** currently published provider terms require a fail-closed public paper-trading denial for Upstox, FYERS and Angel One. Caller-supplied entitlement references or global flags cannot override these provider prohibitions. A future licensed exchange-authorized vendor must have explicit contractual simulator/display/redistribution rights, scope, retention, attribution and separate regulatory clearance.
- **Demo/Live isolation:** Demo must remain deterministic synthetic-fixture-only. No provider fallback, live socket, cached provider feed, delayed feed or historical provider feed may populate Demo. Live routes must remain separately gated and must fail closed while global documentary approvals are absent.
- Dhan and Zerodha remain excluded.

## Production composition and quota RPC audit (2026-11-29)

- **Database side exists:** migration `20261124100000_market_data_distributed_provider_quotas.sql` defines `consume_market_data_provider_quota(text,text,uuid,integer)`, with account-wide and per-user locked buckets, disabled-by-default policy rows, and EXECUTE restricted to `service_role`. No provider quota policy rows are seeded, so requests fail closed until a reviewed plan is configured.
- **Retention side exists:** migration `20261124110000_market_data_provider_quota_retention.sql` defines bounded cleanup with a minimum 24-hour cutoff and service-role-only execution.
- **SQL verification exists:** `supabase/tests/market_data_provider_quotas.sql`, `market_data_provider_quota_race.sh` and `market_data_provider_quota_retention.sql` cover per-user/account limits, missing policy denial, concurrent request serialization and safe retention. Latest-head SQL smoke run 46199481664 passed these migration/gateway checks.
- **Server adapter exists but is not wired:** `lib/distributed-provider-rate-limit.js` calls the RPC via an injected `serviceDb`, validates the result shape and fails closed on RPC errors. Its unit tests exercise allowed, denied and unavailable outcomes.
- **Runtime composition is absent:** neither `server.js` nor `supabase-server.js` imports `MarketDataProviderRouter` or `createDistributedProviderRateLimiter`. The Supabase server creates a privileged `serviceDb`, but does not pass it into the quota adapter. Existing market-data endpoints still use their legacy direct Upstox path behind the documentary rights gate; the provider-neutral router is not a production request path.
- **No safe provider can be activated today:** current Upstox/FYERS/Angel One public terms prohibit the intended public paper-trading display use. No licensed vendor with written display/simulator/redistribution rights is configured. Do not instantiate or connect a real provider merely to close the composition gap.
- **Additional integration concern:** quota adapter errors expose `retryAfterMs`, while existing gateway `sendError` helpers currently serialize `retryAfterSeconds`; any future router HTTP endpoint must explicitly convert this to a standards-compliant `Retry-After` header without leaking internal quota data.
- **Disposition:** SQL RPC + database race tests are verified; application-level router composition and service-role RPC wiring remain **NOT IMPLEMENTED / NOT VERIFIED**. Keep Live disabled and do not mark this blocker closed.

## Verification status
- Focused Workstream 5 run 46198485624: **PASS**; provider adapters, rights policy, routing and stream lifecycle tests passed after the initial compliance hardening.
- Paired SQL smoke / complete market-gateway regression run 46198485609: **PASS**. Latest-head SQL smoke run 46199481664: **PASS**; disposable PostgreSQL migration smoke, complete market-gateway regression, RLS, distributed quota concurrency, order/ledger regression, container build and schema/RPC checks passed.
- Mandatory shared-quota + canonical-mapping iterations initially exposed missing test-only limiter injection, incomplete native mapping fixtures and stale assertion text. These were corrected; no production provider was called.
- Strict-provenance run 46199071460: 145/152 passed before the source-date regex and invalid-mapping assertion corrections. Those defects were corrected.
- **Latest Workstream 5 run 46199481669: PASS**; focused suite previously recorded 155 tests passed, 0 failed in run 46199410599, including the legacy gateway rights-bypass regression tests. Documentation-only follow-up runs 46199476644 and 46199481669 also passed.
- Legacy Firebase gateway route bypass was found and fixed: `server.js` now checks documentary rights before instrument-master cache refresh/read, token decryption, new paper orders and stream startup. `test/legacy-market-data-rights-compliance.test.js` is explicitly included in the focused Workstream 5 workflow and protects both Firebase and Supabase entrypoint gates.
- Router construction requires an injected shared distributed quota service. Tests use deterministic fake quota adapters only; no real provider or live feed is called.
- Provider-native resolvers require exact canonical instrument ID + exchange, provider ID/key/symbol and source date/SHA-256 provenance. This validates the mapping envelope; it does not independently authenticate that the source file was published by the provider/exchange.
- The adapter/router library is not yet composed into the production gateway's server entrypoints; no production feed activation is part of this PR. Existing server routes are separately protected by documentary rights gates.
- Latest-head verification: Workstream 5 focused CI run 46199481669 and Supabase SQL smoke/full gateway regression run 46199481664 both completed successfully. The earlier SQL run 46199133518 was cancelled and is superseded by the successful latest-head run.
- Remaining release blockers: authenticate provider/exchange instrument-master source at ingestion; verify actual router composition and server-side distributed quota RPC wiring; provider-specific 429/Retry-After and provider SDK heartbeat/auth-expiry behavior; real authorized provider failover; browser end-to-end Demo-vs-Live isolation; written licensed NSE/BSE data display/simulator/redistribution rights and separate qualified Indian counsel clearance.

## Release controls
- `MARKET_DATA_RIGHTS_APPROVED` and `MARKET_DATA_REGULATORY_APPROVED` must remain false/unset.
- No paid data purchase, credentials, provider connection, production Live enablement, production deployment, merge or real broker order is authorized by this workstream.
- Keep this PR Draft. Do not merge.

- **Latest-head verification (2026-11-29, commit `1ff800e9d2af154008cefb9f98880cda8d760998`):** Workstream 5 focused workflow run `46199998371` completed successfully (provider adapters, rights policy, routing and stream lifecycle regression job); Supabase SQL smoke run `46199998374` completed successfully (68 job steps, including ordered disposable-PostgreSQL migrations, provider quota boundaries/race/retention, least-privilege grants, full market-gateway regression, RLS and container/schema checks). These runs validate the current documented code state; they do **not** close the application-level router composition or live-provider licensing blockers.

## Instrument-master ingestion and adapter/router contract audit (2026-11-29)

A follow-up static audit of the three provider adapters and `market-data-provider-router.js` found two concrete integration blockers that the passing isolated adapter/SQL workflows do not establish as fixed:

1. **Instrument-master provenance is not authenticated at ingestion.** The Upstox/Angel One shared adapter and FYERS adapter accept `client.normalizeInstrument(row)` or its FYERS equivalent and build an instrument-master response from those mapped rows. The router checks a non-empty `sourceReference`, generated time, canonical instrument IDs/exchanges, and duplicate IDs, but it does not verify a provider/exchange-published source digest, source date, signature, or ingestion attestation for each master snapshot. The SHA-256/date fields enforced later by `requireNativeInstrument` / FYERS native resolver protect a resolver mapping envelope; they do not prove that the source master bytes were authentic or unmodified. **Required:** authenticate the original master artifact at ingestion against a trusted provider/exchange publication channel, compute the digest locally, persist immutable source URL/version/date/digest and ingestion identity, then bind each native mapping to that attested artifact. Until then, native mapping provenance remains structural only.
2. **Quote exchange contract — prior finding superseded by source inspection.** The latest Upstox, Angel One and FYERS adapter implementations already include `exchange: args.exchange` in their normalized quote results. The previous claim that all three omitted exchange was stale documentation, not a current code defect. Chat 117 follow-up adds regression assertions that each adapter's quote output is accepted by `normalizeMarketDataSnapshot` with the requested NSE exchange. This validates the adapter→normalizer contract only; it does not call the public router or override provider-rights denial. A fully composed public router path remains intentionally unavailable because all three providers are denied by the current policy.

The instrument-master authenticity finding remains open. The adapters currently accept injected normalizers and create a static sourceReference; resolver SHA-256/date fields are not proof that the original provider/exchange artifact was authentic. Do not wire or activate providers while rights approvals are absent.


## Chat 117 — refreshed official broker/API audit (2026-11-29)

This is a documentation-only refresh of the official-source evidence. It does not change provider activation, credentials, runtime routing, or data rights. The intended S-TRADE use remains a public multi-user paper-trading platform.

### Upstox — current official details
- **Access / pricing:** the Standard API tier is currently described as no-cost. Upstox Plus is paid and adds capacity/features such as additional WebSocket connections, Full D30 and expired-instrument data. This is API-plan pricing only; it does not grant redistribution rights.
- **OAuth:** authorization-code flow uses the registered exact redirect URI and a single-use authorization code. Standard access tokens expire at 03:30 IST the following day. Upstox also documents a separately generated Analytics Token for Market Data/streaming that does not require daily reauthorization; do not confuse it with the daily standard access token.
- **Streaming:** Market Data Feed V3 is WebSocket + Protobuf. Standard: up to 2 connections/user, LTPC 5,000 keys, Option Greeks 3,000 keys, Full 2,000 keys (combined limits may be lower). Heartbeat ping/pong keeps an idle connection alive.
- **REST / history:** published standard API limits are 50 req/sec, 500/min, 2,000/30 min. Historical candle limits are 50/sec, 500/min, 2,000/30 min. Minutes/hours history begins Jan 2022; day/week/month begins Jan 2000; per-request date-range caps vary by interval. Instrument files refresh around 06:00 daily; use the stable instrument_key rather than reusable exchange_token.
- **Rights decision unchanged:** Upstox's current API Usage Policy explicitly allows private-use paper trading only and forbids showing market data to other users, including educational/paper-trading platforms, free or paid. It says no redistribution arrangement is offered. **Not approved for public S-TRADE display, delayed/cached display, or public historical charts.**

Official references:
- https://upstox.com/developer/api-documentation/api-usage-policy/
- https://upstox.com/developer/api-documentation/authentication/
- https://upstox.com/developer/api-documentation/get-token/
- https://upstox.com/developer/api-documentation/rate-limiting/
- https://upstox.com/developer/api-documentation/v3/get-market-data-feed/
- https://upstox.com/developer/api-documentation/v3/get-historical-candle-data/
- https://upstox.com/developer/api-documentation/instruments/

### FYERS — current official details
- **Access / pricing:** FYERS says Trading API, Quotes and Market Data are free to FYERS clients; a FYERS account is required. FYERS Prime is paid and increases limits/history. Free API access is not permission to reuse or redistribute exchange data.
- **Current published limits (effective 16-Oct-2026):** Standard Data APIs 5 req/sec, 50/min, 5,000/day; Prime 10/sec, 500/min, 500,000/day. Standard quotes up to 50 symbols/request and Data Socket up to 100 symbols; Prime quotes up to 1,000/request and Data Socket up to 5,000 symbols. FYERS' current API documentation overview (updated 14-Oct-2026) advertises up to 29 years of EOD data and up to 7 years of intraday data, while the product/rate page shows plan-dependent history (Standard: 5 years daily / 1 year intraday; Prime: 25+ years daily / 5+ years intraday) and expanded expired F&O/Greeks. Because the official pages present different coverage summaries, do not promise a fixed history window for every instrument: query the actual endpoint/plan and validate returned dates. These are account-plan access limits, not platform redistribution rights.
- **OAuth:** API v3 third-party apps use OAuth 2.0 authorization-code flow, with a registered redirect URI, state validation and server-side code exchange. API v2 third-party login is disabled. Current FYERS v3 docs say access tokens expire daily at 06:30 IST. FYERS' 2026 mandatory-regulatory-change notice says daily 2FA login is required and refresh-token support is discontinued; therefore do not rely on the older 15-day refresh-token lifecycle or implement automatic refresh. The daily token must be re-authorized in the compliant user-in-the-loop flow.
- **WebSocket / freshness:** official FYERS support recommends no more than five WebSocket connections per user. The published API product page specifies Data Socket symbol capacity by plan. A provider tick timestamp/freshness SLA was not established by the official pages reviewed here; S-TRADE's 15-second threshold remains an application safety policy, not a FYERS guarantee.
- **Rights decision unchanged:** FYERS API Terms §11 prohibit using exchange data for charting/technical tools, paper trading, gaming and virtual trading. §12 requires prior written consent for copying, caching with redistribution intent, public display, distribution and derivative use. Public platform provisions in §§2/8 do not override the express §11 restriction. **Not approved for S-TRADE public paper-trading or chart display absent a written, use-specific exception and all required exchange/regulatory permissions.**

Official references:
- https://fyers.in/terms-and-conditions-api
- https://fyers.in/notice-board/changes-to-fyers-api-rate-limits-and-usage
- https://fyers.in/products/api
- https://fyers.in/api-docs/introduction/
- https://support.fyers.in/portal/en/kb/articles/does-fyers-charge-any-subscription-fees-for-trading-api
- https://support.fyers.in/portal/en/kb/articles/what-are-the-fyers-api-rate-limits-for-standard-and-prime-plans
- https://fyers.in/notice-board/apiv2-login-access-disabled-for-third-party-applications
- https://myapi.fyers.in/mandatory-regulatory-changes
- https://fyers.in/api-docs/v3/api/authentication/third-party-app/oauth-2-0-flow/
- https://fyers.in/api-docs/v3/api/websockets/
- https://fyers.in/api-docs/v3/api/market-data/historical-data

### Angel One SmartAPI — current official details
- **Access / pricing:** SmartAPI's official FAQ states SmartAPI is free, including historical data. This is API access pricing only, not a licence to redistribute price feeds. No official S-TRADE public display/redistribution permission was found.
- **Authentication:** official docs show login using client code, PIN and TOTP; response includes JWT, refresh token and feed token. Session remains active until midnight unless logged out; token generation/refresh is documented. This is a broker-account session, not a general service-account OAuth grant for sharing one feed across unrelated users.
- **WebSocket:** Smart Stream supports up to 3 concurrent connections per client code and 1,000 token/mode subscriptions per WebSocket session. The client must send a heartbeat every 30 seconds. Payload is binary and includes sequence number and exchange timestamp; these fields support monitoring but do not establish a latency/freshness SLA.
- **REST / history:** quote API supports LTP/OHLC/FULL, up to 50 symbols/request, with documented quote throttling 1 req/sec in the market-data guide. Current SmartAPI docs list quote endpoint quota 10/sec, 500/min, 5,000/hour; historical candle endpoint 3/sec, 180/min, 5,000/hour. Treat endpoint-specific/current docs as authoritative and enforce the stricter applicable published limit until reconciled with the provider. Historical candles support 1/3/5/10/15/30-minute, 1-hour and 1-day intervals; maximum lookback per request depends on interval. Instrument master is published as OpenAPIScripMaster.json with exchange/token/symbol metadata; tokens must be keyed with exchange and instrument identity, not symbol alone.
- **Rights decision unchanged:** Angel One's SmartAPI moderator response to a direct public-platform redistribution question states that an end-user cannot further redistribute Angel One's price feed. This is a forum moderator statement rather than a signed S-TRADE licence; it is sufficient to keep public redistribution blocked, not to claim a general contractual grant. **No public S-TRADE use approved.**

Official references:
- https://smartapi.angelone.in/faq
- https://smartapi.angelone.in/docs/ResponseStructure
- https://smartapi.angelone.in/docs/MarketData
- https://smartapi.angelone.in/docs/Instruments
- https://smartapi.angelone.in/smartapi/forum/topic/5712/can-i-build-a-platform-for-users-and-show-data-charts-fetched-from-my-account/2

### Consolidated decision
- **Free API access:** FYERS and Angel One explicitly state free access for their own eligible clients; Upstox Standard is currently no-cost. FYERS Prime and Upstox Plus are paid higher-tier plans. None of these pricing statements establishes S-TRADE's right to display or redistribute the data.
- **Public S-TRADE use:** all three remain DENY/BLOCKED on current official evidence. Do not enable a provider merely because the endpoint, account or WebSocket works.
- **Dhan and Zerodha:** excluded and not evaluated.
- **Engineering status:** existing PR #332 records the uncomposed production router/quota adapter and unauthenticated instrument-master ingestion provenance. The quote adapter exchange mismatch finding was superseded by source inspection and Chat 117 contract tests. Provider-specific heartbeat, auth expiry, 429 behavior, exact freshness and failover need authorized-account integration tests; no such test is claimed here.
- **Demo remains synthetic-only:** no live, delayed, cached, historical provider feed or provider-derived fallback may populate Demo. Keep `MARKET_DATA_RIGHTS_APPROVED` and `MARKET_DATA_REGULATORY_APPROVED` false/unset.
- **Safety:** no paid data purchase, provider credentials, provider connection, real orders, production live-data enablement, hosted writes, deployment, merge, or Crypto changes. This PR remains Draft.


## Chat 117 follow-up — adapter contract hardening (2026-11-29)

- Corrected the stale quote-exchange finding: all three inspected adapters already emit the requested exchange. Added adapter-to-`normalizeMarketDataSnapshot` regression assertions for Upstox, FYERS and Angel One. These are deterministic fixture tests and do not call provider endpoints or bypass the policy gate.
- Upstox/Angel One shared `normalizeCandles` now rejects duplicate or reverse-ordered timestamps instead of passing malformed sequences downstream. Added a deterministic reverse-order Upstox regression case. FYERS already enforced strict candle chronology.
- **Still blocked:** instrument-master ingestion authenticity is not implemented. Static source labels and resolver mapping hashes are not independent proof of provider/exchange source authenticity. Requires a trusted ingestion verifier and immutable artifact metadata; do not invent a provider signature or trust claim.
- No production router composition, distributed quota activation, provider credentials, provider connections, live feeds, paid data, hosted writes, real orders, deployment, merge or Crypto changes.


## Chat 117 follow-up — source-artifact attestation boundary (2026-11-29)

- Added `lib/instrument-master-artifact-attestation.js` as an isolated fail-closed attestation boundary. It accepts original artifact bytes plus HTTPS source URL, version, publication date and ingestion ID; computes SHA-256 locally; and requires an injected trusted verifier to return an explicit authority ID and publication reference.
- Added deterministic tests for successful fixture attestation, missing/negative verifier approval, verifier exceptions, malformed source metadata and empty artifacts.
- **Important limitation:** this helper does not itself establish trust, fetch an exchange/provider artifact, validate a provider signature, persist immutable records, or wire attestations into the Upstox/FYERS/Angel One instrument resolvers. The injected verifier must be configured against a genuinely trusted publication channel and independently validated. Until that integration and persistence exist, instrument-master provenance remains BLOCKED and native mappings must not be treated as authenticated.
- No provider credentials/connections, live feed, paid data, production composition, hosted DB write/migration, real orders, deployment, merge or Crypto changes.


## Chat 117 follow-up — official instrument-master publication evidence (2026-11-29)

A targeted review of official publication documentation found documented download sources for all three broker masters and an exchange-origin NSE MII publication path. This narrows the provenance question but does **not** establish cryptographic authenticity:

- **FYERS:** official v3 documentation publishes segment-specific CSV and JSON Symbol Master download URLs (including NSE_CM, NSE_FO, BSE_CM and MCX_COM). The JSON documentation describes fields such as `fyToken`, `isin`, lot/tick size, expiry, trade status and `lastUpdate`. A daily update field and HTTPS download URL are useful provenance metadata, not a digital signature or independently authenticated digest.
  - https://fyers.in/api-docs/v3/api/market-information/symbol-master/symbol-master-json/
  - https://fyers.in/api-docs/v3/api/market-information/symbol-master/symbol-master-file/
- **Upstox:** official Instruments documentation lists BOD instrument files, recommends JSON over deprecated CSV, documents daily refresh around 06:00, and recommends the stable `instrument_key` over potentially reused `exchange_token`. The reviewed page does not document a provider-signed manifest or checksum trust chain.
  - https://upstox.com/developer/api-documentation/instruments/
  - https://upstox.com/developer/api-documentation/announcements/instruments-csv-deprecation-notice/
- **Angel One:** official SmartAPI instrument documentation publishes the daily `OpenAPIScripMaster.json` download URL and its instrument fields. The reviewed documentation does not document a signed manifest or independent checksum authority.
  - https://smartapi.angelone.in/docs/Instruments
- **NSE-origin publication:** NSE circular NSE/MSD/60315 (19-Jan-2024) says MII security/contract master files are disseminated daily on NSE's official reports pages, with dated CM/FO/CD/CO filenames. The official NSE reports page exposes these dated files. This is stronger source-location evidence for NSE-published artifacts, but the reviewed circular/page does not itself establish a cryptographic signature or published trusted checksum for each file.
  - https://nsearchives.nseindia.com/content/circulars/MSD60315.pdf
  - https://www.nseindia.com/all-reports
  - https://www.nseindia.com/all-reports-derivatives

**Disposition:** do not equate a broker-hosted public HTTPS URL, a `lastUpdate` field, a dated filename, or a locally computed SHA-256 with publisher authenticity. No provider/exchange signature scheme, trusted digest channel, or verifiable signed manifest was identified in the reviewed official documentation. The attestation helper in this PR therefore remains only a fail-closed interface; no real verifier can be enabled from these findings alone. A future verifier must independently pin an approved authority/channel, validate the exact downloaded bytes and publication identity, and persist immutable evidence before any resolver accepts the master. Instrument-master authenticity remains **BLOCKED**.

No files were downloaded into the product, no live/provider endpoint was called, and no data or credentials were added. No provider rights or regulatory approvals changed; Demo remains synthetic-only.
