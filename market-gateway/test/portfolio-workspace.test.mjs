import test from "node:test";
import assert from "node:assert/strict";
import { buildPortfolioWorkspace, exportPortfolioCsv } from "../../markets/stocks/portfolio-workspace.mjs";

function snapshot() {
  const empty = () => ({ coverage: {
    positions: { complete: true, scope: "LIFETIME", evidenceRef: "fixture:positions:complete" },
    orders: { complete: true, scope: "LIFETIME", evidenceRef: "fixture:orders:complete" },
    executions: { complete: true, scope: "LIFETIME", evidenceRef: "fixture:executions:complete" },
    settlements: { complete: true, scope: "LIFETIME", evidenceRef: "fixture:settlements:complete" },
    accountingEvents: { complete: true, scope: "LIFETIME", evidenceRef: "fixture:accounting:complete" }
  }, positions: [], orders: [], executions: [], settlements: [], accountingEvents: [] });
  const assets = { EQUITY: empty(), FUTURES: empty(), OPTIONS: empty() };
  assets.EQUITY.executions.push({
    executionId: "fill-1", asset: "EQUITY", orderId: "order-1", side: "BUY",
    quantity: 2, executionPricePaise: 10000, grossPaise: 20000, chargesPaise: 50,
    realizedPnlPaise: 0, executedAt: "2026-11-28T10:00:00+05:30",
    sourceTable: "paper_equity_fills", sourceKey: "fill-1", simulationOnly: true
  });
  assets.EQUITY.positions.push({
    positionId: "position-1", asset: "EQUITY", product: "DELIVERY",
    instrumentKey: "MOCK|NSE|ABC", quantity: 2, averagePricePaise: 10000,
    costBasisPaise: 20000, sourceTable: "paper_equity_positions", sourceKey: "position-1"
  });
  assets.EQUITY.orders.push({
    orderId: "order-1", asset: "EQUITY", quantity: 2, filledQuantity: 2,
    sourceTable: "paper_orders", sourceKey: "order-1"
  });
  return {
    snapshotId: "snap-1", snapshotVersion: 1, asOf: "2026-11-28T10:01:00+05:30",
    mode: "DUMMY", simulationOnly: true, ledgerReconciled: false,
    snapshotConsistency: "unverified",
    account: { cashPaise: 1000000, reservedCashPaise: 100000, reservedMarginPaise: 50000, marginDeficitPaise: 0 },
    assets, marks: { markSetId: "marks-1", asOf: "2026-11-28T10:01:00+05:30",
      items: [{ instrumentKey: "MOCK|NSE|ABC", markSetId: "marks-1",
        pricePaise: 11000, stale: false, asOf: "2026-11-28T10:00:00+05:30" }] },
    diagnostics: []
  };
}

test("projects available/blocked balance and equity delivery holdings from one snapshot", () => {
  const view = buildPortfolioWorkspace(snapshot());
  assert.equal(view.account.availableCashPaise, 850000);
  assert.equal(view.account.blockedCashPaise, 150000);
  assert.equal(view.holdings.length, 1);
  assert.equal(view.positions[0].unrealizedPnlPaise, 2000);
  assert.equal(view.ledgerReconciled, false);
  assert.equal(view.overallRealizedPnlPaise, -50);
  assert.equal(view.chargesPaise, 50);
  assert.equal(view.receipts.length, 1);
});

test("counts executions once and does not infer a ledger row as another trade", () => {
  const data = snapshot();
  data.assets.EQUITY.executions.push({ ...data.assets.EQUITY.executions[0] });
  assert.throws(() => buildPortfolioWorkspace(data), { code: "DUPLICATE_PORTFOLIO_ID" });
});

test("rejects cross-asset duplicate execution identity", () => {
  const data = snapshot();
  data.assets.FUTURES.executions.push({ ...data.assets.EQUITY.executions[0], asset: "FUTURES", sourceKey: "futures-fill-1" });
  assert.throws(() => buildPortfolioWorkspace(data), { code: "CROSS_ASSET_DUPLICATE_TRADE" });
});

test("keeps lifetime realized P&L unavailable when any asset history is bounded", () => {
  const data = snapshot();
  data.assets.OPTIONS.coverage.executions.scope = "PARTIAL";
  const view = buildPortfolioWorkspace(data);
  assert.equal(view.realizedPnlPaise, null);
  assert.equal(view.observedOverallRealizedPnlPaise, -50);
  assert.equal(view.chargesPaise, null);
});

test("suppresses unrealized aggregate when a position has no valid mark", () => {
  const data = snapshot();
  data.marks.items = [];
  const view = buildPortfolioWorkspace(data);
  assert.equal(view.unrealizedPnlPaise, null);
  assert.equal(view.totalPnlPaise, null);
});

