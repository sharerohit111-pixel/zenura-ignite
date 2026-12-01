"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const http=require("node:http");
const express=require("express");
const {randomBytes}=require("node:crypto");
const {encryptUpstoxToken}=require("../lib/upstox-token-crypto");
const {createBrokerRestMarketDataRouter}=require("../lib/broker-rest-market-data-router");

const encryptionKey=randomBytes(32).toString("base64");
const now=Date.parse("2026-12-01T04:00:00Z");
function makeServiceDb(){
 const lookups=[];
 return {
  lookups,
  from(table){
   assert.equal(table,"broker_connections");
   const filters={};
   const query={
    select(){return query;},
    eq(name,value){filters[name]=value;return query;},
    async maybeSingle(){
     lookups.push({...filters});
     const angel=filters.broker_name==="angel_one";
     const token=angel
      ?JSON.stringify({jwtToken:"jwt-user",refreshToken:"refresh-user",feedToken:"feed-user"})
      :"fyers-user-token";
     return {data:{
      connection_status:"connected",
      access_token_ciphertext:encryptUpstoxToken(token,encryptionKey),
      token_expires_at:new Date(now+60000).toISOString(),
      provider_account_ref:angel?"ANGEL-CLIENT-1":"FYERS-CLIENT-1"
     },error:null};
    }
   };
   return query;
  }
 };
}
function listen(app){
 const server=http.createServer(app);
 return new Promise(resolve=>server.listen(0,"127.0.0.1",()=>resolve({
  server,base:"http://127.0.0.1:"+server.address().port
 })));
}
async function close(server){await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}

test("authenticated broker REST routes fetch quotes, depth and candles with only the requesting user's session",async t=>{
 const serviceDb=makeServiceDb(),providerCalls=[];
 const app=express();app.use(express.json());
 app.use(createBrokerRestMarketDataRouter({
  auth:async req=>({user:{id:"user-42"}}),
  serviceDb,encryptionKey,
  env:{
   FYERS_CLIENT_ID:"FYERS-APP-ID",
   ANGEL_ONE_SMARTAPI_KEY:"ANGEL-APP-KEY",
   ANGEL_ONE_CLIENT_LOCAL_IP:"192.0.2.10",
   ANGEL_ONE_CLIENT_PUBLIC_IP:"198.51.100.10",
   ANGEL_ONE_MAC_ADDRESS:"AA:BB:CC:DD:EE:FF"
  },
  fetchProvider:async(url,options)=>{
   providerCalls.push({url:String(url),options});
   return {ok:true,status:200};
  },
  readProviderJson:async()=>({s:"ok",data:{}})
 }));
 const {server,base}=await listen(app);t.after(()=>close(server));

 const fyersQuote=await fetch(base+"/fyers/market-data/quotes?symbol="+encodeURIComponent("NSE:NIFTY50-INDEX"));
 assert.equal(fyersQuote.status,200);
 assert.match(fyersQuote.headers.get("cache-control")||"",/private/);
 assert.match(fyersQuote.headers.get("cache-control")||"",/no-store/);
 assert.deepEqual((await fyersQuote.json()).data,{s:"ok",data:{}});
 assert.match(providerCalls[0].options.headers.Authorization,/^FYERS-APP-ID:fyers-user-token$/);

 const fyersDepth=await fetch(base+"/fyers/market-data/depth?symbol="+encodeURIComponent("NSE:NIFTY50-INDEX"));
 assert.equal(fyersDepth.status,200);
 assert.match(providerCalls[1].url,/\/data\/depth\?/);

 const fyersCandles=await fetch(base+"/fyers/market-data/candles?"+new URLSearchParams({
  symbol:"NSE:NIFTY50-INDEX",resolution:"5",from:"2026-12-01 09:15",to:"2026-12-01 15:30"
 }));
 assert.equal(fyersCandles.status,200);
 assert.match(providerCalls[2].url,/\/data\/history\?/);

 const angelQuote=await fetch(base+"/angel-one/market-data/quotes",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({mode:"FULL",exchangeTokens:{NSE:["99926000"]}})
 });
 assert.equal(angelQuote.status,200);
 assert.equal(providerCalls[3].options.headers.Authorization,"Bearer jwt-user");
 assert.equal(providerCalls[3].options.headers["x-feed-token"],"feed-user");
 assert.equal(providerCalls[3].options.headers["x-client-code"],"ANGEL-CLIENT-1");

 const angelCandles=await fetch(base+"/angel-one/market-data/candles",{
  method:"POST",headers:{"content-type":"application/json"},
  body:JSON.stringify({exchange:"NSE",symbolToken:"99926000",resolution:"5",from:"2026-12-01 09:15",to:"2026-12-01 15:30"})
 });
 assert.equal(angelCandles.status,200);
 assert.match(providerCalls[4].url,/\/historical\/v1\/getCandleData$/);
 assert.deepEqual(serviceDb.lookups.map(x=>x.user_id),Array(5).fill("user-42"));
 assert.deepEqual(serviceDb.lookups.map(x=>x.broker_name),["fyers","fyers","fyers","angel_one","angel_one"]);
});

test("broker REST routes reject invalid provider and invalid candle ranges without upstream requests",async t=>{
 const serviceDb=makeServiceDb();let upstreamCalls=0;
 const app=express();app.use(express.json());
 app.use(createBrokerRestMarketDataRouter({
  auth:async()=>({user:{id:"user-42"}}),serviceDb,encryptionKey,
  env:{FYERS_CLIENT_ID:"FYERS-APP-ID",ANGEL_ONE_SMARTAPI_KEY:"ANGEL-APP-KEY",
   ANGEL_ONE_CLIENT_LOCAL_IP:"192.0.2.10",ANGEL_ONE_CLIENT_PUBLIC_IP:"198.51.100.10",
   ANGEL_ONE_MAC_ADDRESS:"AA:BB:CC:DD:EE:FF"},
  fetchProvider:async()=>{upstreamCalls++;return {ok:true,status:200};},
  readProviderJson:async()=>({})
 }));
 const {server,base}=await listen(app);t.after(()=>close(server));
 const invalidProvider=await fetch(base+"/other/market-data/quotes?symbol=ABC");
 assert.equal(invalidProvider.status,502);
 const invalidRange=await fetch(base+"/fyers/market-data/candles?"+new URLSearchParams({
  symbol:"NSE:ABC",resolution:"5",from:"bad",to:"2026-12-01 15:30"
 }));
 assert.equal(invalidRange.status,400);
 assert.equal(upstreamCalls,0);
});
