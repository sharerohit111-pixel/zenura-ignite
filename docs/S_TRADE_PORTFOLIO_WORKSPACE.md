# S-TRADE Portfolio / P&L / History workspace (Draft)

## Scope
This isolated module consumes the normalized cross-asset receipt envelope described in `S_TRADE_PORTFOLIO_RECEIPT_CONTRACT.md`. It does not post cash, mutate orders, positions, reservations, or ledger rows. It does not change existing Wallet/Ledger contracts.

## Implemented in this branch
- Strict snapshot shape and DUMMY/simulation-only checks.
- Separate Equity, Futures, and Options adapters.
- Unique execution IDs and source identities; duplicate fills fail closed.
- Orders, executions, positions, holdings, and settlements remain separate streams.
- Available cash = cash - reserved cash - reserved margin; blocked cash is the two reservation buckets combined.
- Integer-paise validation and safe-integer overflow checks.
- Mark-set identity and stale-mark checks; aggregate unrealized P&L is suppressed if any included position cannot be valued.
- Lifetime realized P&L and charges remain unavailable unless every asset proves complete lifetime execution and settlement coverage. Observed bounded totals are labeled separately.
- Day-wise realized P&L, date/asset filtering, CSV export, and print-to-PDF page.
- Reconciliation is hard-pinned false; caller-provided `ledgerReconciled=true` is rejected.

## Source mapping constraints
- Equity: one execution per `paper_equity_fills.fill_id`; paired cash-ledger entries are evidence only.
- Futures: LIMIT fill rows are executions; MARKET order rows are executions only where schema proves one complete order equals one execution. Risk/MTM/expiry events remain accounting events.
- Options: MARKET FILLED rows only under the one-order/one-execution contract; LIMIT child fill rows are executions; parent orders are not counted again. Expiry settlement is a separate settlement receipt.
- Orders and positions never contribute to execution count or turnover.
- Settlement P&L is included only from the separate settlement stream, never duplicated as a fill.

## Explicit integration blockers
The authenticated server-side repeatable-read snapshot/RPC and the host registration of `window.S_TRADE_PORTFOLIO_SNAPSHOT_PROVIDER.getSnapshot()` are not implemented by this branch. The page intentionally displays a fail-closed message until that trusted provider is wired. It does not call guessed API routes, fall back to local demo fixtures, or claim the pages are populated with live authenticated data. Existing endpoint adapters from PR #278 are not silently assumed to provide atomic cross-asset snapshot consistency.

## Required before acceptance
1. Implement/approve one authenticated repeatable-read snapshot source spanning account, positions, orders, fills, settlement receipts, and marks.
2. Prove source-table mappings against actual migration schemas and require complete bounded-query evidence for empty adapters.
3. Add disposable PostgreSQL two-session snapshot-race, two-user isolation, partial-fill, duplicate execution, cancel/fill race, and cross-asset reconciliation tests.
4. Wire authenticated provider and route navigation without modifying Wallet/Ledger contracts.
5. Run exact-head Node, gateway, SQL, browser desktop/mobile, CSP/XSS, and PWA tests. Physical Android QA remains separate.
6. Keep `ledgerReconciled=false` until independent authoritative attestation; no hosted migration, production deployment, merge, real broker order, or Crypto changes in this draft.

## Test
From `market-gateway`: `node --test test/portfolio-workspace.test.mjs`.