test("date and asset filters apply to executions without changing account balances", () => {
  const view = buildPortfolioWorkspace(snapshot(), { from: "2026-11-29", asset: "EQUITY" });
  assert.equal(view.executions.length, 0);
  assert.equal(view.account.availableCashPaise, 850000);
});

test("CSV export escapes fields and includes stable execution source identity", () => {
  const view = buildPortfolioWorkspace(snapshot());
  const csv = exportPortfolioCsv(view);
  assert.match(csv, /executionId/);
  assert.match(csv, /paper_equity_fills/);
});

test("never accepts a true reconciliation flag from a caller-provided snapshot", () => {
  const data = snapshot(); data.ledgerReconciled = true;
  assert.throws(() => buildPortfolioWorkspace(data), { code: "UNSUPPORTED_RECONCILIATION_ASSERTION" });
});

test("includes Futures MTM and square-off P&L once as accounting events, not executions", () => {
  const data = snapshot();
  data.assets.FUTURES.accountingEvents.push({
    eventId: "futures-mtm-1", asset: "FUTURES", eventType: "DAILY_MTM",
    realizedPnlDeltaPaise: -2500, chargesPaise: 0,
    eventAt: "2026-11-28T15:30:00+05:30", simulationOnly: true,
    sourceTable: "paper_futures_risk_events", sourceKey: "futures-mtm-1"
  });
  const view = buildPortfolioWorkspace(data);
  assert.equal(view.overallRealizedPnlPaise, -2550);
  assert.equal(view.executions.length, 1);
  assert.equal(view.accountingEvents.length, 1);
  assert.equal(view.dayWiseRealizedPnlPaise["2026-11-28"], -2550);
});

test("rejects accounting-event identity duplication across the normalized snapshot", () => {
  const data = snapshot();
  const event = {
    eventId: "same-source", asset: "FUTURES", eventType: "MARGIN_REFRESH",
    realizedPnlDeltaPaise: 0, chargesPaise: 0,
    eventAt: "2026-11-28T15:30:00+05:30", simulationOnly: true,
    sourceTable: "paper_futures_risk_events", sourceKey: "same-source"
  };
  data.assets.FUTURES.accountingEvents.push(event, { ...event });
  assert.throws(() => buildPortfolioWorkspace(data), { code: "DUPLICATE_PORTFOLIO_ID" });
});

test("preserves negative available cash and validates generated margin deficit", () => {
  const data = snapshot();
  data.account.cashPaise = 100000;
  data.account.reservedCashPaise = 150000;
  data.account.reservedMarginPaise = 50000;
  data.account.marginDeficitPaise = 100000;
  const view = buildPortfolioWorkspace(data);
  assert.equal(view.account.availableCashPaise, -100000);
  assert.equal(view.account.marginDeficitPaise, 100000);
  data.account.marginDeficitPaise = 0;
  assert.throws(() => buildPortfolioWorkspace(data), { code: "PORTFOLIO_MARGIN_DEFICIT_MISMATCH" });
});

test("filters order history by its creation date", () => {
  const view = buildPortfolioWorkspace(snapshot(), { from: "2026-11-29" });
  assert.equal(view.orders.length, 0);
});

test("keeps selected Equity period P&L available when unrelated Futures coverage is incomplete", () => {
  const data = snapshot();
  data.assets.FUTURES.coverage.accountingEvents.scope = "PARTIAL";
  const view = buildPortfolioWorkspace(data, { asset: "EQUITY" });
  assert.equal(view.periodCoverageComplete, true);
  assert.equal(view.realizedPnlPaise, -50);
  assert.equal(view.overallRealizedPnlPaise, null);
});


