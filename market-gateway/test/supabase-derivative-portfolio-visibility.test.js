"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const server=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
const ui=fs.readFileSync(path.join(__dirname,"../../markets/stocks/stocks.js"),"utf8");
test("derivative portfolio uses delayed last-traded marks without relaxing order quote validation",()=>{
  const route=server.slice(server.indexOf('app.get("/paper/derivatives/portfolio"'),server.indexOf('app.get("/watchlist/quotes"'));
  assert.match(route,/normalizePortfolioQuote\(entry,p\.instrumentKey/);
  assert.match(route,/\.neq\("net_quantity",0\)/);
  assert.doesNotMatch(route,/\.gt\("net_quantity",0\)/);
  assert.match(route,/maxAgeMs:7\*24\*60\*60\*1000/);
  assert.doesNotMatch(route,/normalizeProviderQuote\(entry,p\.instrumentKey/);
  assert.match(server,/normalizeProviderQuote\(quote,instrumentKey,\{maxAgeMs:15000\}\)/);
});
test("open derivative positions remain visible when a provider quote is unavailable",()=>{
  const route=server.slice(server.indexOf('app.get("/paper/derivatives/portfolio"'),server.indexOf('app.get("/watchlist/quotes"'));
  assert.match(route,/valuationStatus:stalePositions\?"partial_stale":valuation\.valuationStatus/);
  assert.match(route,/valuationStatus:"stale_or_unavailable"/);
  assert.match(route,/tradingSymbol:instrument\?\.trading_symbol\|\|p\.trading_symbol/);
  assert.match(ui,/positions remain listed for exit when quotes return/);
  assert.doesNotMatch(ui,/body\.querySelectorAll\('tr'\)\.forEach\(tr=>\{if\(!tr\.querySelector\('td\[colspan\]'\)\)tr\.remove\(\);\}\)/);
});

test("futures positions remain listed when market quote retrieval fails after market close",()=>{
  const start=server.indexOf('app.get("/paper/futures/portfolio"');
  const route=server.slice(start,server.indexOf("// Paper Investing routes were retired",start));
  assert.match(route,/userDb\.from\("paper_futures_positions"\)/);
  assert.match(route,/normalizePortfolioQuote\(entry,p\.instrument_key/);
  assert.match(route,/maxAgeMs:7\*24\*60\*60\*1000/);
  assert.match(route,/valuationStatus:"stale_or_unavailable"/);
  assert.match(route,/positions:valued/);
  assert.match(route,/catch\(_\)\{\}/);
});

test("database display metadata survives missing instrument cache and unavailable quotes",()=>{
  const route=server.slice(server.indexOf('app.get("/paper/derivatives/portfolio"'),server.indexOf('app.get("/watchlist/quotes"'));
  assert.match(route,/trading_symbol:p\.trading_symbol\|\|null/);
  assert.match(route,/exchange:p\.exchange\|\|null/);
  assert.match(route,/expiry:p\.expiry\?\?null/);
  assert.match(route,/strike_price:p\.strike_price\?\?null/);
  assert.match(route,/lot_size:p\.lot_size\?\?null/);
  assert.match(route,/tradingSymbol:instrument\?\.trading_symbol\|\|p\.trading_symbol\|\|p\.instrumentKey/);
  assert.match(route,/exchange:instrument\?\.exchange\|\|p\.exchange\|\|null/);
  assert.match(route,/strikePrice:instrument\?\.strike_price\?\?p\.strike_price\?\?null/);
});
