# S-TRADE API Gateway & Authentication Audit — Chat 115

## Scope and baseline
- Repository: `sharerohit111-pixel/zenura-ignite`
- Base: `feature/s-trade-trial-entitlement-enforcement-2026-11-29`
- Audit branch: `audit/s-trade-api-gateway-auth-hardening-2026-11-29`
- Draft PR: #356
- Inspected the Supabase-native gateway, JWT/session runtime, OAuth routers, entitlement policy, migration history, API route handlers, existing unit tests and disposable-PostgreSQL CI.

## Work completed

### 1. Existing JWT/session and authorization model retained
- No duplicate authentication system was introduced.
- Existing bearer-token parsing and Supabase Auth `getUser(token)` verification remain the identity source.
- User-scoped database clients continue to use the publishable key plus verified user JWT.
- Server-side RPC identity is injected from the verified user and caller-supplied `p_user_id` is rejected by the shared runtime.
- Existing RLS and service-role separation remain in place.

### 2. Fixed cash-equity Intraday LIMIT route defects
- Added the existing Intraday LIMIT submit/cancel RPC names to the server RPC allowlist.
- Removed caller-supplied `p_user_id` from those route calls.
- Fixed cancellation route's missing `userDb` destructuring before the ownership lookup.
- Added route-contract and runtime identity-injection regression tests.

### 3. Distributed authenticated API rate limiting
- Added `lib/distributed-api-rate-limit.js` and a PostgreSQL migration with a service-role-only atomic RPC.
- Quotas are shared across horizontally scaled gateway instances; fixed-window counters are serialized using transaction advisory locks.
- Authenticated requests are classified after Supabase JWT verification into read, write, expensive and OAuth route classes.
- Default provisional policy: read 120/min, write 30/min, expensive 20/min, OAuth 10/min. These are application-side starting budgets, not broker contractual quotas; tune against production load before release.
- Limit exhaustion returns HTTP 429 and `Retry-After`; missing policy/RPC fails closed with HTTP 503.
- Expired buckets are bounded to a two-day retention window.
- **Scope limitation:** this limiter is per authenticated user, not per source IP. Public OAuth callback endpoints that do not require an authenticated session remain protected by their one-time state/nonce flow but are not counted by this user quota. Add a trusted-proxy, HMAC-hashed IP quota before exposing those callbacks to untrusted high-volume traffic.
- Existing provider-account/per-user market-data quota migration is separate; this audit's generic API limiter does not claim provider-specific contractual quota enforcement.

### 4. Keyset pagination
Added deterministic `created_at DESC, order_id DESC` keyset pagination, tenant-scoped queries, one-row lookahead and `hasMore`/`nextCursor` response fields to:
- `GET /paper/orders`
- `GET /paper/protective-orders`
- `GET /paper/derivative/limit-orders` (Options LIMIT)
- `GET /paper/derivative/orders` (Options MARKET history)
- `GET /paper/futures/orders`

The cursor validates timestamps and supported immutable order-ID forms (64-hex IDs or UUIDs). Queries always retain `eq("user_id", verifiedUser.id)`. Cursor tampering can affect a caller's own page position but cannot widen the tenant filter.

## Remaining findings / release blockers
1. **P1 — Premium/Trial live-data enforcement is disabled in the Production deployment workflow.** Do not represent Premium/Trial live-data access as production-enforced until the migration, deployment flag and positive/negative entitlement checks are reviewed together. This PR does not enable it.
2. **P2 — IP-based quotas are not implemented.** The new shared quota protects authenticated user routes. Unauthenticated OAuth callbacks still rely on one-time state/nonce validation; add trusted-proxy IP limits before broad exposure.
3. **P2 — Error normalization/redaction remains partial.** `sendError` still returns messages for status-bearing errors. Perform a route-wide review for SQL/provider/token leakage and migrate to stable public error codes/messages with correlation IDs.
4. **P2 — Full HTTP authorization matrix remains incomplete.** Existing runtime/RLS coverage is retained, but add end-to-end unauthenticated, expired-token, User A/User B isolation, malformed-body, replay, quota and response-redaction tests across every route.
5. **P2 — Query-plan/concurrent pagination verification remains.** The keyset route contracts and cursor unit tests pass; validate indexes/query plans and pagination under concurrent inserts/deletes on disposable PostgreSQL with realistic row counts.

## Validation evidence
- GitHub Actions run **46217784785** — Paper Trading Supabase SQL smoke test — **success** on exact code head `eeaeb6f5464582efd8c46f1c4b118e9b765ab167`.
- Complete market-gateway regression suite: **845 tests, 808 passed, 0 failed, 37 skipped**.
- Disposable PostgreSQL migration suite passed, including new API quota policy/RLS/locking checks and boundary test.
- Concurrent API quota test passed: **5 allowed / 15 denied** from 20 concurrent independent database sessions.
- Gateway Docker build, Firebase dependency-boundary checks, Supabase runtime/token tests and the existing SQL regression suite all passed in the same workflow.
- Earlier exact-head run `46217662479` exposed the API test syntax issue and test mock missing the quota RPC; both were fixed before the successful run.

## Safety
- PR remains Draft; no merge.
- No production deployment.
- No hosted Supabase migration or write; SQL tests ran only against the disposable PostgreSQL service in CI.
- Production entitlement gate remains unchanged/disabled.
- No real broker orders.
- Crypto folder untouched.
