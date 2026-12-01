"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");

test("Live Positions wires authenticated simulated exits for Equity, Options and Futures", () => {
  const stocks = fs.readFileSync(path.join(root, "markets/stocks/stocks.js"), "utf8");
  const html = fs.readFileSync(path.join(root, "markets/stocks/index.html"), "utf8");
  const gateway = fs.readFileSync(path.join(root, "market-gateway/supabase-server.js"), "utf8");
  for (const route of ["/paper/orders", "/paper/derivative/orders", "/paper/futures/orders"]) {
    assert.ok(stocks.includes("'" + route + "'"), "missing exit route " + route);
  }
  for (const asset of ["EQUITY", "OPTIONS", "FUTURES"]) {
    assert.ok(stocks.includes("asset:'" + asset + "'"), "missing position adapter " + asset);
  }
  assert.match(stocks, /createPositionProtection\(\{\.\.\.p,asset:'EQUITY'/);
  assert.match(stocks, /STOP_LOSS/);
  assert.match(stocks, /TARGET/);
  assert.match(html, /id="derivative-positions"/);
  assert.match(html, /id="futures-positions"/);
  assert.match(gateway, /lotSize:p\.lot_size/);
  assert.match(stocks, /reserved shares are protected from other sells and revalidated at execution/);
});

test("position exit ticket supports editable partial MARKET and LIMIT orders", () => {
  const stocks = fs.readFileSync(path.join(root, "markets/stocks/stocks.js"), "utf8");
  assert.match(stocks, /ensurePositionExitDialog/);
  assert.match(stocks, /position-exit-quantity/);
  assert.match(stocks, /position-exit-type/);
  assert.match(stocks, /orderType==='LIMIT'/);
  assert.match(stocks, /limit_price_paise/);
  assert.match(stocks, /quantity%lotSize!==0/);
  for (const asset of ["EQUITY", "OPTIONS", "FUTURES"]) {
    assert.ok(stocks.includes("asset:'" + asset + "'"), "missing exit ticket adapter " + asset);
  }
});

test("pending LIMIT order workspaces retain their existing cancellation actions", () => {
  const equity = fs.readFileSync(path.join(root, "markets/stocks/order-workspace.js"), "utf8");
  const futures = fs.readFileSync(path.join(root, "markets/stocks/futures-limit-workspace.js"), "utf8");
  const options = fs.readFileSync(path.join(root, "markets/stocks/options-limit-workspace.js"), "utf8");
  assert.match(equity, /cancelLimitOrder\(order\.id/);
  assert.match(futures, /\/paper\/futures\/orders\//);
  assert.match(options, /\/paper\/derivative\/limit-orders\//);
});
