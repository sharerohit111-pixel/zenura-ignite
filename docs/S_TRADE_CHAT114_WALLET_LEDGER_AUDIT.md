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


## 8. Existing offline export/reconciliation tooling — follow-up

Inspection of the exact PR #359 head found existing tooling; no duplicate reconciliation engine was added.

### Existing components

- `market-gateway/scripts/firebase-readonly-export.js` exports the allowlisted legacy Firebase collections `indianPaperAccounts`, `indianPaperOrders`, `indianDerivativeOrders`, and `indianMarketWatchlists`, plus Firebase Auth UID-only records. It paginates by document name and emits per-file row counts and SHA-256 hashes. It is read-only with respect to Firebase and has a dry-run default.
- `market-gateway/scripts/paper-trading-reconcile.js` is an offline JSONL snapshot comparator. It compares seven transformed tables: identity map, accounts, Equity positions, derivative positions, Equity orders, derivative orders and watchlists. It verifies manifests, row counts, source-file hashes, stable keys and canonical full-row hashes; reports missing, extra and changed rows; and writes a report outside both input directories.
- `market-gateway/test/paper-trading-reconcile.test.js` covers exact match, missing rows, extra rows, changed account values, invalid read-only marker, missing/checksum-tampered table and unsafe report path. Its fixtures are synthetic.
- `market-gateway/PAPER_TRADING_RECONCILIATION.md` explicitly says the comparator has only been exercised with synthetic fixtures and that the current linked Supabase project has no public Paper Trading tables. It also says not to create an actual Supabase snapshot until an approved read-only snapshot procedure and destination schema are confirmed.

### What this proves — and what it does not

The exporter/comparator provide useful provenance and snapshot-integrity primitives for a future migration comparison. They do **not** establish the Wallet/Ledger acceptance gate in this audit:

1. The comparator's seven-table contract is a transformed-state comparison, not a complete immutable financial event journal. It does not compare every cash credit/debit, fee, reservation lifecycle, margin movement, fill, settlement, reversal or refund as independently identified events.
2. Its primary keys are state-row keys (including account/user, position composite keys and order IDs), not a universal event identity with idempotency, event type, source reference, occurred-at/recorded-at timestamps and reversal linkage.
3. The Firebase exporter is limited to the four documented collections plus Auth UIDs and does not recurse into subcollections. Its documentation says the export is not transactionally consistent and requires a separately approved write-quiescence or watermark/dual-read strategy for a cutover snapshot.
4. Synthetic comparator tests establish comparator behavior only; they are not evidence of actual legacy account coverage, a real destination snapshot, historical source completeness or zero unexplained financial differences.
5. No real Firebase export or Supabase snapshot was created during this audit. No hosted Supabase read/write or migration was performed.

### Required next evidence

- Independently approve and execute a **read-only** legacy export only after verifying the Firebase project and operator credentials; keep export artifacts private and out of Git.
- Establish a consistent source cutoff (quiescence or a documented watermark/dual-read protocol) and inventory all relevant collections/subcollections before declaring coverage complete.
- Define a distinct event-level reconciliation contract for all financial event families, with stable event IDs, source provenance, account identity, currency, integer-paise amounts, event/record timestamps, idempotency identity, lifecycle linkage and reversal/refund references.
- Obtain a separately authorized read-only destination snapshot only after its schema and snapshot procedure are confirmed. Do not infer destination data availability from disposable CI.
- Require account-level and event-family coverage, source/destination row counts and hashes, missing/extra/changed event reports, cash and position conservation vectors, and zero unexplained differences before any reconciliation status can change.

**Disposition:** existing offline snapshot comparison = implemented/tested with synthetic fixtures; authoritative historical event reconciliation = **NOT PROVEN / BLOCKED on approved source and destination evidence**. Keep `ledgerReconciled=false`.


## 9. Cross-asset receipt-source map — schema inspection

