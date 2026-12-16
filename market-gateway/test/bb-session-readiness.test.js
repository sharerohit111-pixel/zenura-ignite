"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {mountLicensedBBMarketRoutes,normalizeBars}=require("../lib/bb-licensed-market-routes");
test("authenticated exchange session is independent of quote and candle authorization",async()=>{
 const handlers={};
 const secret="x".repeat(40);
 const now=Date.parse("2026-12-16T10:30:00+05:30");
 mountLicensedBBMarketRoutes({get:(path,fn)=>handlers[path]=fn},{
  env:{BB_MARKET_SERVICE_KEY:secret},now:()=>now,
  loadSession:async(exchange)=>({exchange,isTradingDay:true,sessionDate:"2026-12-16",openMinute:555,closeMinute:930}),
  fetchProvider:async()=>{throw new Error("Provider must not be called");}
 });
 async function call(name,auth="Bearer "+secret){
  let status=200,body;
  await handlers["/bb/v1/"+name]({get:()=>auth,query:{exchange:"NSE"}},{
   set(){},status(code){status=code;return this;},json(value){body=value;return this;}
  });
  return {status,body};
 }
 assert.equal((await call("session","Bearer invalid")).status,401);
 const session=await call("session");
 assert.equal(session.status,200);
 assert.equal(session.body.open,true);
 assert.equal(session.body.verified,true);
 assert.equal((await call("status")).body.dataAccess,"not_enabled");
 for(const endpoint of ["instruments","candles","quotes"]){
  const response=await call(endpoint);
  assert.equal(response.status,503);
  assert.equal(response.body.code,"licensed_data_access_not_enabled");
 }
});
test("candle normalization orders bars and rejects invalid OHLC",()=>{
 const bars=normalizeBars({data:{candles:[
 ["2026-12-15T09:16:00+05:30",101,103,100,102,10],
 ["2026-12-15T09:15:00+05:30",100,102,99,101,20],
 ["2026-12-15T09:17:00+05:30",100,90,99,102,30]
 ]}});
 assert.equal(bars.length,2);
 assert.ok(bars[0].time<bars[1].time);
 assert.equal(bars[1].close,102);
});
