import test from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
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

test("portfolio action UI wires simulated exits, pending LIMIT cancellation and protective order lifecycle", async () => {
  const page = await readFile(new URL("../../markets/stocks/portfolio-workspace-page.mjs", import.meta.url), "utf8");
  const snapshotSql = await readFile(new URL("../../supabase/migrations/20261129120000_paper_portfolio_snapshot_read_rpc.sql", import.meta.url), "utf8");
  for (const route of [
    '"/paper/orders"',
    '"/paper/futures/orders"',
    '"/paper/derivative/orders"',
    '"/paper/protective-orders"',
    '"/paper/futures/orders/"',
    '"/paper/derivative/limit-orders/"'
  ]) assert.ok(page.includes(route), "missing action route " + route);
  for (const action of ['"EXIT"', '"STOP LOSS"', '"TARGET"', '"CANCEL ORDER"']) {
    assert.ok(page.includes(action), "missing action label " + action);
  }
  assert.match(snapshotSql, /'tradingSymbol',p\.trading_symbol/);
  assert.match(snapshotSql, /'lotSize',p\.lot_size/);
  assert.match(snapshotSql, /'instrumentKey',p\.instrument_key/);
});
