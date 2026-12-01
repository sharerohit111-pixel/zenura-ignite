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
  assert.match(route,/let openMarginPaise=0/);
});


test("Short Options idempotency replays before instrument-master refresh, session and broker provider calls",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  assert.ok(start>=0&&end>start);
  const route=gateway.slice(start,end);
  const priorLookup=route.indexOf('.from("paper_short_option_orders")');
  const replayFingerprint=route.indexOf("makeOrderFingerprint({instrumentKey,side,quantity:prior.quantity,product:fingerprintProduct})");
  const instrumentRefresh=route.indexOf("ensureInstrumentCacheAvailable()");
  const metadata=route.indexOf("validateDerivativeContract(instrument");
  const session=route.indexOf("loadVerifiedExchangeSession");
  const token=route.indexOf("getUpstoxAccessToken(user.id)");
  assert.ok(priorLookup>=0&&replayFingerprint>priorLookup&&instrumentRefresh>replayFingerprint
    &&metadata>instrumentRefresh&&session>metadata&&token>session,
    "idempotency replay must complete before instrument refresh, exchange session and broker calls");
  assert.match(route,/prior\.request_fingerprint!==replayFingerprint/);
  assert.match(route,/prior\.instrument_key!==instrumentKey\|\|prior\.side!==side\|\|prior\.lots!==lots/);
});

test("Short Options BUY close does not request opening margin; SELL open requires it before atomic settlement",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  const route=gateway.slice(start,end);
  const margin=route.indexOf('if(side==="SELL")');
  const settlement=route.indexOf('serviceDb.rpc("execute_paper_short_option_market_order"');
  assert.ok(margin>=0&&settlement>margin);
  assert.match(route,/let openMarginPaise=0/);
  assert.match(route,/if\(!Number\.isSafeInteger\(openMarginPaise\)\|\|openMarginPaise<1\)/);
  assert.match(route,/p_open_margin_paise:openMarginPaise/);
  assert.match(route,/p_quote_timestamp_ms:normalized\.tradeTimeMs/);
  assert.match(route,/normalized\.tradeTimeMs>nowMs/);
});

test("Short Options idempotent replay returns the same accounting fields as a settled order",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  const route=gateway.slice(start,end);
  const replay=route.slice(route.indexOf("if(prior){"),route.indexOf("const session=",route.indexOf("if(prior){")));
  for(const field of ["grossPaise:prior.gross_paise","chargesPaise:prior.charges_paise",
    "cashDeltaPaise:prior.cash_delta_paise","marginAddedPaise:prior.margin_added_paise",
    "marginReleasedPaise:prior.margin_released_paise","realizedPnlPaise:prior.realized_pnl_paise",
    "quoteTimestampMs:prior.quote_timestamp_ms","idempotentReplay:true","simulationOnly:true"])
    assert.ok(replay.includes(field), "replay response must include "+field);
});

