const ASSETS = new Set(["EQUITY", "FUTURES", "OPTIONS"]);
const SIDES = new Set(["BUY", "SELL"]);
const safeInt = value => Number.isSafeInteger(value);
const fail = code => { throw Object.assign(new TypeError(code), { code }); };
const dateMs = value => typeof value === "string" ? Date.parse(value) : NaN;
const validDateOnly = value => {
  if (typeof value !== "string" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};
const sumSafe = values => values.reduce((sum, value) => {
  const next = sum + value;
  if (!safeInt(next)) fail("PORTFOLIO_TOTAL_OUT_OF_RANGE");
  return next;
}, 0);

function uniqueRows(rows, idKey) {
  if (!Array.isArray(rows)) fail("INVALID_PORTFOLIO_ROWS");
  const ids = new Set(), sources = new Set();
  return rows.map(row => {
    if (!row || typeof row !== "object" || typeof row[idKey] !== "string" || !row[idKey]) fail("INVALID_PORTFOLIO_ROW");
    if (ids.has(row[idKey])) fail("DUPLICATE_PORTFOLIO_ID");
    ids.add(row[idKey]);
    if (typeof row.sourceTable !== "string" || typeof row.sourceKey !== "string" || !row.sourceTable || !row.sourceKey) fail("MISSING_PORTFOLIO_SOURCE");
    const source = row.sourceTable + "|" + row.sourceKey;
    if (sources.has(source)) fail("DUPLICATE_PORTFOLIO_SOURCE");
    sources.add(source);
    return Object.freeze({ ...row });
  });
}
function inRange(date, from, to) {
  const stamp = dateMs(date);
  if (!Number.isFinite(stamp)) return false;
  return (!from || stamp >= Date.parse(from + "T00:00:00.000+05:30")) &&
    (!to || stamp < Date.parse(to + "T00:00:00.000+05:30") + 86400000);
}
function validateCoverage(coverage) {
  if (!coverage || typeof coverage.complete !== "boolean" ||
      !["LIFETIME", "PARTIAL", "UNKNOWN"].includes(coverage.scope) ||
      typeof coverage.evidenceRef !== "string" || !coverage.evidenceRef.trim()) fail("INVALID_PORTFOLIO_COVERAGE");
}

export function buildPortfolioWorkspace(snapshot, filters = {}) {
  if (!snapshot || snapshot.mode !== "DUMMY" || snapshot.simulationOnly !== true ||
      !snapshot.account || !snapshot.assets || !snapshot.marks ||
      typeof snapshot.snapshotId !== "string" || !snapshot.snapshotId ||
      !Number.isSafeInteger(snapshot.snapshotVersion) || snapshot.snapshotVersion < 0) fail("INVALID_PORTFOLIO_SNAPSHOT");
  if (snapshot.ledgerReconciled !== false) fail("UNSUPPORTED_RECONCILIATION_ASSERTION");
  if (filters.asset && !ASSETS.has(filters.asset)) fail("INVALID_PORTFOLIO_ASSET_FILTER");
  for (const key of ["from", "to"]) {
    if (filters[key] && (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(filters[key]) ||
        !Number.isFinite(Date.parse(filters[key] + "T00:00:00Z")))) fail("INVALID_PORTFOLIO_DATE_FILTER");
  }
  if (filters.from && filters.to && filters.from > filters.to) fail("INVALID_PORTFOLIO_DATE_RANGE");

  const account = snapshot.account;
  for (const key of ["cashPaise", "reservedCashPaise", "reservedMarginPaise"]) {
    if (!safeInt(account[key])) fail("INVALID_PORTFOLIO_MONEY");
  }
  const availableCashPaise = account.cashPaise - account.reservedCashPaise - account.reservedMarginPaise;
  const blockedCashPaise = account.reservedCashPaise + account.reservedMarginPaise;
  if (!safeInt(availableCashPaise) || !safeInt(blockedCashPaise)) fail("PORTFOLIO_BALANCE_OUT_OF_RANGE");
  const calculatedMarginDeficitPaise = Math.max(0, blockedCashPaise - account.cashPaise);
  if (!safeInt(calculatedMarginDeficitPaise) || account.marginDeficitPaise !== calculatedMarginDeficitPaise) fail("PORTFOLIO_MARGIN_DEFICIT_MISMATCH");

  const assets = {};
  const allExecutions = [], allOrders = [], allPositions = [], allSettlements = [], allAccountingEvents = [];
  for (const asset of ASSETS) {
    const source = snapshot.assets[asset];
    if (!source || !source.coverage || !Array.isArray(source.positions) ||
        !Array.isArray(source.orders) || !Array.isArray(source.executions) ||
        !Array.isArray(source.settlements) || !Array.isArray(source.accountingEvents)) {
      fail("MISSING_PORTFOLIO_ASSET_ADAPTER");
    }
    for (const stream of ["positions", "orders", "executions", "settlements", "accountingEvents"]) validateCoverage(source.coverage[stream]);
    const executions = uniqueRows(source.executions, "executionId");
    const orders = uniqueRows(source.orders, "orderId");
    const positions = uniqueRows(source.positions, "positionId");
    const settlements = uniqueRows(source.settlements, "settlementId");
    const accountingEvents = uniqueRows(source.accountingEvents, "eventId");

    for (const execution of executions) {
      if (execution.asset !== asset || !SIDES.has(execution.side) ||
          !safeInt(execution.quantity) || execution.quantity < 1 ||
          !safeInt(execution.executionPricePaise) || execution.executionPricePaise < 1 ||
          !safeInt(execution.grossPaise) || execution.grossPaise < 0 ||
          !safeInt(execution.chargesPaise) || execution.chargesPaise < 0 ||
          !safeInt(execution.realizedPnlPaise) ||
          !Number.isFinite(dateMs(execution.executedAt)) || execution.simulationOnly !== true) {
        fail("INVALID_PORTFOLIO_EXECUTION");
      }
      const expectedGross = execution.quantity * execution.executionPricePaise;
      if (!safeInt(expectedGross) || execution.grossPaise !== expectedGross) fail("PORTFOLIO_EXECUTION_GROSS_MISMATCH");
      allExecutions.push(execution);
    }
    for (const order of orders) {
      if (order.asset !== asset || !safeInt(order.quantity) || order.quantity < 1 ||
          !safeInt(order.filledQuantity) || order.filledQuantity < 0 ||
          order.filledQuantity > order.quantity) fail("INVALID_PORTFOLIO_ORDER");
      allOrders.push(order);
    }
    for (const position of positions) {
      if (position.asset !== asset || !safeInt(position.quantity) || position.quantity < 1 ||
          !safeInt(position.averagePricePaise) || position.averagePricePaise < 1 ||
          !safeInt(position.costBasisPaise) || position.costBasisPaise < 0) fail("INVALID_PORTFOLIO_POSITION");
      allPositions.push(position);
    }
    for (const settlement of settlements) {
      if (settlement.asset !== asset || !safeInt(settlement.realizedPnlPaise) ||
          !Number.isFinite(dateMs(settlement.settledAt)) ||
          !safeInt(settlement.chargesPaise || 0)) fail("INVALID_PORTFOLIO_SETTLEMENT");
      allSettlements.push(settlement);
    }
    for (const event of accountingEvents) {
      if (event.asset !== asset || !Number.isFinite(dateMs(event.eventAt)) || event.simulationOnly !== true) {
        fail("INVALID_PORTFOLIO_ACCOUNTING_EVENT");
      }
      if (asset === "FUTURES") {
        if (!["DAILY_MTM", "MARGIN_REFRESH", "EXPIRY_SETTLEMENT", "SIMULATED_SQUARE_OFF"].includes(event.eventType) ||
            !safeInt(event.realizedPnlDeltaPaise) || !safeInt(event.chargesPaise)) fail("INVALID_FUTURES_ACCOUNTING_EVENT");
      } else if (asset === "EQUITY") {
        if (!["TRADE_DEBIT", "TRADE_CREDIT", "RESERVATION_CREATE", "RESERVATION_RELEASE", "RESERVATION_CONSUME", "ADJUSTMENT"].includes(event.eventType) ||
            !safeInt(event.cashDeltaPaise) || !safeInt(event.reservedCashDeltaPaise)) fail("INVALID_EQUITY_ACCOUNTING_EVENT");
      }
      allAccountingEvents.push(event);
    }
    assets[asset] = Object.freeze({
      coverage: Object.freeze({ ...source.coverage }),
      executions: Object.freeze(executions), orders: Object.freeze(orders),
      positions: Object.freeze(positions), settlements: Object.freeze(settlements),
      accountingEvents: Object.freeze(accountingEvents)
    });
  }

  const seenIds = new Set(), seenSources = new Set();
  for (const row of [...allExecutions, ...allSettlements, ...allAccountingEvents]) {
    const id = row.executionId || row.settlementId || row.eventId;
    const source = row.sourceTable + "|" + row.sourceKey;
    if (seenIds.has(id) || seenSources.has(source)) fail("CROSS_ASSET_DUPLICATE_TRADE");
    seenIds.add(id); seenSources.add(source);
  }

  const matches = row => !filters.asset || row.asset === filters.asset;
  const selectedExecutions = allExecutions.filter(row => matches(row) && inRange(row.executedAt, filters.from, filters.to));
  const selectedSettlements = allSettlements.filter(row => matches(row) && inRange(row.settledAt, filters.from, filters.to));
  const selectedAccountingEvents = allAccountingEvents.filter(row => matches(row) && inRange(row.eventAt, filters.from, filters.to));
  const selectedOrders = allOrders.filter(row => matches(row) && inRange(row.createdAt, filters.from, filters.to));
  const futuresPnlEvents = selectedAccountingEvents.filter(row => row.asset === "FUTURES");
  const allFuturesPnlEvents = allAccountingEvents.filter(row => row.asset === "FUTURES");

  // Equity and Futures execution/risk-event realized values are gross; their
  // charges are separate. Options MARKET/LIMIT and expiry-settlement realized
  // values are already net of their recorded charges and must not be deducted twice.
  const netRealizedFor = (executions, settlements, events) => sumSafe([
    ...executions.map(x => x.realizedPnlPaise -
      (x.asset === "EQUITY" || x.asset === "FUTURES" ? x.chargesPaise : 0)),
    ...settlements.map(x => x.realizedPnlPaise),
    ...events.map(x => x.realizedPnlDeltaPaise - x.chargesPaise)
  ]);
  const chargesFor = (executions, settlements, events) => sumSafe([
    ...executions.map(x => x.chargesPaise),
    ...settlements.map(x => x.chargesPaise || 0),
    ...events.map(x => x.chargesPaise)
  ]);
  const periodRealizedPnlPaise = netRealizedFor(selectedExecutions, selectedSettlements, futuresPnlEvents);
  const overallRealizedObservedPaise = netRealizedFor(allExecutions, allSettlements, allFuturesPnlEvents);
  const periodChargesPaise = chargesFor(selectedExecutions, selectedSettlements, futuresPnlEvents);
  const overallChargesObservedPaise = chargesFor(allExecutions, allSettlements, allFuturesPnlEvents);

  const coverageComplete = assetData =>
    assetData.coverage.positions.complete === true && assetData.coverage.positions.scope === "LIFETIME" &&
    assetData.coverage.orders.complete === true && assetData.coverage.orders.scope === "LIFETIME" &&
    assetData.coverage.executions.complete === true && assetData.coverage.executions.scope === "LIFETIME" &&
    assetData.coverage.settlements.complete === true && assetData.coverage.settlements.scope === "LIFETIME" &&
    assetData.coverage.accountingEvents.complete === true && assetData.coverage.accountingEvents.scope === "LIFETIME";
  const lifetimeComplete = Object.values(assets).every(coverageComplete);
  const periodCoverageComplete = Object.entries(assets)
    .filter(([asset]) => !filters.asset || asset === filters.asset)
    .every(([, assetData]) => coverageComplete(assetData));

  const markMap = new Map();
  if (!Array.isArray(snapshot.marks.items)) fail("INVALID_PORTFOLIO_MARKS");
  for (const mark of snapshot.marks.items) {
    if (!mark || typeof mark.instrumentKey !== "string" || markMap.has(mark.instrumentKey)) fail("DUPLICATE_PORTFOLIO_MARK");
    markMap.set(mark.instrumentKey, mark);
  }
  const markSetAsOf = dateMs(snapshot.marks.asOf);
  let unrealizedTotal = 0, valuationComplete = Number.isFinite(markSetAsOf);
  const positions = allPositions.filter(matches).map(position => {
    const mark = markMap.get(position.instrumentKey);
    const valid = !!mark && mark.markSetId === snapshot.marks.markSetId &&
      Number.isSafeInteger(mark.pricePaise) && mark.pricePaise > 0 &&
      mark.stale === false && Number.isFinite(dateMs(mark.asOf)) &&
      dateMs(mark.asOf) <= markSetAsOf && markSetAsOf <= dateMs(snapshot.asOf);
    const signedQuantity = position.asset === "FUTURES" && position.side === "SHORT"
      ? -position.quantity : position.quantity;
    const unrealized = valid ? (mark.pricePaise - position.averagePricePaise) * signedQuantity : null;
    if (unrealized !== null && !safeInt(unrealized)) fail("PORTFOLIO_UNREALIZED_OUT_OF_RANGE");
    if (unrealized === null) valuationComplete = false;
    else unrealizedTotal += unrealized;
    return Object.freeze({ ...position, markPricePaise: valid ? mark.pricePaise : null,
      unrealizedPnlPaise: unrealized });
  });
  if (!safeInt(unrealizedTotal)) fail("PORTFOLIO_UNREALIZED_OUT_OF_RANGE");

  const overallRealizedPnlPaise = lifetimeComplete ? overallRealizedObservedPaise : null;
  const overallChargesPaise = lifetimeComplete ? overallChargesObservedPaise : null;
  const overallTotalPnlPaise = lifetimeComplete && valuationComplete
    ? overallRealizedObservedPaise + unrealizedTotal : null;
  if (overallTotalPnlPaise !== null && !safeInt(overallTotalPnlPaise)) fail("PORTFOLIO_TOTAL_PNL_OUT_OF_RANGE");

  const holdings = positions.filter(p => p.asset === "EQUITY" && p.product === "DELIVERY" && p.quantity > 0);
  const livePositions = positions.filter(p => p.product === "INTRADAY" || p.asset !== "EQUITY");
  const dayPnl = new Map();
  for (const row of [
    ...selectedExecutions.map(x => ({ date: x.executedAt, pnl: x.realizedPnlPaise -
      (x.asset === "EQUITY" || x.asset === "FUTURES" ? x.chargesPaise : 0) })),
    ...selectedSettlements.map(x => ({ date: x.settledAt, pnl: x.realizedPnlPaise })),
    ...futuresPnlEvents.map(x => ({ date: x.eventAt, pnl: x.realizedPnlDeltaPaise - x.chargesPaise }))
  ]) {
    const day = row.date.slice(0, 10);
    const next = (dayPnl.get(day) || 0) + row.pnl;
    if (!safeInt(next)) fail("PORTFOLIO_DAY_PNL_OUT_OF_RANGE");
    dayPnl.set(day, next);
  }

  return Object.freeze({
    snapshotId: snapshot.snapshotId, snapshotVersion: snapshot.snapshotVersion,
    asOf: snapshot.asOf, mode: "DUMMY", ledgerReconciled: false,
    snapshotConsistency: snapshot.snapshotConsistency || "unverified",
    account: Object.freeze({ ...account, availableCashPaise, blockedCashPaise }),
    assets: Object.freeze(assets), positions: Object.freeze(positions),
    holdings: Object.freeze(holdings), livePositions: Object.freeze(livePositions),
    orders: Object.freeze(selectedOrders),
    executions: Object.freeze(selectedExecutions), settlements: Object.freeze(selectedSettlements),
    receipts: Object.freeze([...selectedExecutions, ...selectedSettlements].sort((a,b) =>
      dateMs(a.executedAt || a.settledAt) - dateMs(b.executedAt || b.settledAt))),
    accountingEvents: Object.freeze(selectedAccountingEvents),
    realizedPnlPaise: periodCoverageComplete ? periodRealizedPnlPaise : null,
    observedPeriodRealizedPnlPaise: periodRealizedPnlPaise,
    overallRealizedPnlPaise, observedOverallRealizedPnlPaise: overallRealizedObservedPaise,
    chargesPaise: periodCoverageComplete ? periodChargesPaise : null,
    observedPeriodChargesPaise: periodChargesPaise, overallChargesPaise,
    observedOverallChargesPaise: overallChargesObservedPaise,
    unrealizedPnlPaise: valuationComplete ? unrealizedTotal : null,
    totalPnlPaise: overallTotalPnlPaise,
    pnlSemantics: "net realized P&L (Equity/Futures charges deducted once; Options realized values are already net) + unrealized P&L before estimated exit charges",
    valuationComplete, lifetimeComplete, periodCoverageComplete,
    dayWiseRealizedPnlPaise: Object.freeze(Object.fromEntries(dayPnl)),
    dateFilter: Object.freeze({ from: filters.from || null, to: filters.to || null, asset: filters.asset || null }),
    diagnostics: Object.freeze(Array.isArray(snapshot.diagnostics) ? [...snapshot.diagnostics] : [])
  });
}

export function exportPortfolioCsv(workspace, section = "executions") {
  if (!workspace || !["executions", "orders", "positions", "holdings", "settlements", "accountingEvents", "receipts"].includes(section)) fail("INVALID_EXPORT_SECTION");
  const rows = workspace[section];
  const columns = section === "executions"
    ? ["executionId", "asset", "orderId", "side", "quantity", "executionPricePaise", "grossPaise", "chargesPaise", "realizedPnlPaise", "executedAt", "sourceTable", "sourceKey"]
    : Object.keys(rows[0] || {});
  const quote = value => '"' + String(value ?? "").replace(/"/g, '""') + '"';
  return [columns.map(quote).join(","), ...rows.map(row => columns.map(key => quote(row[key])).join(","))].join("\r\n");
}
