"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");

const source=fs.readFileSync(path.join(__dirname,"..","supabase-server.js"),"utf8");
const start=source.indexOf('app.get("/candles",async(req,res)=>{');
const end=source.indexOf('app.get("/option-contracts"',start);
assert.ok(start>=0&&end>start,"Supabase-backed gateway must define GET /candles before option-contract routes");
const route=source.slice(start,end);

test("active Supabase GET /candles routes today's intraday intervals to Upstox intraday endpoint",()=>{
  assert.match(route,/todayIst/);
  assert.match(route,/toDate===todayIst/);
  assert.match(route,/historical-candle\/intraday\//);
  assert.match(route,/encodeURIComponent\(instrumentKey\).*unit.*interval/);
});

test("active Supabase GET /candles keeps completed dates on historical endpoint",()=>{
  assert.match(route,/historical-candle\//);
  assert.match(route,/encodeURIComponent\(toDate\)/);
});

test("active Supabase GET /candles joins older historical candles before today's intraday candles",()=>{
  assert.match(route,/fromDate&&fromDate<todayIst/);
  assert.match(route,/historicalCandles=Array\.isArray\(historicalPayload\?\.data\?\.candles\)/);
  assert.match(route,/intradayCandles=Array\.isArray\(intradayPayload\?\.data\?\.candles\)/);
  assert.match(route,/candles:\[\.\.\.historicalCandles,\.\.\.intradayCandles\]/);
});

test("active Supabase GET /candles propagates upstream failures through the gateway error handler",()=>{
  assert.match(route,/if\(!intradayResponse\.ok\)throw upstoxHttpError/);
  assert.match(route,/if\(!historicalResponse\.ok\)throw upstoxHttpError/);
  assert.match(route,/if\(!upstream\.ok\)throw upstoxHttpError/);
  assert.match(route,/catch\(error\)\{sendError\(res,error,"Historical candles could not be loaded\."\);\}/);
});
