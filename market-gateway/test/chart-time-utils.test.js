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
test("daily bars begin at IST midnight",()=>assert.equal(periodBucket(ist("2026-11-29T15:30:00"),{type:"day",span:1}),ist("2026-11-29T00:00:00")));
test("weekly bars begin on Monday in IST",()=>assert.equal(periodBucket(ist("2026-11-29T12:00:00"),{type:"week",span:1}),ist("2026-11-23T00:00:00")));
test("monthly bars begin on the first calendar day in IST",()=>assert.equal(periodBucket(ist("2026-11-29T12:00:00"),{type:"month",span:1}),ist("2026-11-01T00:00:00")));
test("fresh quote accepts the freshness boundary and rejects stale/future quotes",()=>{
 const now=1800000000000;
 assert.equal(isFreshQuote({ltp:100,tradeTimeMs:now-15000},now),true);
 assert.equal(isFreshQuote({ltp:100,tradeTimeMs:now-15001},now),false);
 assert.equal(isFreshQuote({ltp:100,tradeTimeMs:now+5001},now),false);
});
test("invalid timestamps and prices fail closed",()=>{
 assert.equal(isFreshQuote({ltp:0,tradeTimeMs:1800000000000},1800000000000),false);
 assert.throws(()=>periodBucket(NaN,{type:"day",span:1}),/INVALID_CHART_TIMESTAMP/);
});

const {normalizeDepth}=require("../../markets/stocks/chart-depth.js");
test("depth uses only fresh full-feed market-level data and sorts best levels",()=>{
 const now=1800000000000,feed={fullFeed:{marketFF:{ltpc:{ltp:100,ltt:String(now)},marketLevel:{bidAskQuote:[
  {bidP:99,bidQ:"10",askP:101,askQ:"12"},{bidP:99.5,bidQ:"20",askP:100.5,askQ:"18"},
  {bidP:98,bidQ:"0",askP:102,askQ:"0"}]}}}};
 const depth=normalizeDepth(feed,now);
 assert.equal(depth.status,"fresh");
 assert.deepEqual(depth.bids,[{price:99.5,quantity:20},{price:99,quantity:10}]);
 assert.deepEqual(depth.asks,[{price:100.5,quantity:18},{price:101,quantity:12}]);
});
test("stale or absent full-feed depth never appears as current",()=>{
 const now=1800000000000;
 assert.equal(normalizeDepth({fullFeed:{marketFF:{ltpc:{ltp:100,ltt:String(now-15001)},marketLevel:{bidAskQuote:[{bidP:99,bidQ:"1"}]}}}},now).status,"stale");
 assert.equal(normalizeDepth({fullFeed:{indexFF:{ltpc:{ltp:100,ltt:String(now)}}}},now).status,"unavailable");
});
