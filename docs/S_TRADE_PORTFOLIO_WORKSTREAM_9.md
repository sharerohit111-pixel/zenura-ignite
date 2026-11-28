# S-TRADE Workstream 9 — Portfolio acceptance follow-up

Status: Draft-only follow-up to Portfolio Workspace PR #334. This PR is based on the inspected PR #334 head and does not replace the existing portfolio implementation.

## Verified before this follow-up
- Portfolio Workspace Tests run 46197927943 completed successfully. Do not rerun that unchanged run or rebuild its implementation.
- In SQL smoke run 46197927941, ordered migrations, the authenticated portfolio snapshot RPC test, the two-user isolation assertions, the equity fill/cash-ledger parity assertions, and the other named SQL checks completed successfully.
- The SQL smoke job failed only at the final full market-gateway regression step: 584 passed, 37 skipped, 3 failed.
- The two NSE/BSE Intraday LIMIT tests use Date.now() and a mocked session, but the shared eligibility policy independently rejects Saturday/Sunday and out-of-session times. Run 46197927941 executed on Sunday 2026-11-29 at approximately 04:13 IST, so these test fixtures were time-dependent and could not fill. The tests should use a fixed in-session weekday clock or inject the clock; this is not evidence of a Portfolio defect.
- The paper-wallet.test.js failure is pre-existing: the same `PAPER_WALLET_STATE_INVALID` starting-capital failure appears in PR #297 base workflow run 45977140006, before PR #334. The inspected wallet parser uses a double-escaped digit regex for string paise values, explaining why the numeric string fixture is rejected. This is a separate Wallet parser defect, not a Portfolio RPC failure.
- PR #340 changes a regex in a different/stale base snapshot. The inspected PR #334 head already uses an unescaped [0-9] digit class; this follow-up adds strict calendar-date validation and India-market (+05:30) date boundaries rather than copying the stale regex-only patch.

## Added in this follow-up
- Strict calendar-date validation rejects impossible dates (for example, a non-leap-year February 29); the acceptance path now calls `validDateOnly` directly rather than relying on `Date.parse`, which can normalize impossible dates.
- Date-range filtering uses the Indian market calendar day boundary (+05:30).
- Regression fixtures cover combined Equity/Futures/Options realized P&L and source-specific charge semantics.
- Additional unrealized P&L golden vectors cover long Equity, short Futures and long Options; future-dated marks suppress aggregate valuation rather than being accepted.
- Regression fixtures cover Holdings as the positive Equity Delivery subset of Positions, while keeping Intraday Equity and derivative positions separate.
- Receipt export tests assert source table/key provenance for execution and settlement receipts.
- Additional duplicate-prevention tests reject source-table/source-key reuse across execution↔settlement and execution↔accounting-event streams; these exercise the cross-stream uniqueness guard, not just duplicate IDs within one array.

## Remaining acceptance gates — not claimed complete
1. Existing Equity `/paper/orders`, Futures `/paper/futures/orders`, and Options LIMIT `/paper/derivative/limit-orders` endpoints already use server-side keyset pagination with `(created_at, order_id)` cursors and `limit+1`. This does not paginate unified cross-asset execution/settlement receipts. A safe unified endpoint needs deterministic tuple ordering such as `(executed_at DESC, asset DESC, source_table DESC, source_key DESC)`, a cursor carrying the exact snapshot ID/version, strict asset/source-table allowlists and source-key validation, and per-request authenticated `userDb` access (never service-role row reads).

   **Migration-level writer audit (canonical paths reviewed):** the inspected migration chain shows `paper_accounts.version` advancing in the same transaction as the canonical receipt/accounting mutation for Equity MARKET fills; Equity DELIVERY and INTRADAY LIMIT submit, cancel/expiry release and fills; Equity protective fills; Futures MARKET orders; Futures LIMIT submit/release/fills; Futures daily MTM, margin refresh and position close; Options MARKET orders; Options LIMIT submit/release/fills; and Options expiry settlement. The NSE Equity MARKET/LIMIT ledger wrappers append fill/ledger rows in the same transaction as their underlying core RPC; they do not replace its account-version increment. The Equity protective-order cancellation path does not create an execution receipt. The Futures MARKET receipt has an UPDATE/DELETE immutability trigger, while the inspected Equity fill audit layer is append-only. This is a migration-level review of the identified canonical RPC chain, not proof that every privileged/legacy direct-write route is impossible; effective grants, all triggers and every writer still need a final cross-check.

   **Implementation remains gated:** `get_paper_portfolio_snapshot()` creates a statement-scoped snapshot ID from the account version and statement timestamp, but does not persist a reusable MVCC snapshot across HTTP requests. A page cursor can only promise mutation detection if every receipt-changing writer advances this same account version atomically and every subsequent page rejects a version mismatch. Add deterministic tests that pause between page 1 and page 2 while each asset-class writer commits, then assert the old cursor is rejected; also test two authenticated sessions and concurrent writes. Until those tests and the remaining grants/trigger/direct-write review pass, adding a cursor would overstate snapshot consistency. Do not silently return mixed-version pages or fall back to client-side slicing.
2. Broader golden vectors for Equity/Futures/Options realized and unrealized P&L, including Futures short positions, Options expiry and charge treatment.
3. Concurrent snapshot/write barrier testing and cross-stream receipt/order/position consistency under mutation. The existing SQL snapshot RPC is `STABLE` and reads account/assets under one statement snapshot, and its disposable SQL test asserts `snapshotConsistency=statement_snapshot`; deterministic two-session race barriers are still not present.
4. Independent wallet-to-ledger parity coverage for all asset classes. Existing disposable SQL smoke proves Equity fill↔cash-ledger parity and the workspace unit fixture checks negative available cash/margin deficit; a complete Futures/Options cash/ledger parity proof is still missing.
5. Browser desktop/mobile QA for tabs, date filters, receipt details, CSV export and print-to-PDF; physical Android QA remains separate.
6. Re-run exact-head Portfolio Workspace Tests and SQL smoke after these follow-up changes; run the full gateway suite separately and resolve/baseline its three unrelated failures before claiming repository-wide green.
7. Keep ledgerReconciled=false. No code path or test in this follow-up may set it true without independent authoritative reconciliation evidence.

## Safety
Draft only. No merge, production deployment, hosted Supabase migration, real broker order, worker activation, Crypto changes, Wallet/Ledger contract changes, or Delivery LIMIT worker activation.
