# S-TRADE Chat 114 — Wallet, Ledger & Reconciliation Audit

**Audit base:** `integration/s-trade-workstream8-safe-common-base-2026-11-29`  
**Base commit:** `2dcdef12d2d24373b4c206b11939c7e5e9549be0`  
**Scope:** existing Paper Trading Wallet, account initialization, Equity/Futures/Options accounting, RLS, idempotency, rollback and concurrency.  
**Safety:** Draft-only evidence record. No hosted Supabase reads/writes or migrations, production deployment, real broker orders, Crypto changes, or reconciliation flag changes.

## Executive decision

**NOT RECONCILED — `ledgerReconciled=false` MUST remain enforced.**

The existing implementation has useful, tested per-engine atomic accounting and integer-paise controls. It does not yet prove a complete authoritative, immutable, cross-asset historical ledger with all settlement receipts, reversals/refunds and source coverage. Per-engine SQL tests are not a substitute for that evidence.

## 1. Wallet and starting capital

- `paper_accounts` stores INR money as integer `bigint` paise. New account initialization inserts `starting_cash_paise=100000000` and `cash_paise=100000000` (₹10,00,000), with zero cash/margin reservations and zero realized P&L.
- `initialize_paper_trading_account(uuid)` is SECURITY DEFINER with an empty search path and EXECUTE restricted to `service_role`. It uses `ON CONFLICT DO NOTHING`; retries lock and return the existing account instead of resetting cash/positions/reservations.
- The initializer validates positive starting capital, nonnegative cash/reservations, reservation totals within cash, INR currency and positive account version. It does **not** prove that every pre-existing account began with exactly ₹10,00,000; legacy/imported account provenance needs a separate verified rule.
- `paper-wallet.js` accepts safe nonnegative integer paise numbers and digit-only integer strings; it rejects negative, fractional, malformed and unsafe values. It computes blocked funds as reserved cash + reserved margin, available cash as cash - blocked, and margin deficit as max(0, -available). Reservation addition is checked for safe-integer overflow.
- Wallet output is a projection from `paper_accounts`, not an independent ledger-derived balance. It explicitly returns `ledgerReconciled:false`.

## 2. Atomic accounting and duplicate prevention

- Equity MARKET execution locks the account row before the idempotency lookup and mutation. Per-user idempotency uniqueness and request-fingerprint comparison prevent duplicate debit/fill and reject reuse of a key for a different request.
- Equity LIMIT reservation/release/fill/cancel/expiry paths use SQL RPC transactions. Protective-order share reservations and fills are separate guarded flows; Workstream 9 found and fixed account-version increments for protective create/cancel in its own Draft branch.
- Futures MARKET/LIMIT flows use account-first locking, cash/margin reservation, release and fill/close accounting. Immutable MARKET receipt / append-only fill controls are present in the Workstream 9 Draft branch.
- Long Options MARKET and Options LIMIT flows account for premium, charges, cash reservation and close reservation. Replays are keyed and fingerprint-checked.
- SQL exceptions roll back mutations in the same transaction. Disposable SQL tests cover insufficient-cash/margin rejection, partial fills, full close, reversal, reservation release, duplicate requests and fill-vs-cancel races.

## 3. Evidence observed

### Common-base PR #351 exact head

- Commit: `2dcdef12d2d24373b4c206b11939c7e5e9549be0`.
- SQL smoke run `46199459442`: **success**. The job completed migration rehearsal and the wallet/account initialization, RLS, tenant-isolation, Equity duplicate, Futures/Options accounting, reservation, rollback and concurrency test steps.
- Full market-gateway suite in that run: **627 tests, 590 passed, 0 failed, 37 skipped**.
- This exact head carries the corrected integer-string paise parser and the Delivery LIMIT hard-disable. Do not substitute older PR #334/#347 CI results for this common-base result.

### Workstream 9 Draft PR #348 (separate branch, not this base)

- SQL smoke run `46205012323`: migration and SQL steps 18–67 passed, including Futures/Options accounting and race tests, RLS/tenant isolation, receipt-writer privilege fencing and protective reservation version fencing.
- Full market-gateway suite: **624 tests, 586 passed, 1 failed, 37 skipped**. The only failure was `paper-wallet.test.js` rejecting digit-string starting capital with `PAPER_WALLET_STATE_INVALID`; its branch is based on PR #334 and does not contain the common-base wallet parser fix from PR #351. This is a branch-stacking/integration failure, not evidence that the corrected #351 parser fails.
- PR #348 documents that current disposable SQL evidence proves Equity fill/cash-ledger parity, while complete Futures/Options wallet-to-ledger parity remains open. Its receipt-writer ACL hardening is separate and must be integrated and revalidated on a common head before relying on it.

## 4. RLS, concurrency and rollback

