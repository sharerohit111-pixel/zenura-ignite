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

const {normalizeCandles,matchesChartRequest}=require("../../markets/stocks/chart-time-utils.js");
test("historical candle normalization rejects future, malformed OHLC and negative volume",()=>{
 const now=1800000000000;
 const rows=[
  [now-60000,100,105,99,103,20],
  [now+5001,103,106,102,105,10],
  [now-30000,100,99,98,99,10],
  [now-20000,100,105,99,103,-1],
  [now-10000,100,105,99,103,0]
 ];
 const bars=normalizeCandles(rows,now);
 assert.deepEqual(bars.map(x=>x.timestamp),[now-60000,now-10000]);
 assert.equal(bars[0].volume,20);
 assert.equal(bars[1].volume,0);
});
test("historical candle normalization accepts legitimate old history and sorts/deduplicates timestamps",()=>{
 const now=1800000000000,old=now-86400000;
 const bars=normalizeCandles([
  [old+60000,101,103,100,102,5],
  [old,100,102,99,101,4],
  [old,100,103,99,102,6]
 ],now);
 assert.deepEqual(bars.map(x=>x.timestamp),[old,old+60000]);
 assert.equal(bars[0].close,102);
 assert.equal(bars[0].volume,6);
});
test("candle normalization rejects invalid clock configuration",()=>{
 assert.deepEqual(normalizeCandles([[1800000000000,1,2,1,2,1]],NaN),[]);
});

test("1-minute and 15-minute candle buckets preserve exact IST boundaries",()=>{
 assert.equal(periodBucket(ist("2026-11-29T09:15:59"),{type:"minute",span:1}),ist("2026-11-29T09:15:00"));
 assert.equal(periodBucket(ist("2026-11-29T09:29:59"),{type:"minute",span:15}),ist("2026-11-29T09:15:00"));
 assert.equal(periodBucket(ist("2026-11-29T09:30:00"),{type:"minute",span:15}),ist("2026-11-29T09:30:00"));
});
test("hourly session anchor remains stable across lunch and afternoon bars",()=>{
 assert.equal(periodBucket(ist("2026-11-29T12:14:59"),{type:"hour",span:1}),ist("2026-11-29T11:15:00"));
 assert.equal(periodBucket(ist("2026-11-29T14:14:59"),{type:"hour",span:1}),ist("2026-11-29T13:15:00"));
});

test("historical response is bound to the exact selected instrument and timeframe generation",()=>{
 const current={instrument:{instrument_key:"NSE_EQ|INE001A01036"},timeframe:"5m",version:9};
 const request={instrumentKey:"NSE_EQ|INE001A01036",timeframe:"5m",version:9};
 assert.equal(matchesChartRequest(request,current),true);
 assert.equal(matchesChartRequest({...request,instrumentKey:"NSE_EQ|INE002A01018"},current),false);
 assert.equal(matchesChartRequest({...request,timeframe:"1m"},current),false);
 assert.equal(matchesChartRequest({...request,version:8},current),false);
 assert.equal(matchesChartRequest(null,current),false);
});
