# S-TRADE Chat 116 — Security & RLS Audit

Date: 2026-11-29  
Repository: `sharerohit111-pixel/zenura-ignite`  
Audit base: `feature/s-trade-portfolio-workstream9-acceptance-2026-11-29`  
Scope: RLS, RPC grants, SECURITY DEFINER, search_path, service-role boundaries, JWT, IDOR, SQL injection, sensitive-data exposure, and two-tenant isolation.

## Safety boundary

- Hosted Supabase inspection was read-only. No hosted SQL writes, DDL, migration, seed, account creation, or credential change was performed.
- The A/B hosted checks used transaction-local simulated JWT claim settings and SELECT only. They did not use real user bearer tokens.
- Seeded A/B mutation tests are added to the disposable PostgreSQL CI workflow only.
- Crypto paths are not part of this change and remain untouched.
- No deployment or merge.

## Hosted project findings

Project: `zenura-paper-trading` (`atvbjibhunvzpmfagagm`), region `ap-south-1`, status `ACTIVE_HEALTHY`, PostgreSQL 17.

### RLS and policies

Read-only catalog inspection found 21 public tables:
- RLS is enabled on all 21 inspected tables.
- 15 tables have owner-scoped policies (27 policies total).
- 6 internal tables have RLS enabled and no policies:
  - `paper_margin_preview_limits`
  - `paper_market_stream_leases`
  - `paper_market_worker_state`
  - `upstox_connection_controls`
  - `upstox_connections`
  - `upstox_oauth_states`
- The six no-policy tables have no direct SELECT grants to `anon` or `authenticated`; authenticated direct SELECT against `upstox_connections` returned permission denied.
- All inspected SELECT policies use the cached `(select auth.uid()) = user_id` owner predicate.
- UPDATE policies have both USING and WITH CHECK expressions.
- No public views or materialized views were found.

The six no-policy findings are not currently public reads because client-role table grants are absent. They remain intentional internal-table exceptions that should be documented and rechecked against gateway ACL requirements.

### SECURITY DEFINER and RPC ACLs

Live catalog query:
- 20 public SECURITY DEFINER functions.
- 0 missing a pinned `search_path`.
- 0 executable by `anon` (including inherited PUBLIC execution).
- 0 executable by `authenticated`.
- 19 executable by `service_role`; the RLS auto-enable event-trigger helper is not client/service callable.

The inspected dynamic SQL candidate is `rls_auto_enable()`. It limits work to the `public` schema, resolves the relation name through `pg_catalog.pg_class` using the event-trigger object OID, and uses `format('%I.%I', ...)` identifier quoting. No user-supplied SQL fragment is interpolated in this DDL helper.

### Service-role boundary — release blocker

The live database currently reports no direct `service_role` SELECT on these gateway dependencies:
- `upstox_connections`
- `paper_market_worker_state`
- `paper_orders`
- `paper_protective_orders`
- `paper_equity_positions`

The inspected gateway source reads these tables through its server-only service client. The repository contains a later least-privilege grant migration and a matching SQL assertion, but the hosted migration history currently contains only 15 applied migrations. The current hosted privileges therefore do not match the candidate gateway's expected runtime ACLs.

A second ACL defect is present on the audit base branch: `20261129130000_futures_fills_append_only.sql` grants `service_role` direct INSERT on `paper_futures_fills`. This bypasses the intended SECURITY DEFINER atomic receipt writer/version fence. Existing Draft PR #353 removes that direct INSERT and keeps the service role read-only. PR #361 is based on the pre-fix Workstream 9 branch, so its new catalog regression intentionally rejects this grant until the #353 fix is incorporated into the test base.

Do not apply migrations as part of this audit. Reconcile the ordered migration set and approve a separate staged rollout before enabling the gateway.

### Security Advisor

Read-only Security Advisor returned:
- 6 INFO findings: RLS enabled with no policy on the six internal tables above. Cross-checked: no direct `anon` or `authenticated` SELECT grant.
- 1 WARN: leaked-password protection disabled in Supabase Auth. Enable only through a separately reviewed Auth configuration change.

### Hosted A/B check — limited evidence

Two read-only transactions set transaction-local simulated JWT subjects for User A and User B. `auth.uid()` resolved to each expected UUID. Both identities returned zero rows for the inspected account, order, watchlist and chart-drawing tables.

The inspected tables currently contain no user rows, so this proves the claim-to-UID path and absence of visible rows in an empty dataset only. It does **not** prove positive owner-row visibility or cross-tenant denial against populated hosted data, and it is not a real signed-in A/B browser/API test. No rows were inserted into the hosted project.

## Gateway source review

- `createSupabaseRuntime.authenticateRequest()` verifies bearer tokens using Supabase Auth `getUser(token)` and rejects invalid/non-UUID identities.
- User-scoped reads use a publishable-key client carrying the user's bearer token.
- Server RPC calls are allowlisted, reject caller-supplied `p_user_id`, and inject the verified user UUID.
- The service-role client is created only in the server gateway module. The inspected browser auth modules contain no service-role key identifier.
- Watchlist/account/order queries inspected use the authenticated user client and owner filters, with RLS as the database boundary.
- The server's direct privileged OAuth/worker RPC calls pass user IDs derived from the verified request, a consumed OAuth state, or server-owned worker state.

