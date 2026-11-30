# S-TRADE Portfolio / P&L / History workspace (Draft)

## Scope
This isolated module consumes the normalized cross-asset receipt envelope. It is read-only and does not post cash, mutate orders, positions, reservations, or ledger rows. Existing Wallet/Ledger contracts are unchanged.

## Implemented
- Strict DUMMY/simulation-only snapshot validation for Equity, Futures and Options.
- Separate positions, Equity Delivery holdings, live positions, orders, executions, settlement receipts and accounting events.
- Authenticated read-only SQL snapshot RPC: public.get_paper_portfolio_snapshot().
- Authenticated gateway route: GET /paper/portfolio/snapshot. The RPC derives auth.uid() and accepts no caller-supplied user ID.
- STABLE SQL function reads all account and asset streams under one statement snapshot; response marks snapshotConsistency=statement_snapshot.
- Available cash = cash - reserved cash - reserved margin; blocked cash = reserved cash + reserved margin.
- Database-generated margin deficit is compared with the recomputed reserve deficit. Negative available cash is preserved.
- Duplicate execution IDs and source identities fail closed.
- Integer-paise calculations and safe-integer overflow checks.
- Day-wise realized P&L, date/asset filters, CSV export, print-to-PDF, and a Portfolio & History navigation entry.
- Reconciliation is hard-pinned false; caller-provided true is rejected.

## Verified source mapping decisions
- Equity: one execution per paper_equity_fills.fill_id. The paired paper_equity_cash_ledger row is supporting accounting evidence, never a second fill. Equity realized P&L is gross, so execution charges are deducted once for net realized P&L.
- Futures: LIMIT executions map to paper_futures_fills.fill_id. MARKET executions map to one immutable FILLED paper_futures_orders row only. Futures risk events remain accounting events, not executions. Futures realized P&L is gross, so fill and risk-event charges are deducted once.
- Options: MARKET FILLED rows and LIMIT child fill rows are mutually exclusive execution sources. Their realized P&L values are already net of recorded charges. Expiry settlement realized P&L is also net of exercise STT and is not charged twice.
- Day-wise P&L uses the same asset-specific net semantics. Charges are disclosed separately.
- Orders and positions never contribute to execution count.
- Unrealized P&L remains unavailable until a trusted, consistent mark-set adapter is supplied. The RPC returns an empty mark set rather than inventing prices. Combined P&L, when valued, is net realized plus unrealized before estimated exit charges.

## Snapshot API and UI behavior
The page uses the existing Supabase browser client and the authenticated snapshot endpoint. It reads the market-gateway-url meta configuration used by the main terminal. If that URL is unset or the user is not signed in, the page fails closed and displays no fabricated/local fallback data. The gateway response is private and no-store.

## Remaining acceptance gates
1. Execute exact-head PostgreSQL migration smoke for the new RPC and its two-user isolation test.
2. Add deterministic two-session snapshot/write barrier tests and source reconciliation fixtures for Futures MTM/square-off and Options expiry.
3. Supply a trusted consistent market mark-set adapter; do not substitute stale or synthetic prices.
4. Run exact-head Node, full gateway, SQL, browser desktop/mobile, CSP/XSS and PWA tests. Physical Android QA remains separate.
5. Keep ledgerReconciled=false until independent authoritative attestation.

## Safety
Draft only. No merge, production deployment, hosted database mutation, real broker order, worker activation, Crypto changes, or Wallet/Ledger contract changes. Delivery LIMIT worker remains disabled.

## Position and order actions — Draft follow-up (2026-11-30)
- Live Positions exposes full-position simulated MARKET exits for cash Equity, Futures and long CE/PE Options. Requests use the authenticated gateway routes and fresh provider quotes; position quantity and verified Futures/Options lot size are checked before submission.
- Pending LIMIT rows expose the existing asset-specific cancellation routes (Equity, Futures and Options).
- Cash-Equity positions expose Stop Loss and Target creation plus a protective-order list/cancel action through the existing authenticated protective-order API.
- Important current limitation: the existing protective-order table/worker and creation API are cash-Equity-only, and the schema permits one active protective exit per equity position. Futures/Options Stop Loss and Target execution is not implemented by this follow-up and is explicitly shown as unavailable rather than sending unsupported requests. Cancel an existing equity protection before creating its replacement.
- The portfolio snapshot includes only contract metadata already stored in the corresponding positions tables (trading symbol, exchange, segment, expiry and lot size where available). It does not fabricate metadata or marks.
- All actions remain Paper Trading only. No real broker order, merge, deployment, production migration or scheduled worker activation is included.
