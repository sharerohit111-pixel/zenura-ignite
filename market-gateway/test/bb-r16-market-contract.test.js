
const test=require("node:test"),assert=require("node:assert/strict");
const {normalizeQuoteSnapshot,normalizeBars,candleParams}=require("../lib/bb-licensed-market-routes");
const symbol="NSE_EQ|INE000A01000",now=Date.parse("2026-12-15T10:00:00+05:30");
test("numeric and string millisecond quote times are equivalent",()=>{for(const last_trade_time of [now-1000,String(now-1000),new Date(now-1000).toISOString()]){const q=normalizeQuoteSnapshot({instrument_token:symbol,last_price:125.5,last_trade_time},symbol,now);assert.equal(q.tradeTime,now-1000);assert.equal(q.fresh,true)}});
test("stale snapshots remain distinguishable from fresh quotes",()=>{assert.equal(normalizeQuoteSnapshot({instrument_token:symbol,last_price:125,last_trade_time:now-16000},symbol,now).fresh,false)});
test("invalid price, future timestamp, mismatched symbol and timezone-free timestamp are rejected",()=>{for(const patch of [{last_price:true},{last_price:null},{last_trade_time:now+2000},{last_trade_time:"2026-12-15T10:00:00"},{instrument_token:"OTHER"}])assert.throws(()=>normalizeQuoteSnapshot({instrument_token:symbol,last_price:125,last_trade_time:now,...patch},symbol,now),/verified_quote_unavailable/)});
test("candles reject invalid ranges, sort and deduplicate",()=>{const d=normalizeBars({data:{candles:[["2026-12-15T10:01:00+05:30",100,103,99,102,4],["2026-12-15T10:00:00+05:30",100,103,99,101,2],["2026-12-15T10:00:00+05:30",100,103,99,102,3],["2026-12-15T10:02:00+05:30",100,99,101,102,1]]}});assert.equal(d.length,2);assert.ok(d[0].time<d[1].time);assert.equal(d[0].close,102)});