The existing draft receipt contract and ordered migrations were inspected on PR #359's exact validated head. The sources are asset-specific; they must remain separate evidence streams until a verified normalizer is tested.

| Asset / lifecycle | Existing source | Reconciliation treatment |
|---|---|---|
| Equity execution | `paper_equity_fills.fill_id` | One execution identity per fill |
| Equity cash / reservation | `paper_equity_cash_ledger.ledger_id`, unique `(user_id,event_key)` | Accounting event, not another fill; append-only / compensating corrections |
| Futures LIMIT execution | `paper_futures_fills.fill_id` | One execution identity per fill |
| Futures MARKET execution | Filled `paper_futures_orders` row | Only one complete execution if schema/trigger contract proves one order = one execution; do not synthesize partial fills |
| Futures MTM / margin / expiry / square-off | `paper_futures_risk_events.event_id`, unique `(user_id,event_key)` | Risk/accounting events; not execution fills; P&L component rules must avoid double counting |
| Options MARKET execution | FILLED `paper_derivative_orders.order_id` | One receipt only under MARKET-only complete-order contract |
| Options LIMIT execution | `paper_option_limit_fills.fill_id` joined to parent order | Each fill is an execution; parent order is lifecycle only |
| Options expiry | `paper_option_expiry_settlements.settlement_id` | Separate immutable settlement receipt, not a fill |

### Specific accounting hazards

- Equity cash-ledger rows can reference a fill and carry a distinct cash/reservation delta. Adding both fill gross/charges and ledger cash deltas as separate debits would double count.
- Futures risk events include `DAILY_MTM`, `MARGIN_REFRESH`, `EXPIRY_SETTLEMENT` and `SIMULATED_SQUARE_OFF`. Their event types need explicit signed accounting semantics. Risk/MTM events cannot be treated as trade executions.
- Futures MARKET receipt history is not a separate immutable fill table in the inspected contract; only map a FILLED order as one execution when the one-order/one-complete-execution guarantee is established.
- Options LIMIT parent orders must not be counted as executions when child fill rows exist. Expiry settlement payout and realized P&L must not be added a second time to execution P&L.
- The existing portfolio receipt contract already specifies source keys, coverage scopes, missing-value fail-closed behavior, snapshot consistency and a two-session MVCC race matrix. This remains a design/test contract, not proof that a lifetime authoritative ledger exists.

### Current evidence boundary

The inspected schema has multiple append-only or writer-fenced receipt streams, but there is no demonstrated single immutable canonical journal that independently captures every cross-asset balance-affecting event. The receipt contract itself describes a normalized read envelope over these source tables and flags unresolved Futures MARKET execution semantics and Futures cash/realized-P&L source semantics.

**Disposition:** event-source inventory is now documented; no normalized financial event totals have been calculated because no authoritative historical dataset or consistent destination snapshot is available. Do not infer zero differences from empty or synthetic fixtures. Keep `ledgerReconciled=false`.


## 10. Event-level migration coverage — transformer source audit

The exact PR #359 integration-head transformer and exporter were inspected directly. This section records a source-code coverage limitation; it does not run an export or access Firebase/Supabase.

### Exporter scope

`firebase-readonly-export.js` exports only these four top-level Firestore collections:
- `indianPaperAccounts`
- `indianPaperOrders`
- `indianDerivativeOrders`
- `indianMarketWatchlists`

It separately exports Firebase Auth UIDs only. Its pagination is by top-level document name; it does not enumerate nested subcollections. The exporter explicitly excludes broker-token/OAuth state, worker state, margin preview limits and payment collections. No export was executed.

### Transformer scope

`firebase-to-supabase-transform.js` has an explicit four-collection dispatch:
- Account documents become `paper_accounts`, Equity positions and derivative positions.
- Equity order documents become `paper_orders`.
- Derivative order documents become `paper_derivative_orders`.
- Watchlist documents become `paper_watchlists`.