### Fail-closed route defect

The current gateway route calls `runtime.callUserRpc()` for Intraday LIMIT submit/cancel with a `p_user_id` property, but `callUserRpc()` intentionally rejects any caller-provided `p_user_id`. Those Intraday RPC names are also absent from the current `SERVER_RPCS` allowlist. These routes therefore fail closed rather than allowing an IDOR. Correct the call sites/allowlist in a separate reviewed change and add exact route tests; this audit does not weaken the guard.

The Equity protective-order path uses authenticated RPC calls with explicit owner identity. The hosted catalog currently has no authenticated SECURITY DEFINER EXECUTE grants, so those source paths also require migration/version reconciliation before runtime availability can be claimed.

## SQL injection and sensitive data

- The live catalog exposed one dynamic SQL function, `rls_auto_enable()`; its identifier construction is catalog-derived and identifier-quoted.
- Gateway code inspected uses Supabase query builders for data access and URLSearchParams for upstream query parameters. This is a focused review, not a claim of a complete repository-wide taint analysis.
- `upstox_connections.token_ciphertext` is not directly readable by `anon` or `authenticated`; authenticated direct SELECT was denied.
- No service-role key was found in the two inspected browser auth modules. This is not a substitute for a full-history secret scan.

## Existing evidence reused

Do not duplicate existing implementation:
- PR #71: disposable PostgreSQL security and two-user isolation coverage.
- PR #74: Firebase third-party JWT identity mapping design correction (review migration ordering before any activation).
- PR #164: 70-step Supabase SQL smoke and prior read-only hosted audit notes.
- PR #253/#254: exact owner-bound protective RPC ACL regression.
- PR #282: user-owned CRUD isolation coverage.
- PR #348/#353: latest Workstream 9 ACL and append-only receipt hardening.

Historical Gitleaks findings documented in PR #237 remain a separate unresolved secret-hygiene gate; do not rewrite history or touch Crypto as part of this audit.

## New disposable CI coverage

Added `supabase/tests/chat116_security_rls_audit.sql` and wired it into `.github/workflows/paper-trading-supabase-migrations.yml`.

It checks:
- RLS enabled on every public table.
- Authenticated SELECT grants have matching policies.
- UPDATE policies have USING and WITH CHECK.
- Sensitive paper/OAuth tables are not anonymously readable.
- Internal worker/OAuth tables remain inaccessible to client roles.
- SECURITY DEFINER functions pin search_path, deny anon/PUBLIC, and restrict authenticated EXECUTE to the exact protective-order allowlist.
- Dynamic DDL helper uses catalog-resolved, quoted identifiers.
- Critical account/order/receipt tables remain RPC-only for service_role.
- Seeded User A and User B can read and mutate only their own watchlists/chart drawings; spoofed inserts, cross-user updates, and owner reassignment are rejected.

**CI status:** Runs #3337, #3347, and #3353 failed at the `rls_auto_enable()` source-shape assertion. Investigation found the disposable workflow creates only a marked no-op event-trigger fixture (`CHAT116_TEST_FIXTURE_STUB`), not the hosted function implementation; asserting production source structure against that stub was invalid. The test now explicitly skips only the dynamic-DDL source assertion for this marked disposable fixture. The hosted function was separately re-read with SELECT-only catalog inspection and its public-schema restriction, catalog OID resolution, and `%I.%I` identifier quoting were confirmed. Exact-head run #3354 (`f0da493d747ecb43f3eb60b42bfcb539725c30b0`) passed migrations, Chat 116 catalog checks, seeded User A/B isolation, and the separate account/positions/orders/watchlists tenant-isolation step. The complete gateway regression suite then failed on one existing wallet unit test: `test/paper-wallet.test.js` — `projects starting, blocked and available balances in integer paise`, throwing `Paper wallet contains an invalid starting capital` from `market-gateway/lib/paper-wallet.js`. Result: 624 tests, 586 passed, 37 skipped, 1 failed. This same unrelated wallet parser failure was previously observed in the stacked Futures privilege-fence validation. Do not report the entire workflow green. PR #361 remains stacked on Draft PR #353's branch `fix/futures-fill-service-role-insert-fence-2026-11-29`, preserving the strict `service_role` no-direct-write assertion. The Chat 116 security and seeded tenant-isolation checks themselves are passing on the exact current head.

## Release decision

**NOT SECURITY-CERTIFIED / NOT READY TO ACTIVATE.**

Blockers:
1. Hosted gateway service-role read grants are missing relative to the inspected source and candidate migration set.
2. Hosted database has not received the later ordered migration set; do not apply it without separate staging/reconciliation approval.
3. Hosted real-user A/B tests with populated accounts and valid signed JWTs remain outstanding.
4. Intraday LIMIT runtime RPC allowlist/call-site mismatch must be corrected without weakening the verified-user identity guard.
5. Protective-order authenticated RPC grant parity between code and hosted database must be verified.
6. Leaked-password protection warning remains open.
7. Historical Gitleaks findings and full browser/HTTP secret-scan evidence remain separate gates.

Draft only. No merge, deploy, hosted migration, production data write, or Crypto change.
