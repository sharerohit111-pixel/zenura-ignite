"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {periodBucket,isFreshQuote}=require("../../markets/stocks/chart-time-utils.js");
const ist=s=>Date.parse(s+"+05:30");
test("intraday 5-minute buckets align to IST wall-clock",()=>{
  assert.equal(periodBucket(ist("2026-11-29T09:19:59"),{type:"minute",span:5}),ist("2026-11-29T09:15:00"));
  assert.equal(periodBucket(ist("2026-11-29T09:20:00"),{type:"minute",span:5}),ist("2026-11-29T09:20:00"));
});
test("hourly bars align to the 09:15 IST market session",()=>{
  assert.equal(periodBucket(ist("2026-11-29T10:14:59"),{type:"hour",span:1}),ist("2026-11-29T09:15:00"));
  assert.equal(periodBucket(ist("2026-11-29T10:15:00"),{type:"hour",span:1}),ist("2026-11-29T10:15:00"));
});
test("daily bars begin at IST midnight",()=>{
  assert.equal(periodBucket(ist("2026-11-29T15:30:00"),{type:"day",span:1}),ist("2026-11-29T00:00:00"));
});
test("weekly bars begin on Monday in IST",()=>{
  assert.equal(periodBucket(ist("2026-11-29T12:00:00"),{type:"week",span:1}),ist("2026-11-23T00:00:00"));
});
test("monthly bars begin on the first calendar day in IST",()=>{
  assert.equal(periodBucket(ist("2026-11-29T12:00:00"),{type:"month",span:1}),ist("2026-11-01T00:00:00"));
});
test("fresh quote accepts the freshness boundary and rejects stale/future quotes",()=>{
  const now=1_800_000_000_000;
  assert.equal(isFreshQuote({ltp:100,tradeTimeMs:now-15000},now),true);
  assert.equal(isFreshQuote({ltp:100,tradeTimeMs:now-15001},now),false);
  assert.equal(isFreshQuote({ltp:100,tradeTimeMs:now+5001},now),false);
});
test("invalid timestamps and prices fail closed",()=>{
  assert.equal(isFreshQuote({ltp:0,tradeTimeMs:1_800_000_000_000},1_800_000_000_000),false);
  assert.throws(()=>periodBucket(NaN,{type:"day",span:1}),/INVALID_CHART_TIMESTAMP/);
});
