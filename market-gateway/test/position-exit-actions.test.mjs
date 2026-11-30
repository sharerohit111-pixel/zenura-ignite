import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Live Positions wires authenticated simulated exits for Equity, Options and Futures", async () => {
  const stocks = await readFile(new URL("../../markets/stocks/stocks.js", import.meta.url), "utf8");
  const html = await readFile(new URL("../../markets/stocks/index.html", import.meta.url), "utf8");
  const gateway = await readFile(new URL("../../market-gateway/supabase-server.js", import.meta.url), "utf8");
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
});

test("pending LIMIT order workspaces retain their existing cancellation actions", async () => {
  const equity = await readFile(new URL("../../markets/stocks/order-workspace.js", import.meta.url), "utf8");
  const futures = await readFile(new URL("../../markets/stocks/futures-limit-workspace.js", import.meta.url), "utf8");
  const options = await readFile(new URL("../../markets/stocks/options-limit-workspace.js", import.meta.url), "utf8");
  assert.match(equity, /cancelLimitOrder\(order\.id/);
  assert.match(futures, /\/paper\/futures\/orders\//);
  assert.match(options, /\/paper\/derivative\/limit-orders\//);
});
