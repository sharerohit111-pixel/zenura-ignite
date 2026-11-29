# S-TRADE Equity LIMIT Partial-Fill Design Audit

**Status:** design only; no executable schema or settlement changes in this change set.  
**Repository:** `sharerohit111-pixel/zenura-ignite`  
**Parent audit:** S-TRADE Chat 111, PR #354  
**Safety:** paper execution only; no broker orders, hosted Supabase writes, worker activation, deployment, or Crypto changes.

## 1. Existing behavior verified

The current Equity LIMIT settlement path is single-shot:

- `paper_orders.status` currently permits `PENDING`, `FILLED`, `CANCELLED`, and `REJECTED`; it has no `PARTIALLY_FILLED` state.
- Order quantity is stored as a single `quantity`; the current settlement routines use that full quantity for gross value, position changes, realized P&L, and reservation consumption.
- Delivery and Intraday LIMIT fill functions settle the entire order and mark it `FILLED`.
- The ledger wrappers append one fill receipt per order using a deterministic execution identity derived from the order ID. That is not sufficient for multiple distinct executions on one order.
- The current append-only fill table has a unique `(order_id, execution_id)` constraint. The cash ledger has unique `(user_id, event_key)`.
- Current cancellation/expiry paths are built around pending orders and whole-order reservation release.

This document does not change those semantics or claim partial-fill support.

## 2. Proposed order accounting model

Add explicit, database-constrained counters:

- `filled_quantity`: cumulative executed quantity, initially zero.
- `remaining_quantity`: quantity still open, initially equal to requested quantity.
- Preserve `quantity` as the immutable original requested quantity for API compatibility.
- State transition: `PENDING -> PARTIALLY_FILLED -> FILLED`; cancellation/expiry may transition either `PENDING` or `PARTIALLY_FILLED` to `CANCELLED` while retaining already executed quantity.

Required constraints:

- `quantity = filled_quantity + remaining_quantity`.
- `0 <= filled_quantity <= quantity`; `0 <= remaining_quantity <= quantity`.
- `FILLED` iff `remaining_quantity = 0` and `filled_quantity = quantity`.
- `PENDING` iff `filled_quantity = 0` and `remaining_quantity = quantity`.
- `PARTIALLY_FILLED` iff both filled and remaining quantities are positive.
- Cancelled orders may have any valid filled/remaining split, but no further execution is permitted.
- A fill quantity must be positive and no greater than the order's current remaining quantity.

Migration must be additive and preserve existing rows. Backfill existing `FILLED` orders to full filled quantity and zero remaining; open pending orders to zero filled and full remaining; terminal cancelled/rejected rows require a verified interpretation before backfill. Do not apply a migration until every status and legacy row shape is reconciled.

## 3. Execution identity and immutable receipts

Each fill attempt must supply a stable, client/worker-generated execution ID (or an equivalently unique provider execution identity). The same ID plus same request fingerprint must replay the original fill receipt; the same ID with different order, quantity, or price must fail closed.

- Never use `limit:<order_id>` as the identity for every fill.
- Keep one immutable `paper_equity_fills` row per successful execution.
- Add/verify a unique identity scoped to the order and a unique ledger event key per execution and event type.
- Persist executed quantity, execution price, gross, fee snapshot, signed cash delta, realized P&L, quote timestamp, and post-transaction balances for each fill.
- Failed or stale attempts must not create fill or trade-ledger rows.
- Replaying a completed execution must not debit/credit cash, mutate positions, consume reservation, or append another receipt.

## 4. Atomic settlement sequence

Every partial execution must run in one PostgreSQL transaction under a consistent lock order: account row, order row, then the relevant position row.

1. Validate order ownership, exchange/product, status, tick size, positive paise price, quote freshness, execution ID and idempotency fingerprint.
2. Lock account, order, and position; re-read the order after locks.
3. Resolve an existing execution ID before applying any mutation.
4. Verify requested execution quantity does not exceed `remaining_quantity`.
5. Validate LIMIT price condition and applicable market session.
6. Calculate gross and charges for this execution using a versioned, exchange-specific fee schedule.
7. Update cash/position/cost basis/realized P&L and order counters exactly once.
8. Consume only the reservation attributable to this execution; preserve the reserve for remaining quantity.
9. Append the immutable fill receipt and matching cash-ledger event(s), plus reservation-consumption event(s), in the same transaction.
10. Return the execution receipt and new order/account state.