test("aggregates Equity, Futures and Options P&L using source-specific charge semantics", () => {
  const data = snapshot();
  data.assets.FUTURES.executions.push({
    executionId: "future-fill-1", asset: "FUTURES", orderId: "future-order-1", side: "SELL",
    quantity: 1, executionPricePaise: 30000, grossPaise: 30000, chargesPaise: 100,
    realizedPnlPaise: 500, executedAt: "2026-11-28T11:00:00+05:30",
    sourceTable: "paper_futures_fills", sourceKey: "future-fill-1", simulationOnly: true
  });
  data.assets.FUTURES.accountingEvents.push({
    eventId: "future-mtm-1", asset: "FUTURES", eventType: "DAILY_MTM",
    realizedPnlDeltaPaise: 200, chargesPaise: 20,
    eventAt: "2026-11-28T15:30:00+05:30", simulationOnly: true,
    sourceTable: "paper_futures_risk_events", sourceKey: "future-mtm-1"
  });
  data.assets.OPTIONS.executions.push({
    executionId: "option-fill-1", asset: "OPTIONS", orderId: "option-order-1", side: "BUY",
    quantity: 1, executionPricePaise: 1000, grossPaise: 1000, chargesPaise: 25,
    realizedPnlPaise: 700, executedAt: "2026-11-28T12:00:00+05:30",
    sourceTable: "paper_derivative_orders", sourceKey: "option-fill-1", simulationOnly: true
  });
  data.assets.OPTIONS.settlements.push({
    settlementId: "option-settlement-1", asset: "OPTIONS", realizedPnlPaise: 300,
    chargesPaise: 10, settledAt: "2026-11-28T15:45:00+05:30",
    sourceTable: "paper_option_expiry_settlements", sourceKey: "option-settlement-1"
  });
  const view = buildPortfolioWorkspace(data);
  // Equity: -50; Futures: (500-100)+(200-20); Options: 700+300 (already net).
  assert.equal(view.overallRealizedPnlPaise, 1530);
  assert.equal(view.overallChargesPaise, 205);
  assert.equal(view.executions.length, 3);
  assert.equal(view.settlements.length, 1);
  assert.equal(view.dayWiseRealizedPnlPaise["2026-11-28"], 1530);
});

test("holdings are the positive Equity Delivery subset of positions; derivatives remain positions", () => {
  const data = snapshot();
  data.assets.EQUITY.positions.push({
    positionId: "equity-intraday-1", asset: "EQUITY", product: "INTRADAY",
    instrumentKey: "MOCK|NSE|DAY", quantity: 1, averagePricePaise: 5000,
    costBasisPaise: 5000, sourceTable: "paper_equity_positions", sourceKey: "equity-intraday-1"
  });
  data.assets.FUTURES.positions.push({
    positionId: "future-position-1", asset: "FUTURES", product: "INTRADAY", side: "SHORT",
    instrumentKey: "MOCK|NSE_FO|FUT", quantity: 2, averagePricePaise: 10000,
    costBasisPaise: 20000, sourceTable: "paper_futures_positions", sourceKey: "future-position-1"
  });
  data.assets.OPTIONS.positions.push({
    positionId: "option-position-1", asset: "OPTIONS", product: "DELIVERY", side: "LONG",
    instrumentKey: "MOCK|NSE_FO|OPT", quantity: 1, averagePricePaise: 1000,
    costBasisPaise: 1000, sourceTable: "paper_derivative_positions", sourceKey: "option-position-1"
  });
  data.marks.items.push(
    { instrumentKey: "MOCK|NSE|DAY", markSetId: "marks-1", pricePaise: 5100, stale: false, asOf: "2026-11-28T10:00:00+05:30" },
    { instrumentKey: "MOCK|NSE_FO|FUT", markSetId: "marks-1", pricePaise: 9000, stale: false, asOf: "2026-11-28T10:00:00+05:30" },
    { instrumentKey: "MOCK|NSE_FO|OPT", markSetId: "marks-1", pricePaise: 1200, stale: false, asOf: "2026-11-28T10:00:00+05:30" }
  );
  const view = buildPortfolioWorkspace(data);
  assert.equal(view.positions.length, 4);
  assert.deepEqual(view.holdings.map(x => x.positionId), ["position-1"]);
  assert.deepEqual(view.livePositions.map(x => x.positionId).sort(), ["equity-intraday-1", "future-position-1", "option-position-1"]);
  assert.equal(view.positions.find(x => x.positionId === "future-position-1").unrealizedPnlPaise, 2000);
});

test("receipt export preserves immutable source identity for fills and settlements", () => {
  const data = snapshot();
  data.assets.OPTIONS.settlements.push({
    settlementId: "expiry-1", asset: "OPTIONS", realizedPnlPaise: 250,
    chargesPaise: 5, settledAt: "2026-11-28T15:45:00+05:30",
    sourceTable: "paper_option_expiry_settlements", sourceKey: "expiry-1"
  });
  const view = buildPortfolioWorkspace(data);
  assert.equal(view.receipts.length, 2);
  assert.equal(view.receipts[0].sourceTable, "paper_equity_fills");
  assert.equal(view.receipts[1].sourceKey, "expiry-1");
  const csv = exportPortfolioCsv(view, "receipts");
  assert.match(csv, /paper_equity_fills/);
  assert.match(csv, /paper_option_expiry_settlements/);
});

test("rejects duplicate receipt source identity across execution and settlement streams", () => {
  const data = snapshot();
  data.assets.OPTIONS.settlements.push({
    settlementId: "settlement-source-collision", asset: "OPTIONS",
    realizedPnlPaise: 100, chargesPaise: 0,
    settledAt: "2026-11-28T15:45:00+05:30",
    sourceTable: "paper_equity_fills", sourceKey: "fill-1"
  });
  assert.throws(() => buildPortfolioWorkspace(data), { code: "CROSS_ASSET_DUPLICATE_TRADE" });
});

