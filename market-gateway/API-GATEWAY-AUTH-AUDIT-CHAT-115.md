# S-TRADE API Gateway & Authentication Audit — Chat 115

## Scope and inspected baseline
- Audited the Supabase-native gateway on `feature/s-trade-trial-entitlement-enforcement-2026-11-29` (PR #349 head, `08d31bbc7071`).
- Reviewed `supabase-server.js`, `lib/supabase-runtime.js`, trial/Premium entitlement policies, API route handlers, OAuth handlers, existing route/runtime tests, and the server-enforcement migration/tests.
- Existing Supabase authentication and authorization implementation is retained; this workstream does not create a second auth layer.

## Fixed in this Draft
1. **Cash-equity Intraday LIMIT submit was rejected by the server RPC allowlist.** The route called `submit_paper_intraday_limit_order`, but `SERVER_RPCS` did not allowlist it. The route also supplied `p_user_id`, which the runtime deliberately rejects because it injects the verified identity itself. Added the RPC to the allowlist and removed caller-supplied identity.
2. **Cash-equity LIMIT cancellation could not reach its ownership query.** The route destructured only `user` from `auth(req)` but then referenced `userDb`, causing a ReferenceError. It also supplied `p_user_id` to the guarded RPC wrapper. The route now obtains the user-scoped client and lets the runtime inject identity.
3. Added runtime identity-injection regressions for both Intraday LIMIT RPCs and route-contract regressions for submit/cancel ownership wiring.

## Verified existing controls
- Bearer-only session parsing and Supabase Auth `getUser(token)` validation; malformed/expired/non-UUID identities fail closed.
- User-scoped database reads use the publishable key plus the verified bearer JWT; service-role client is server-side only.
- Server RPC allowlist and verified-user ID injection prevent caller-selected account identity.
- JSON body cap is 32 KB; CORS is exact-origin allowlist; OAuth redirects require validated HTTPS origins; Upstox state is hashed and consumed server-side with a short expiry.
- Order submit routes use UUID idempotency keys and deterministic request fingerprints; several derivative LIMIT routes resolve same-key retries before time-sensitive checks.
- Sensitive account/history responses generally set `Cache-Control: private, no-store` and map database rows to explicit response fields.
- Trial claim is server-only, rejects anonymous users, uses database time, exact 120-hour trial duration, per-account attempt limits and keyed-IP-hash limits. Premium overrides an active trial; expired/revoked/future entitlements fall back to Demo.

## Remaining release blockers / follow-up findings
1. **P1 — Production entitlement enforcement is intentionally OFF.** The deployment workflow pins `MARKET_DATA_ENTITLEMENT_GATE_ENABLED=false`; therefore the shared Upstox entitlement check is a no-op in that deployment. Keep this fail-safe setting until the entitlement migration and provider/regulatory approvals are reviewed together, but do not represent Premium/Trial live-data enforcement as active in Production. A separate staged enablement and negative/positive entitlement integration run is required.
2. **P1 — No gateway-wide distributed API rate limit.** Specific controls exist for margin preview, trial claims, and one active stream per account, but the inspected gateway does not apply a common per-user/IP policy to quote, candle, option-chain, portfolio, watchlist, and order routes. Provider quotas and expensive database operations remain exposed to request bursts. Design shared distributed limits with endpoint-specific budgets and Retry-After responses before public rollout.
3. **P1 — Pagination is only partially addressed.** `GET /paper/orders` now uses a tenant-scoped, validated keyset cursor (`created_at` + immutable 64-hex order ID), fetches one lookahead row, and returns `hasMore`/`nextCursor`. Derivative, Futures, protective-order and Options history endpoints still cap results without a consistent continuation cursor. Cursor stability under concurrent inserts/deletes and database query-plan/index performance still require integration tests.
4. **P2 — Error response normalization needs a route-wide audit.** `sendError` returns `error.message` for errors carrying an HTTP status. Confirm every status-bearing error is safe and does not contain provider payloads, SQL details, tokens, or internal identifiers; prefer stable public messages plus opaque correlation IDs.
5. **P2 — Full API integration matrix remains incomplete.** The current tests cover runtime auth, entitlement policy and selected route contracts, but there is not yet a complete HTTP-level matrix for every route covering unauthenticated, expired session, User A/User B isolation, malformed payload, replay, throttling, pagination, and response redaction.

## Validation
- Added Node test coverage in this PR for the two repaired cash-equity Intraday LIMIT route failures and verified-user identity injection.
- Existing PR #349 exact-head workflow evidence includes SQL smoke run **46199705348 / #3261: success**. This is inherited baseline evidence, not a pass for this audit branch.
- Exact-head Node/API tests must pass on this PR's own CI before the fixes are considered validated. No local test execution is claimed.

## Safety
- Draft only; no merge, production deployment, hosted Supabase migration/write, live entitlement-gate enablement, broker order, or Crypto-folder change.


## Continuation work (Chat 115 — follow-up)
- Added `lib/history-cursor.js` with strict cursor shape/timestamp/order-ID validation and PostgREST keyset filter construction.
- Updated `GET /paper/orders` to tenant-scope the query, order deterministically by `created_at DESC, order_id DESC`, fetch `limit + 1`, and return a next cursor only when another page exists.
- Added unit coverage for cursor round-trip, malformed/injection-shaped cursor rejection, timestamp offsets, and route-contract assertions.
- **Rate limiting remains PENDING.** Search found no existing distributed gateway rate-limit RPC or table. A process-local limiter would not protect a multi-instance deployment and would be misleading as a production security control. Do not add it as a substitute; design a database/Redis-backed atomic limiter with per-user and per-IP budgets, trusted proxy semantics, route tiers, and Retry-After before rollout.
- Derivative/Futures/protective/Options history pagination remains PENDING.
- These are authored tests only; no GitHub Actions run or local execution is yet available for the latest head.