No worker should be enabled until this transaction is tested against concurrent fill, cancel, and expiry.

## 5. Reservation design — unresolved accounting gate

A simple pro-rata reservation release is not yet proven safe.

- BUY orders reserve cash for limit-price gross plus fees. Multiple partial executions can incur repeated per-execution minimum fees/rounding; the sum of per-fill charges may exceed a single whole-order fee estimate.
- BSE charges depend on verified scrip-group inputs. Unknown or missing group data must reject execution, not fall back to NSE rates or a guessed group.
- Intraday LIMIT currently has a different accounting path and does not use the same fee-aware settlement contract as Delivery LIMIT. Do not silently claim fee parity.
- SELL orders reserve shares. Each fill must reduce both position quantity and reserved quantity by exactly the executed amount; the unfilled share reservation remains until later fill or cancel.
- On cancel/expiry after partial execution, release only the remaining reservation. Never reverse completed fills.

Before implementation, choose and prove a bounded fee-reservation policy (for example, a capped number of partial executions with worst-case fee reserve) and define behavior when the reserve is insufficient. The policy must be explicit, conservative, and covered by tests; do not invent a fee schedule.

## 6. Required tests before enabling any worker

### Functional
- One full fill remains backward-compatible and creates exactly one fill receipt.
- Two or more partial fills sum exactly to original quantity and end in `FILLED`.
- Partial BUY and SELL update cash, positions, average cost, realized P&L, and reserved amounts correctly.
- Reject zero, negative, over-remaining, off-tick, stale, future-dated, wrong-session, and wrong-limit-price fills.
- Cancel after partial fill preserves completed quantity and releases only remaining reservation.
- Session expiry after partial fill behaves identically to cancel for the remaining quantity.
- Minimum charges/rounding are tested over multiple fills, including the maximum allowed fill count.
- BSE missing/invalid scrip group fails closed.

### Idempotency and concurrency
- Same execution ID + same fingerprint replays one original receipt.
- Same execution ID + changed fingerprint is rejected.
- Concurrent duplicate execution ID produces one position/cash mutation and one fill.
- Distinct simultaneous fills cannot exceed remaining quantity.
- Fill-vs-cancel and fill-vs-expiry races produce one valid serialized outcome.
- Lock ordering is consistent across submit, fill, cancel, expiry, and reconciliation; deadlock tests are required.

### Ledger and recovery
- Each fill has exactly one matching trade cash event.
- Reservation create/consume/release totals conserve reserved cash and shares.
- Sum of fill quantities equals order filled quantity.
- Sum of fill gross/charges/cash deltas matches order execution aggregates.
- Rollback after any injected failure leaves no partial account/order/fill/ledger mutation.
- Reconciliation detects missing, duplicate, or mismatched receipts/events and never sets `ledgerReconciled=true` without authoritative evidence.
- RLS tests prove User A cannot inspect or mutate User B's order, fills, positions, or ledger.

## 7. Delivery plan

1. Add schema/backfill migration and constraints in a Draft-only branch; validate against a fresh disposable PostgreSQL database and a copy of representative legacy rows.
2. Implement new per-execution RPCs while retaining old signatures as compatibility wrappers only if their semantics remain unambiguous.
3. Add Delivery LIMIT partial fills first; keep Intraday partial fills disabled until its fee and session accounting are separately verified.
4. Add concurrency, idempotency, ledger-parity, rollback, RLS, and migration-upgrade tests.
5. Only after all exact-head disposable CI passes, consider worker integration in a separate reviewed change. This audit does not authorize worker activation, merge, or deployment.

## 8. Explicit non-goals

- No real broker execution or external order routing.
- No hosted Supabase migration or write.
- No live worker activation, production deployment, or PR merge.
- No changes to `crypto/`.
- No change to the existing single-shot LIMIT engine in this design-only step.