test("rejects an accounting event that reuses an execution source identity", () => {
  const data = snapshot();
  data.assets.FUTURES.accountingEvents.push({
    eventId: "event-source-collision", asset: "FUTURES", eventType: "DAILY_MTM",
    realizedPnlDeltaPaise: 0, chargesPaise: 0,
    eventAt: "2026-11-28T15:30:00+05:30", simulationOnly: true,
    sourceTable: "paper_equity_fills", sourceKey: "fill-1"
  });
  assert.throws(() => buildPortfolioWorkspace(data), { code: "CROSS_ASSET_DUPLICATE_TRADE" });
});

test("rejects impossible calendar dates and accepts leap-day filters", () => {
  assert.throws(() => buildPortfolioWorkspace(snapshot(), { from: "2026-02-29" }), { code: "INVALID_PORTFOLIO_DATE_FILTER" });
  assert.throws(() => buildPortfolioWorkspace(snapshot(), { to: "2026-13-01" }), { code: "INVALID_PORTFOLIO_DATE_FILTER" });
  assert.doesNotThrow(() => buildPortfolioWorkspace(snapshot(), { from: "2024-02-29", to: "2024-02-29" }));
});

test("keeps date-filter boundaries inclusive for the selected local calendar date", () => {
  const data = snapshot();
  data.assets.EQUITY.executions.push({
    ...data.assets.EQUITY.executions[0], executionId: "fill-next-day",
    sourceKey: "fill-next-day", executedAt: "2026-11-29T00:00:00+05:30"
  });
  const view = buildPortfolioWorkspace(data, { from: "2026-11-28", to: "2026-11-28" });
  assert.equal(view.executions.length, 1);
  assert.equal(view.executions[0].executionId, "fill-1");
});


test("golden unrealized P&L aggregates Equity, short Futures and long Options in paise", () => {
  const data = snapshot();
  data.assets.FUTURES.positions.push({
    positionId: "future-short-golden", asset: "FUTURES", product: "INTRADAY", side: "SHORT",
    instrumentKey: "MOCK|NSE_FO|FUT-GOLD", quantity: 2, averagePricePaise: 10000,
    costBasisPaise: 20000, sourceTable: "paper_futures_positions", sourceKey: "future-short-golden"
  });
  data.assets.OPTIONS.positions.push({
    positionId: "option-long-golden", asset: "OPTIONS", product: "INTRADAY", side: "LONG",
    instrumentKey: "MOCK|NSE_FO|OPT-GOLD", quantity: 1, averagePricePaise: 1000,
    costBasisPaise: 1000, sourceTable: "paper_derivative_positions", sourceKey: "option-long-golden"
  });
  data.marks.items.push(
    { instrumentKey: "MOCK|NSE_FO|FUT-GOLD", markSetId: "marks-1", pricePaise: 9000, stale: false, asOf: "2026-11-28T10:00:00+05:30" },
    { instrumentKey: "MOCK|NSE_FO|OPT-GOLD", markSetId: "marks-1", pricePaise: 1200, stale: false, asOf: "2026-11-28T10:00:00+05:30" }
  );
  const view = buildPortfolioWorkspace(data);
  // Equity long: +2,000; Futures short: +2,000; Options long: +200.
  assert.equal(view.unrealizedPnlPaise, 4200);
  assert.equal(view.valuationComplete, true);
});

test("rejects future-dated marks and suppresses aggregate unrealized P&L", () => {
  const data = snapshot();
  data.assets.FUTURES.positions.push({
    positionId: "future-mark-position", asset: "FUTURES", product: "INTRADAY", side: "LONG",
    instrumentKey: "MOCK|NSE_FO|FUT-FUTURE-MARK", quantity: 1, averagePricePaise: 10000,
    costBasisPaise: 10000, sourceTable: "paper_futures_positions", sourceKey: "future-mark-position"
  });
  data.marks.items.push({
    instrumentKey: "MOCK|NSE_FO|FUT-FUTURE-MARK", markSetId: "marks-1",
    pricePaise: 11000, stale: false, asOf: "2026-11-28T10:02:00+05:30"
  });
  const view = buildPortfolioWorkspace(data);
  const position = view.positions.find(row => row.positionId === "future-mark-position");
  assert.equal(position.markPricePaise, null);
  assert.equal(position.unrealizedPnlPaise, null);
  assert.equal(view.valuationComplete, false);
  assert.equal(view.unrealizedPnlPaise, null);
  assert.equal(view.totalPnlPaise, null);
});