test("Short Options gateway response maps the SQL settlement and replay contract",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const migration=fs.readFileSync(path.join(__dirname,"../../supabase/migrations/20261130110000_paper_short_option_ledger_market_settlement.sql"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  const route=gateway.slice(start,end);
  for(const field of ["settled.cash_paise","settled.reserved_margin_paise",
    "settled.order_realized_pnl_paise","order.gross_paise","order.cash_delta_paise",
    "order.margin_added_paise","order.margin_released_paise"])
    assert.ok(route.includes(field), "gateway must map SQL field "+field);
  assert.match(migration,/jsonb_build_object\('order',to_jsonb\(v_existing\),'cash_paise',v_account\.cash_paise/);
  assert.match(migration,/jsonb_build_object\('order',v_order,'cash_paise',v_new_cash/);
  assert.match(migration,/'order_realized_pnl_paise',v_realized/);
});

test("Short Options MARKET endpoint remains paper-only and excludes LIMIT/protective execution",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  const route=gateway.slice(start,end);
  assert.match(route,/simulationOnly:true/);
  assert.doesNotMatch(route,/fetch\(["']https:\/\/api\.upstox\.com\/v2\/order/);
  assert.doesNotMatch(route,/PAPER_.*WORKER_ENABLED/);
});


test("Short Options stale or future provider quotes are rejected before account lookup and SQL settlement",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  const route=gateway.slice(start,end);
  const staleGuard=route.indexOf('if(nowMs-normalized.tradeTimeMs>15000||normalized.tradeTimeMs>nowMs)');
  const accountRead=route.indexOf('.from("paper_accounts")');
  const settle=route.indexOf('serviceDb.rpc("execute_paper_short_option_market_order"');
  assert.ok(staleGuard>=0&&accountRead>staleGuard&&settle>accountRead,
    "stale/future quote guard must run before account read and settlement");
  assert.match(route,/Provider quote became stale before settlement/);
});

test("Short Options SQL settlement errors are converted to failure responses, never a filled response",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  const route=gateway.slice(start,end);
  const rpcError=route.indexOf("if(result.error)throw Object.assign");
  const successResponse=route.indexOf('status(settled.idempotent_replay?200:201)');
  const catchBlock=route.indexOf("catch(error)",successResponse);
  assert.ok(rpcError>=0&&successResponse>rpcError&&catchBlock>successResponse,
    "RPC errors must be checked before success serialization and handled by the route catch");
  assert.match(route,/result\.error\.message\|\|"Short Options settlement was rejected\."/);
  assert.match(route,/status:\["22023","22003","23514","23505","P0002"\]\.includes\(result\.error\.code\)\?409:503/);
});


test("Short Options rejects an idempotency-key collision before session, rate-limit or provider work",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  const route=gateway.slice(start,end);
  const collision=route.indexOf('prior.order_id!==orderId||prior.request_fingerprint!==replayFingerprint');
  const conflict=route.indexOf('status(409)',collision);
  const session=route.indexOf('loadVerifiedExchangeSession');
  const rate=route.indexOf('consume_paper_margin_preview_slot');
  const quote=route.indexOf('getQuote(token,instrumentKey)');
  assert.ok(collision>=0&&conflict>collision&&session>conflict&&rate>session&&quote>rate,
    "a mismatched replay key must stop before any external execution dependencies");
});

test("Short Options opening margin is requested only after fresh authenticated quote normalization",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  const route=gateway.slice(start,end);
  const quote=route.indexOf('const {quote}=await getQuote(token,instrumentKey)');
  const normalized=route.indexOf('const normalized=normalizeProviderQuote(quote,instrumentKey,{maxAgeMs:15000})');
  const margin=route.indexOf('fetchProvider("https://api.upstox.com/v2/charges/margin"');
  const settle=route.indexOf('serviceDb.rpc("execute_paper_short_option_market_order"');
  assert.ok(quote>=0&&normalized>quote&&margin>normalized&&settle>margin);
  assert.match(route,/transaction_type:"SELL",price:normalized\.pricePaise\/100/);
});

test("Short Options route requires authenticated identity and returns private no-store order responses",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  const route=gateway.slice(start,end);
  assert.ok(route.indexOf('const {user,userDb}=await auth(req)')>=0);
  assert.match(route,/res\.set\("Cache-Control","private, no-store"\)\.json\(/);
  assert.match(route,/res\.set\("Cache-Control","private, no-store"\)\.status\(settled\.idempotent_replay\?200:201\)\.json\(/);
  assert.ok(route.includes('catch(error){sendError(res,error,"Short Options MARKET order could not be completed.");}'));
});


test("Short Options SQL permits SELL-to-open only with positive margin and BUY-to-close only within short quantity",()=>{
  const migration=fs.readFileSync(path.join(__dirname,"../../supabase/migrations/20261130110000_paper_short_option_ledger_market_settlement.sql"),"utf8");
  assert.match(migration,/if p_side='SELL' then[\s\S]*?if p_open_margin_paise<=0 then[\s\S]*?v_margin_add:=p_open_margin_paise/);
  assert.match(migration,/if not v_has_position or v_quantity>v_old_qty then[\s\S]*?BUY-to-close quantity exceeds the existing short CE\/PE position/);
  assert.match(migration,/v_cash_delta:=v_gross-p_charges_paise/);
  assert.match(migration,/v_cash_delta:=\-\(v_gross\+p_charges_paise\)/);
  assert.match(migration,/if v_new_qty=0 then[\s\S]*?delete from public\.paper_short_option_positions/);
});

test("Short Options SQL serializes account balances, enforces RLS, and exposes settlement only to service role",()=>{
  const migration=fs.readFileSync(path.join(__dirname,"../../supabase/migrations/20261130110000_paper_short_option_ledger_market_settlement.sql"),"utf8");
  assert.match(migration,/from public\.paper_accounts where user_id=p_user_id for update/);
  assert.match(migration,/alter table public\.paper_short_option_positions enable row level security/);
  assert.match(migration,/alter table public\.paper_short_option_orders enable row level security/);
  assert.match(migration,/grant select on public\.paper_short_option_positions,public\.paper_short_option_orders to authenticated/);
  assert.match(migration,/revoke all on function public\.execute_paper_short_option_market_order\([\s\S]*?\) from public,anon,authenticated/);
  assert.match(migration,/\) to service_role/);
  assert.match(migration,/simulation_only boolean not null default true check \(simulation_only is true\)/);
});


test("Short Options persists and enforces one Intraday/Delivery product per open contract",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const migration=fs.readFileSync(path.join(__dirname,"../../supabase/migrations/20261130170000_paper_short_option_product_binding.sql"),"utf8");
  const start=gateway.indexOf('app.post("/paper/derivative/short-market-orders"');
  const end=gateway.indexOf('app.post("/paper/derivative/limit-orders"',start);
  const route=gateway.slice(start,end);
  assert.match(route,/p_now_ms:nowMs,p_product:product/);
  assert.match(route,/product:prior\.product\?\?"D"/);
  assert.match(route,/side,product,quantity:contract\.quantity/);
  assert.match(migration,/paper_short_option_positions[\s\S]*?add column if not exists product text not null default 'D'/);
  assert.match(migration,/paper_short_option_orders[\s\S]*?add column if not exists product text not null default 'D'/);
  assert.match(migration,/v_position_product<>p_product/);
  assert.match(migration,/v_order_product<>p_product/);
  assert.ok(migration.indexOf("select product into v_order_product")<migration.indexOf("select product into v_position_product"),"historical idempotent order product must be checked before current position product");
  assert.match(migration,/if not v_has_order then[\s\S]*?update public\.paper_short_option_positions/);
  assert.match(migration,/set product=p_product[\s\S]*?where user_id=p_user_id and instrument_key=p_instrument_key/);
  assert.match(migration,/set product=p_product[\s\S]*?where user_id=p_user_id and idempotency_key=p_idempotency_key/);
  assert.match(migration,/revoke all on function public\.execute_paper_short_option_market_order\([\s\S]*?bigint,text\s*\)[\s\S]*?from public,anon,authenticated/);
});