- The common-base SQL workflow passes authenticated table-grant/RLS checks and tenant-isolation checks across account, positions, orders and watchlists.
- Concurrent duplicate Equity MARKET requests, LIMIT duplicate submit/fill-cancel, Futures fill/cancel, Options fill/cancel, Intraday fill/cancel and protective fill/cancel race tests are present in disposable PostgreSQL smoke.
- SQL lifecycle tests run inside explicit transactions and roll back fixture data. These prove tested RPC transaction behavior in the disposable environment; they do not prove hosted-project grants, production runtime composition, or all possible interleavings.
- Workstream 9 separately found broad service-role receipt/accounting write grants and added a privilege fence. Because that branch is not based on this common head, the fence is not yet considered integrated/release-verified here.

## 5. Remaining blockers

1. No single authoritative immutable cross-asset event journal was evidenced as the complete source of truth for every cash, fee, reservation, margin, fill, settlement, reversal and refund event.
2. Futures and Options have per-engine cash/P&L/margin reconciliation tests, but full Wallet-to-ledger parity and authoritative receipt/source completeness remain unproven.
3. Equity cash-ledger evidence does not by itself establish complete historical reconciliation, including reversals/refunds and missing-source detection across every lifecycle.
4. A full historical source export with independently verified manifest, row counts, hashes, provenance and complete account coverage is not available in this audit.
5. Hosted authenticated User A/B RLS tests and final effective-grant/default-privilege review are not evidenced; do not apply migrations to hosted Supabase.
6. Workstream 9 receipt-writer privilege fences and protective account-version fix need common-base integration and exact-head CI.
7. No authoritative zero-difference reconciliation report exists. A synthetic Demo reducer is not a persisted production ledger verifier.

## 6. Required acceptance gates

- Integrate the Workstream 9 privilege/version fences onto a common base with the #351 wallet parser and Delivery LIMIT hard-disable; run exact-head CI.
- Prove every writer for Equity/Futures/Options advances account version and writes its canonical accounting evidence atomically.
- Add deterministic cross-asset conservation vectors for starting capital + credits - debits - charges, available/blocked cash, reserved Futures margin, positions/cost basis, realized P&L and settlements.
- Add two-session mutation barriers and concurrent duplicate/replay/fill/cancel/expiry/close tests across all assets.
- Reconcile a complete, independently sourced historical event export to persisted accounts, orders, fills, charges, reservations and settlement receipts; require zero unexplained differences.
- Review effective RLS, SECURITY DEFINER search paths, EXECUTE grants, service-role default privileges and gateway writer ACLs on disposable PostgreSQL, then separately obtain authorized hosted read-only evidence.
- Keep all reconciliation status false until all above evidence is reviewed and accepted.

## Final status

| Area | Audit result |
|---|---|
| ₹10,00,000 new-account seed | Implemented and disposable-SQL tested |
| Integer-paise wallet projection | Pass on common-base #351 |
| Available / blocked / margin deficit | Projection tests pass; source-ledger parity incomplete |
| Equity atomicity / idempotency | Disposable SQL tests pass |
| Futures atomicity / margin / replay | Per-engine SQL tests pass; full cross-asset parity open |
| Options atomicity / reservation / replay | Per-engine SQL tests pass; full cross-asset parity open |
| RLS / tenant isolation | Disposable SQL tests pass; hosted verification open |
| Rollback / concurrency | Covered by disposable SQL tests; not exhaustive |
| Authoritative historical reconciliation | **NOT PROVEN** |
| `ledgerReconciled` | **FALSE — DO NOT CHANGE** |

No code path in this audit sets `ledgerReconciled=true`.


## 7. Integration follow-up — PR #359 exact-head validation

This section supersedes the earlier pending integration statements in Sections 3–6 for the Workstream 9 privilege/version fences.

- Integrated Draft PR: [#359](https://github.com/sharerohit111-pixel/zenura-ignite/pull/359).
- Exact integrated head: `ec86e083f7de395f2aabfba34384fc02aa045fdb`.
- Exact-head GitHub Actions run [46217477058](https://github.com/sharerohit111-pixel/zenura-ignite/actions/runs/46217477058): **success; all 68 workflow steps passed**.
- Ordered draft migrations applied to disposable PostgreSQL.
- Portfolio snapshot RPC, service-role ACL fence, worker least-privilege test, Futures append-only receipt guard, Equity protective reservation version fence, RLS/tenant isolation, Futures/Options accounting and race tests passed.
- Full market-gateway regression suite: **627 tests, 590 passed, 0 failed, 37 skipped**.
- Therefore, Workstream 9 privilege fences and the protective account-version fix are integrated and exact-head CI-verified on the common Wallet base. The earlier statement that these fences still need integration is superseded.

### Reconciliation boundary remains unchanged

The successful CI run validates the tested disposable-database implementation and test vectors. It does **not** establish complete historical event-source coverage, independently authoritative cash/fee/reservation/margin/settlement/reversal/refund reconciliation, or a zero-difference report for every account. Hosted Supabase effective grants/RLS are also not verified by this disposable CI run.

Accordingly:
- Historical cross-asset reconciliation: **NOT PROVEN / PENDING**.
- `ledgerReconciled`: **FALSE — DO NOT CHANGE**.
- PR #357 and PR #359 remain Draft; no merge or deployment.
