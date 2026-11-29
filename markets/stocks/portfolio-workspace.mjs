const ASSETS = new Set(["EQUITY", "FUTURES", "OPTIONS"]);
const SIDES = new Set(["BUY", "SELL"]);
const safeInt = value => Number.isSafeInteger(value);
const fail = code => { throw Object.assign(new TypeError(code), { code }); };
const sumSafe = values => values.reduce((sum, value) => {
  const next = sum + value;
  if (!safeInt(next)) fail("PORTFOLIO_TOTAL_OUT_OF_RANGE");
  return next;
}, 0);
const dateMs = value => typeof value === "string" ? Date.parse(value) : NaN;
const isIsoCalendarDate = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

function uniqueRows(rows, idKey, sourceKeys) {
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

function validateMoney(value, code = "INVALID_PORTFOLIO_MONEY") {
  if (!safeInt(value)) fail(code);
  return value;
}

function inRange(date, from, to) {
  const stamp = dateMs(date);
  if (!Number.isFinite(stamp)) return false;
  return (!from || stamp >= Date.parse(from + "T00:00:00.000Z")) &&
    (!to || stamp < Date.parse(to + "T00:00:00.000Z") + 86400000);
}

export function buildPortfolioWorkspace(snapshot, filters = {}) {
  if (!snapshot || snapshot.mode !== "DUMMY" || snapshot.simulationOnly === false ||
      !snapshot.account || !snapshot.assets || !snapshot.marks ||
      typeof snapshot.snapshotId !== "string" || !snapshot.snapshotId ||
      !Number.isSafeInteger(snapshot.snapshotVersion) || snapshot.snapshotVersion < 0) {
    fail("INVALID_PORTFOLIO_SNAPSHOT");
  }
  if (snapshot.ledgerReconciled !== false) fail("UNSUPPORTED_RECONCILIATION_ASSERTION");
  if (filters.asset && !ASSETS.has(filters.asset)) fail("INVALID_PORTFOLIO_ASSET_FILTER");
  for (const key of ["from", "to"]) if (filters[key] && !isIsoCalendarDate(filters[key])) fail("INVALID_PORTFOLIO_DATE_FILTER");
  if (filters.from && filters.to && filters.from > filters.to) fail("INVALID_PORTFOLIO_DATE_RANGE");
  const account = snapshot.account;
  for (const key of ["cashPaise", "reservedCashPaise", "reservedMarginPaise"]) validateMoney(account[key]);
  const availableCashPaise = account.cashPaise - account.reservedCashPaise - account.reservedMarginPaise;
  const blockedCashPaise = account.reservedCashPaise + account.reservedMarginPaise;
  if (!safeInt(availableCashPaise) || !safeInt(blockedCashPaise)) fail("PORTFOLIO_BALANCE_OUT_OF_RANGE");
  const assets = {};
  const allExecutions = [], allOrders = [], allPositions = [], allSettlements = [];
  for (const asset of ASSETS) {
    const source = snapshot.assets[asset];
    if (!source || !source.coverage || !Array.isArray(source.positions) ||
        !Array.isArray(source.orders) || !Array.isArray(source.executions) ||
        !Array.isArray(source.settlements)) fail("MISSING_PORTFOLIO_ASSET_ADAPTER");
    for (const stream of ["executions", "settlements"]) {
      const coverage = source.coverage[stream];
      if (!coverage || typeof coverage.complete !== "boolean" ||
          !["LIFETIME", "PARTIAL", "UNKNOWN"].includes(coverage.scope) ||
          typeof coverage.evidenceRef !== "string" || !coverage.evidenceRef.trim()) fail("INVALID_PORTFOLIO_COVERAGE");
    }
    const executions = uniqueRows(source.executions, "executionId");
    const orders = uniqueRows(source.orders, "orderId");
    const positions = uniqueRows(source.positions, "positionId");
    const settlements = uniqueRows(source.settlements, "settlementId");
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
      if (execution.grossPaise !== execution.quantity * execution.executionPricePaise ||
          !safeInt(execution.grossPaise)) fail("PORTFOLIO_EXECUTION_GROSS_MISMATCH");
      allExecutions.push(execution);
    }
    for (const order of orders) {
      if (order.asset !== asset || !Number.isSafeInteger(order.quantity) || order.quantity < 1 ||
          !Number.isSafeInteger(order.filledQuantity) || order.filledQuantity < 0 ||
          order.filledQuantity > order.quantity) fail("INVALID_PORTFOLIO_ORDER");
      allOrders.push(order);
    }
    for (const position of positions) {
      if (position.asset !== asset || !Number.isSafeInteger(position.quantity) ||
          !Number.isSafeInteger(position.costBasisPaise) || position.costBasisPaise < 0) fail("INVALID_PORTFOLIO_POSITION");
      allPositions.push(position);
    }
    for (const settlement of settlements) {
      if (settlement.asset !== asset || !safeInt(settlement.realizedPnlPaise) ||
          !Number.isFinite(dateMs(settlement.settledAt))) fail("INVALID_PORTFOLIO_SETTLEMENT");
      allSettlements.push(settlement);
    }
    assets[asset] = Object.freeze({ coverage: Object.freeze({ ...source.coverage }),
      executions: Object.freeze(executions), orders: Object.freeze(orders),
      positions: Object.freeze(positions), settlements: Object.freeze(settlements) });
  }
  const executionIds = new Set();
  const sourceIds = new Set();
  for (const row of [...allExecutions, ...allSettlements]) {
    const id = row.executionId || row.settlementId;
    const source = row.sourceTable + "|" + row.sourceKey;
    if (executionIds.has(id) || sourceIds.has(source)) fail("CROSS_ASSET_DUPLICATE_TRADE");
    executionIds.add(id); sourceIds.add(source);
  }
  const selectedExecutions = allExecutions.filter(row =>
    (!filters.asset || row.asset === filters.asset) && inRange(row.executedAt, filters.from, filters.to));
  const selectedSettlements = allSettlements.filter(row =>
    (!filters.asset || row.asset === filters.asset) && inRange(row.settledAt, filters.from, filters.to));
  const realizedPnlPaise = sumSafe([...selectedExecutions.map(x => x.realizedPnlPaise),
    ...selectedSettlements.map(x => x.realizedPnlPaise)]);
  const chargesPaise = sumSafe(selectedExecutions.map(x => x.chargesPaise));
  const markMap = new Map();
  for (const mark of snapshot.marks.items || []) {
    if (!mark || typeof mark.instrumentKey !== "string" || markMap.has(mark.instrumentKey)) fail("DUPLICATE_PORTFOLIO_MARK");
    markMap.set(mark.instrumentKey, mark);
  }
  let unrealizedTotal = 0, valuationComplete = true;
  const positions = allPositions.filter(p => !filters.asset || p.asset === filters.asset).map(position => {
    const mark = markMap.get(position.instrumentKey);
    const valid = mark && mark.markSetId === snapshot.marks.markSetId &&
      Number.isSafeInteger(mark.pricePaise) && mark.pricePaise > 0 &&
      mark.stale === false && Number.isFinite(dateMs(mark.asOf)) &&
      dateMs(mark.asOf) <= dateMs(snapshot.marks.asOf);
    const unrealized = valid && Number.isSafeInteger(position.quantity * (mark.pricePaise - position.averagePricePaise))
      ? position.quantity * (mark.pricePaise - position.averagePricePaise) : null;
    if (unrealized === null) valuationComplete = false;
    else unrealizedTotal += unrealized;
    return Object.freeze({ ...position, markPricePaise: valid ? mark.pricePaise : null,
      unrealizedPnlPaise: unrealized });
  });
  if (!safeInt(unrealizedTotal)) fail("PORTFOLIO_UNREALIZED_OUT_OF_RANGE");
  const lifetimeComplete = Object.values(assets).every(a =>
    a.coverage.executions?.complete === true && a.coverage.executions?.scope === "LIFETIME" &&
    a.coverage.settlements?.complete === true && a.coverage.settlements?.scope === "LIFETIME");
  const holdings = positions.filter(p => p.asset === "EQUITY" && p.product === "DELIVERY" && p.quantity > 0);
  const livePositions = positions.filter(p => p.product === "INTRADAY" || p.asset !== "EQUITY");
  const dayPnl = new Map();
  for (const row of [...selectedExecutions.map(x => ({ date: x.executedAt, pnl: x.realizedPnlPaise })),
    ...selectedSettlements.map(x => ({ date: x.settledAt, pnl: x.realizedPnlPaise }))]) {
    const day = row.date.slice(0, 10); dayPnl.set(day, (dayPnl.get(day) || 0) + row.pnl);
    if (!safeInt(dayPnl.get(day))) fail("PORTFOLIO_DAY_PNL_OUT_OF_RANGE");
  }
  const totalPnlPaise = lifetimeComplete && valuationComplete
    ? sumSafe([realizedPnlPaise, unrealizedTotal]) : null;
  return Object.freeze({
    snapshotId: snapshot.snapshotId, snapshotVersion: snapshot.snapshotVersion,
    asOf: snapshot.asOf, mode: "DUMMY", ledgerReconciled: false,
    snapshotConsistency: snapshot.snapshotConsistency || "unverified",
    account: Object.freeze({ ...account, availableCashPaise, blockedCashPaise }),
    assets: Object.freeze(assets), positions: Object.freeze(positions),
    holdings: Object.freeze(holdings), livePositions: Object.freeze(livePositions),
    orders: Object.freeze(allOrders.filter(x => !filters.asset || x.asset === filters.asset)),
    executions: Object.freeze(selectedExecutions), settlements: Object.freeze(selectedSettlements),
    realizedPnlPaise: lifetimeComplete ? realizedPnlPaise : null,
    observedRealizedPnlPaise: realizedPnlPaise, chargesPaise: lifetimeComplete ? chargesPaise : null,
    observedChargesPaise: chargesPaise,
    unrealizedPnlPaise: valuationComplete ? unrealizedTotal : null,
    totalPnlPaise,
    valuationComplete, lifetimeComplete, dayWiseRealizedPnlPaise: Object.freeze(Object.fromEntries(dayPnl)),
    dateFilter: Object.freeze({ from: filters.from || null, to: filters.to || null, asset: filters.asset || null }),
    diagnostics: Object.freeze(Array.isArray(snapshot.diagnostics) ? [...snapshot.diagnostics] : [])
  });
}

export function exportPortfolioCsv(workspace, section = "executions") {
  if (!workspace || !["executions", "orders", "positions", "holdings"].includes(section)) fail("INVALID_EXPORT_SECTION");
  const rows = workspace[section];
  const columns = section === "executions"
    ? ["executionId", "asset", "orderId", "side", "quantity", "executionPricePaise", "grossPaise", "chargesPaise", "realizedPnlPaise", "executedAt", "sourceTable", "sourceKey"]
    : Object.keys(rows[0] || {});
  const quote = value => '"' + String(value ?? "").replace(/"/g, '""') + '"';
  return [columns.map(quote).join(","), ...rows.map(row => columns.map(key => quote(row[key])).join(","))].join("\r\n");
}
