"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomBytes}=require("node:crypto");
const {encryptUpstoxToken}=require("../lib/upstox-token-crypto");
const {createFyersRestMarketDataClient,createAngelOneRestMarketDataClient}=require("../lib/broker-rest-market-data-clients");
const key=randomBytes(32).toString("base64");
const NOW=Date.parse("2026-12-01T04:00:00Z");
function db(broker,token,account="CLIENT1"){
 const box=encryptUpstoxToken(token,key);
 return {from(table){
  assert.equal(table,"broker_connections");
  const filters={};
  const query={select(){return query;},eq(k,v){filters[k]=v;return query;},async maybeSingle(){
   assert.equal(filters.broker_name,broker);
   assert.equal(filters.user_id,"user-1");
   return {data:{connection_status:"connected",access_token_ciphertext:box,token_expires_at:new Date(NOW+60000).toISOString(),provider_account_ref:account},error:null};
  }};
  return query;
 }};
}
function response(payload,status=200){return {ok:status>=200&&status<300,status,payload};}
const readProviderJson=async r=>r.payload;
test("FYERS REST client calls documented quote, depth and candle endpoints with the user's token",async()=>{
 const calls=[];
 const client=createFyersRestMarketDataClient({
  serviceDb:db("fyers","fyers-access"),encryptionKey:key,clientId:"APP-ID",
  now:()=>NOW,readProviderJson,
  fetchProvider:async(url,options)=>{calls.push({url,options});return response({s:"ok",d:[]});}
 });
 await client.getQuote({userId:"user-1",symbol:"NSE:NIFTY50-INDEX"});
 await client.getDepth({userId:"user-1",symbol:"NSE:NIFTY50-INDEX"});
 await client.getCandles({userId:"user-1",symbol:"NSE:NIFTY50-INDEX",resolution:"5",from:"2026-12-01 09:15",to:"2026-12-01 15:30"});
 assert.ok(calls[0].url.includes("/data/quotes?"));
 assert.equal(new URL(calls[0].url).searchParams.get("symbols"),"NSE:NIFTY50-INDEX");
 assert.ok(calls[1].url.includes("/data/depth?"));
 assert.equal(new URL(calls[1].url).searchParams.get("ohlcv_flag"),"1");
 assert.ok(calls[2].url.includes("/data/history?"));
 assert.equal(new URL(calls[2].url).searchParams.get("resolution"),"5");
 for(const call of calls)assert.equal(call.options.headers.Authorization,"APP-ID:fyers-access");
});
test("Angel One REST client calls SmartAPI quote and historical candle endpoints with the user's session",async()=>{
 const calls=[];
 const client=createAngelOneRestMarketDataClient({
  serviceDb:db("angel_one",JSON.stringify({jwtToken:"jwt-user",refreshToken:"refresh",feedToken:"feed-user"})),
  encryptionKey:key,apiKey:"app-key",clientLocalIp:"192.0.2.1",clientPublicIp:"198.51.100.2",
  macAddress:"AA:BB:CC:DD:EE:FF",now:()=>NOW,readProviderJson,
  fetchProvider:async(url,options)=>{calls.push({url,options});return response({status:true,data:{fetched:[]}});}
 });
 await client.getQuote({userId:"user-1",mode:"FULL",exchangeTokens:{NSE:["99926000"]}});
 await client.getCandles({userId:"user-1",exchange:"NSE",symbolToken:"99926000",resolution:"5",from:"2026-12-01 09:15",to:"2026-12-01 15:30"});
 assert.ok(calls[0].url.includes("/market/v1/quote/"));
 assert.deepEqual(JSON.parse(calls[0].options.body),{mode:"FULL",exchangeTokens:{NSE:["99926000"]}});
 assert.ok(calls[1].url.includes("/historical/v1/getCandleData"));
 assert.equal(JSON.parse(calls[1].options.body).interval,"FIVE_MINUTE");
 assert.equal(calls[0].options.headers.Authorization,"Bearer jwt-user");
 assert.equal(calls[0].options.headers["x-feed-token"],"feed-user");
 assert.equal(calls[0].options.headers["x-client-code"],"CLIENT1");
});
test("REST clients reject malformed ranges and do not call the provider",async()=>{
 let calls=0;
 const fyers=createFyersRestMarketDataClient({serviceDb:db("fyers","token"),encryptionKey:key,clientId:"APP",now:()=>NOW,readProviderJson,fetchProvider:async()=>{calls++;return response({});}});
 await assert.rejects(fyers.getCandles({userId:"user-1",symbol:"NSE:NIFTY50-INDEX",resolution:"5",from:"bad",to:"2026-12-01 15:30"}));
 const angel=createAngelOneRestMarketDataClient({serviceDb:db("angel_one",JSON.stringify({jwtToken:"jwt",feedToken:"feed"})),encryptionKey:key,apiKey:"key",clientLocalIp:"192.0.2.1",clientPublicIp:"198.51.100.2",macAddress:"AA:BB:CC:DD:EE:FF",now:()=>NOW,readProviderJson,fetchProvider:async()=>{calls++;return response({});}});
 await assert.rejects(angel.getCandles({userId:"user-1",exchange:"NSE",symbolToken:"99926000",resolution:"2",from:"2026-12-01 15:30",to:"2026-12-01 09:15"}));
 assert.equal(calls,0);
});
