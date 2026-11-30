"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");

test("Short Options MARKET route is authenticated and settles only from server-derived quote, margin and charges",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  assert.match(gateway,/app\.post\("\/paper\/derivative\/short-market-orders"/);
  assert.match(gateway,/const \{user,userDb\}=await auth\(req\)/);
  assert.match(gateway,/getUpstoxAccessToken\(user\.id\)/);
  assert.match(gateway,/getQuote\(token,instrumentKey\)/);
  assert.match(gateway,/normalizeProviderQuote\(quote,instrumentKey/);
  assert.match(gateway,/normalizeUpstoxMarginResponse\(marginPayload,instrumentKey\)/);
  assert.match(gateway,/calculateLongOptionTradeCharges\(/);
  assert.match(gateway,/serviceDb\.rpc\("execute_paper_short_option_market_order"/);
  assert.match(gateway,/loadVerifiedExchangeSession\(serviceDb,instrument\.exchange/);
  assert.match(gateway,/p_execution_price_paise:normalized\.pricePaise/);
  assert.match(gateway,/p_open_margin_paise:openMarginPaise/);
  assert.match(gateway,/p_charges_paise:charges\.totalChargesPaise/);
  assert.match(gateway,/simulationOnly:true/);
});

test("Short Options MARKET route never trusts client-supplied execution price or margin",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  assert.ok(start>=0&&end>start);
  const route=gateway.slice(start,end);
  assert.doesNotMatch(route,/req\.body\?\.(price|price_paise|margin|margin_paise)/);
  assert.match(route,/if\(side==="SELL"\)[\s\S]*?requiredMarginPaise/);
  assert.match(route,/if\(side==="BUY"\)[\s\S]*?openMarginPaise=0/);
});