It does not emit rows for:
- `paper_equity_fills` or `paper_equity_cash_ledger`;
- `paper_futures_fills`, Futures MARKET execution receipts or `paper_futures_risk_events`;
- `paper_option_limit_fills` or `paper_option_expiry_settlements`;
- any universal immutable cash/fee/reservation/margin/reversal/refund event stream.

The transformer therefore cannot preserve or prove complete historical execution, cash movement, charge, reservation lifecycle, margin movement, MTM, expiry, reversal or refund coverage. An account's current cash and position snapshot cannot reconstruct those missing event histories. The derivative order transform is also a current order-state mapping, not a per-fill or expiry-settlement event mapping.

### Consequence for reconciliation

The existing seven-table comparator can establish exact equality of the transformed state rows against a separately supplied matching destination snapshot. It cannot establish event-level financial conservation or lifetime ledger completeness because the expected dataset does not contain the omitted event families.

A zero-difference seven-table comparison must therefore be labelled **state-snapshot match only**, never “wallet/ledger reconciled”. Before any future financial reconciliation, each event family needs an approved source inventory and event-level export contract, including stable source event identity, account identity, signed integer-paise deltas, event timestamps, idempotency/lifecycle references, reversals/refunds and coverage proof. If a legacy source never recorded a required event, report that gap explicitly; do not synthesize events from current balances or mutable order states.

**Disposition:** no exporter execution, no source/destination snapshot, no importer, no hosted DB operation. Historical event coverage remains **NOT PROVEN / BLOCKED**; keep `ledgerReconciled=false`.


## 11. SQL accounting semantics — column-level migration review

Reviewed the existing Equity ledger foundation/hardening and atomic wrappers, Futures risk/settlement migration, Options expiry settlement migration, and the common-head Futures MARKET receipt immutability migration. This is source inspection only; no SQL was applied or executed in a hosted database.

### Equity

- `paper_equity_fills` stores one immutable fill row with quantity, execution price, gross, charges and breakdown, cash delta, realized P&L, quote timestamp and fill timestamp. Uniqueness is `(order_id, execution_id)`.
- `paper_equity_cash_ledger` stores separate immutable accounting events with unique `(user_id,event_key)`, cash delta, reserved-cash delta, post-event cash/reservation snapshots, and optional order/fill linkage. Later hardening adds same-user composite foreign keys, a reversal reference and reason.
- Atomic MARKET/LIMIT wrappers insert fill and trade-ledger rows in the same transaction as the underlying order/account mutation. LIMIT BUY also records reservation consumption; reservation create/release paths have separate ledger events.
- **Do not sum both fill cash delta and paired TRADE_DEBIT/TRADE_CREDIT cash delta** as two balance movements. The fill is execution evidence; the cash-ledger row is its accounting movement. Charges are carried on the fill and repeated in metadata, so metadata is not a second charge.
- The schema permits only one full reversal per source ledger row (unique partial index on `reversal_of_ledger_id`); partial/multiple reversal support is not implemented by this contract. `ADJUSTMENT`/ `REVERSAL` require a reason. A separate audited procedure is still needed to prove reversal amounts exactly compensate the source and to reconcile post-event snapshots over time.
- The audit rows contain post-event cash/reservation snapshots, but these are not by themselves a proof that every account mutation in every legacy/current code path has a matching ledger event. The foundation migration itself states that it did not rewire existing RPCs; the later atomic wrapper migrations are required.

### Futures

