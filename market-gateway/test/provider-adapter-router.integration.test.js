"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {MarketDataProviderRouter}=require("../lib/market-data-provider-router");
const {ProviderHealthRegistry}=require("../lib/provider-health-registry");
const {createUpstoxMarketDataAdapter}=require("../lib/provider-market-data-adapters");
const NOW=Date.parse("2026-11-24T04:30:00Z");
process.env.MARKET_DATA_RIGHTS_APPROVED="true";
process.env.MARKET_DATA_RIGHTS_REFERENCE="test-only-provider-rights";
process.env.MARKET_DATA_REGULATORY_APPROVED="true";
process.env.MARKET_DATA_REGULATORY_REFERENCE="test-only-product-clearance";
const args={userId:"user-1",instrumentId:"EQ:NSE:INE002A01018",exchange:"NSE",entitlementReference:"entitlement-upstox"};
function client(){
 const native={instrumentKey:args.instrumentId};
 const entry={instrument_token:native.instrumentKey,last_price:123.45,timestamp:new Date(NOW-200).toISOString(),last_trade_time:String(NOW-300),depth:{buy:[{price:123.4,quantity:10}],sell:[{price:123.5,quantity:12}]}};
 return {
  getHealth:async()=>({healthy:true}),
  getQuote:async()=>({status:"success",data:{"NSE_EQ:RELIANCE":entry}}),
  getCandles:async()=>({status:"success",data:{candles:[[new Date(NOW-60000).toISOString(),123,125,122,124,100]]}}),
  getDepth:async()=>null,
  getInstrumentMaster:async()=>[{instrumentId:args.instrumentId,exchange:"NSE"}],
  normalizeInstrument:x=>x,
  openStream:async()=>({close(){},subscribe(){}}),
 };
}
test("public router hard-blocks Upstox even when caller supplies complete-looking rights claims",async()=>{
 let providerCalls=0;
 const base=client();
 const adapter=createUpstoxMarketDataAdapter({client:{...base,getQuote:async(...args)=>{providerCalls++;return base.getQuote(...args);}},resolveInstrument:async()=>({providerId:"upstox",instrumentKey:"NSE_EQ|INE002A01018",providerInstrumentKey:"NSE_EQ|INE002A01018",providerSymbol:"RELIANCE-EQ",instrumentId:args.instrumentId,exchange:args.exchange,sourceDate:"2026-11-24",sourceSha256:"a".repeat(64)}),now:()=>NOW});
 const router=new MarketDataProviderRouter({
  providers:new Map([["upstox",adapter]]),
  plan:{quote:["upstox"],candles:["upstox"],depth:["upstox"],instrumentMaster:["upstox"],stream:["upstox"]},
  entitlementResolver:async()=>({approved:true,paperTradingAllowed:true,redistributionAllowed:true,reference:"entitlement-upstox",rightsApprovalReference:"written-rights",regulatoryApprovalReference:"counsel-clearance"}),
  healthRegistry:new ProviderHealthRegistry({clock:()=>NOW}),
  rateLimiter:{consume:async()=>({remaining:100})},
  clock:()=>NOW,
 });
 await assert.rejects(router.route("quote",{},args),{code:"market_data_unavailable",status:503});
 assert.equal(providerCalls,0);
});
test("provider-neutral router rejects data until both written approval references exist",async()=>{
 const adapter=createUpstoxMarketDataAdapter({client:client(),resolveInstrument:async()=>({instrumentKey:args.instrumentId}),now:()=>NOW});
 const router=new MarketDataProviderRouter({
  providers:new Map([["upstox",adapter]]),
  plan:{quote:["upstox"],candles:["upstox"],depth:["upstox"],instrumentMaster:["upstox"],stream:["upstox"]},
  entitlementResolver:async()=>({approved:true,paperTradingAllowed:true,redistributionAllowed:true,reference:"entitlement-upstox",rightsApprovalReference:"written-rights"}),
  rateLimiter:{consume:async()=>({remaining:100})},
  clock:()=>NOW,
 });
 await assert.rejects(router.route("quote",{},args),{code:"market_data_unavailable",status:503});
});
