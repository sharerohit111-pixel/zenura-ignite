"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");

test("Live Positions wires authenticated simulated exits for Equity, Long Options, Short Options and Futures", () => {
  const stocks = fs.readFileSync(path.join(root, "markets/stocks/stocks.js"), "utf8");
  const html = fs.readFileSync(path.join(root, "markets/stocks/index.html"), "utf8");
  const gateway = fs.readFileSync(path.join(root, "market-gateway/supabase-server.js"), "utf8");
  for (const route of ["/paper/orders", "/paper/derivative/orders", "/paper/derivative/short-market-orders", "/paper/futures/orders"]) {
    assert.ok(stocks.includes("'" + route + "'"), "missing exit route " + route);
  }
  for (const asset of ["EQUITY", "OPTIONS", "SHORT_OPTIONS", "FUTURES"]) {
    assert.ok(stocks.includes("'" + asset + "'"), "missing position adapter " + asset);
  }
  assert.match(stocks, /asset===\x27SHORT_OPTIONS\x27/);
  assert.match(stocks, /product:position\.product\|\|\x27D\x27/);
  assert.match(stocks, /createPositionProtection\(\{\.\.\.p,asset:'EQUITY'/);
  assert.match(stocks, /STOP_LOSS/);
  assert.match(stocks, /TARGET/);
  assert.match(html, /id="derivative-positions"/);
  assert.match(html, /id="futures-positions"/);
  assert.match(gateway, /lotSize:p\.lot_size/);
  assert.match(stocks, /reserved shares are protected from other sells and revalidated at execution/);
});

test("pending LIMIT order workspaces retain their existing cancellation actions", () => {
  const equity = fs.readFileSync(path.join(root, "markets/stocks/order-workspace.js"), "utf8");
  const futures = fs.readFileSync(path.join(root, "markets/stocks/futures-limit-workspace.js"), "utf8");
  const options = fs.readFileSync(path.join(root, "markets/stocks/options-limit-workspace.js"), "utf8");
  assert.match(equity, /cancelLimitOrder\(order\.id/);
  assert.match(futures, /\/paper\/futures\/orders\//);
  assert.match(options, /\/paper\/derivative\/limit-orders\//);
});

test("Short Options fills refresh cash, margin, portfolio, combined P&L and F&O history", () => {
  const stocks = fs.readFileSync(path.join(root, "markets/stocks/stocks.js"), "utf8");
  const terminal = fs.readFileSync(path.join(root, "markets/stocks/option-chain-terminal.js"), "utf8");
  const gateway = fs.readFileSync(path.join(root, "market-gateway/supabase-server.js"), "utf8");
  assert.match(terminal, /zenura:paper-order-settled/);
  assert.match(stocks, /window\.addEventListener\('zenura:paper-order-settled',\(\)=>refreshPaperViews\(\)\)/);
  assert.match(stocks, /refreshPaperViews\(\)\{await Promise\.all\(\[loadPaperAccount\(\)/);
  assert.match(gateway, /availableCashPaise:availablePaperCash\(data\)/);
  assert.match(stocks, /Available '\+\(Number\.isSafeInteger\(data\.availableCashPaise\)\?inrPaise\(data\.availableCashPaise\):'—'\)\+' · Reserved margin '/);
});

test("Short Options exit failures report in the Options status region", () => {
  const stocks = fs.readFileSync(path.join(root, "markets/stocks/stocks.js"), "utf8");
  assert.match(stocks, /\['OPTIONS','SHORT_OPTIONS'\]\.includes\(position\.asset\)\?optionStatus:futuresOrderStatus/);
});


test("F&O order history loading and error states span all eleven columns", () => {
  const stocks = fs.readFileSync(path.join(root, "markets/stocks/stocks.js"), "utf8");
  assert.match(stocks, /tableMessage\(body,11,'Loading F&O order history/);
  assert.match(stocks, /tableMessage\(body,11,error\.message\|\|'Could not load F&O order history/);
});