- `paper_futures_risk_events` has immutable event identity, unique `(user_id,event_key)`, payload hash, event type, instrument/expiry/quantity/price/basis, signed cash delta, margin delta, realized-P&L delta, charges, source provenance/hash/timestamp and simulation-only marker.
- Event types include `DAILY_MTM`, `MARGIN_REFRESH`, `EXPIRY_SETTLEMENT` and `SIMULATED_SQUARE_OFF`. The event stream is useful accounting/risk evidence, not a fill stream.
- The inspected table-level checks constrain event type and nonnegative charges, but do not by themselves define a complete event-type-specific sign/conservation equation for cash, margin, realized P&L and charges. Those semantics must be validated against each RPC and source event before aggregation.
- The Futures close path writes a risk event with `cash_delta_paise = realized_pnl - charges`, `margin_delta_paise = -released margin`, `realized_pnl_delta_paise = realized P&L`, and charges separately. Therefore cash delta already includes charges; adding both cash delta and charges as separate cash movements would double count.
- Daily MTM adjusts the position basis so a later close should account only for movement since the last settlement. A cross-period P&L reducer must preserve this basis roll-forward and not add daily MTM again to the same close P&L. The risk event's realized-P&L delta and cash delta are separate dimensions, not additive cash entries.
- Risk state and settlement state are mutable projections; the append-only risk event stream is the historical evidence. The full lifetime sequence still needs source coverage and deterministic conservation tests.

### Options expiry

- `paper_option_expiry_settlements` is an immutable settlement receipt keyed by a SHA-256-like settlement ID and unique per `(user_id,instrument_key,expiry)`.
- It records instrument/contract identity, expiry and settlement prices, settled quantity, entry cost basis, intrinsic value, gross payout, exercise STT, net payout, realized P&L, official source URL/hash and settlement/verification timestamps.
- Database checks enforce `net_payout = gross_payout - exercise_STT` and `realized_P&L = net_payout - entry_cost_basis`. The settlement RPC atomically inserts the receipt, credits account cash by net payout, increments account realized P&L, and removes the derivative position.
- For reconciliation, the receipt is the settlement proof. Do not add its net payout to account cash a second time, and do not add its realized P&L again to the execution P&L total. The position's cost basis is consumed by the settlement; retain it as the bridge between pre-settlement position and final payout.

### Remaining acceptance gaps from this review

1. No event-level cross-asset reducer currently proves one-and-only-one cash effect for each source event family and links every account mutation to its evidence row.
2. Futures risk-event table constraints do not replace event-type-specific conservation tests across all event types, especially margin refresh, daily MTM and expiry.
3. Equity reversal schema supports a single full reversal per source, not arbitrary partial/multiple compensation; adjustment/reversal amount and balance-snapshot linkage need independent validation.
4. Options expiry receipt is a settlement event; its exact linkage to all originating entry fills/charges and complete lifetime position history must be proven before lifetime P&L is declared complete.
5. The legacy transformer still omits these event streams, so no historical source-to-destination event reconciliation can be run from its current outputs.

**Disposition:** SQL source contracts now have more precise field-level semantics documented. No new runtime logic or tests were added because authoritative event coverage and complete source/destination datasets are absent. Keep `ledgerReconciled=false`.


## 12. Existing disposable-PostgreSQL test coverage matrix

Reviewed the named SQL/shell regression files present in the related accounting workstream and the integrated PR #357 head. The added tests below exercise existing RPCs only; no production accounting implementation was changed.

| Area | Regression evidence | What it covers | Remaining limitation |
|---|---|---|---|
| Equity MARKET | `equity_market_fee_settlement.sql` | Delivery/Intraday BUY/SELL fee snapshots, cash delta, basis, realized P&L, exact replay, invalid BSE classification / negative net proceeds | Does not prove every historical cash mutation has a matching event or full lifetime ledger replay |
| Equity LIMIT | `equity_delivery_limit_ledger.sql`, `equity_limit_reservation_ledger.sql`, `intraday_limit_reservations.sql` | Reservation creation/release/consume, fill, fees, idempotency, cancellation/session expiry and balance effects | Reversal/adjustment full-history conservation and all legacy account paths are not proven |
| Equity concurrency | `intraday_limit_fill_cancel_race.sh`, `protective_fill_cancel_race.sh` | Fill/cancel race behavior and reservation fencing | Not a historical multi-event reconciliation test |
| Futures MARKET accounting | `futures_market_order_accounting.sql` plus workflow inline long/close/reverse test | Cash, charges, realized P&L, margin, partial close, reversal, idempotency and rejection boundaries | Not the full historical risk-event stream |
| Futures MARKET receipt | `futures_market_receipt_immutability.sql` | Filled MARKET receipt rejects UPDATE/DELETE while pending LIMIT lifecycle remains mutable | Does not prove all Futures cash/margin/MTM events reconcile to the wallet over time |
| Futures LIMIT | `futures_limit_submit_release.sql`, `futures_limit_atomic_fill.sql`, `futures_limit_fill_cancel_race.sh` | Submit/reserve/cancel/expiry, partial fills, settlement conservation and fill/cancel/duplicate races | Does not establish official final-contract-expiry settlement |
| Futures risk events | **New:** `futures_risk_event_conservation.sql` | `DAILY_MTM` +50,000/-25,000 paise with basis roll-forward; `MARGIN_REFRESH` +50,000/-70,000 reservation deltas with zero cash/P&L movement; `SIMULATED_SQUARE_OFF` +5,000 realized P&L, 1,000 charges, +4,000 cash delta and 180,000 margin release; exact replay, changed-fingerprint rejection and event/account aggregate conservation | Official NSE `EXPIRY_SETTLEMENT` branch, stale/missing source rejection matrix and full multi-contract event history remain untested |
| Options MARKET accounting | `long_option_ledger_reconciliation.sql` plus workflow inline long-option transaction tests | Cash, charges, realized P&L, basis, partial close, replay, insufficient-cash rollback and concurrent duplicate requests | Does not cover contract expiry payout/settlement receipt |
| Options LIMIT | `options_limit_schema.sql`, `options_limit_submit_release.sql`, `options_limit_atomic_fill.sql`, `options_limit_fill_cancel_race.sh` | Schema, BUY reservation, SELL close reservation, partial/multiple fills, charges, replay, order cancel/expiry release and fill/cancel race | LIMIT order expiry is not contract expiry settlement; lifetime entry-to-expiry linkage remains unproven |
| Options contract expiry | **New:** `options_expiry_settlement_conservation.sql` | Opens CE/PE positions through the normal paper MARKET RPC; isolated fixture moves their projected expiry to a completed past date; CE intrinsic payout 33,375 paise, nearest-rupee STT 100 paise and net payout 33,275; exact replay and changed settlement-price rejection; PE zero intrinsic produces zero payout/STT; both immutable receipts and position removals verified | Does not yet cover active LIMIT-order rejection, bad source-content hash/rollback, every contract class, or complete lifetime entry-fill/charge lineage into expiry |

### Exact integrated-head CI evidence

- Tested code/test commit before the final documentation-only follow-up: `19364288efc36e69606b4d7bc35af3a24eca3b6d`. The later PR head update changes only this audit document.
- Workflow run **`46219405095`**: [Paper Trading Supabase SQL smoke test](https://github.com/sharerohit111-pixel/zenura-ignite/actions/runs/46219405095).
- **72/72 workflow steps succeeded**, including the ordered disposable PostgreSQL migration chain, new Futures risk-event conservation test, new Options expiry settlement test, existing Equity/Futures/Options accounting and concurrency tests, RLS/tenant isolation and complete market-gateway regression.
- Market-gateway suite: **627 tests, 590 passed, 0 failed, 37 skipped**.
- The earlier malformed fixture UUID attempts failed before accounting assertions ran; both fixture IDs were corrected, and the final exact-head run above passed.
- No hosted database tests, Firebase export, production data access, hosted migration or production migration were performed.

### Remaining reconciliation boundary

The new tests prove selected RPC lifecycle invariants on synthetic disposable fixtures. They do not prove authoritative lifetime event-source coverage or account-level historical zero-difference reconciliation. Futures official expiry settlement, Options source-failure/active-order rollback cases and complete entry-fill-to-expiry lineage remain open. Keep `ledgerReconciled=false` until the full authoritative event history and destination snapshot are independently available and reconciled.
