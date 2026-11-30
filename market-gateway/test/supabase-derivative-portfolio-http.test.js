"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const http=require("node:http");
const Module=require("node:module");
const USER_ID="11111111-2222-4333-8444-555555555555";
const ACCESS_TOKEN="isolated-http-test-token";
const POSITION={user_id:USER_ID,instrument_key:"NSE_FO|NIFTY26DEC25000CE",trading_symbol:"NIFTY 26 DEC 25000 CE",instrument_type:"CE",net_quantity:-25,average_price_paise:5000,cost_basis_paise:125000,exchange:"NSE",expiry:"2026-12-31",strike_price:25000,lot_size:25};
function queryBuilder(table){
 const q={select(){return q;},eq(){return q;},neq(){return q;},
  maybeSingle(){return Promise.resolve({data:table==="paper_accounts"?{cash_paise:100000000,realized_pnl_paise:0}:null,error:null});},
  then(resolve,reject){return Promise.resolve({data:table==="paper_derivative_positions"?[POSITION]:[],error:null}).then(resolve,reject);}};
 return q;
}
test("GET /paper/derivatives/portfolio preserves open positions without broker quotes",async()=>{
 const originalLoad=Module._load,originalFetch=global.fetch,originalEnv={...process.env};
 let server;
 Object.assign(process.env,{
  SUPABASE_URL:"https://isolated-test.supabase.co",
  SUPABASE_PUBLISHABLE_KEY:"sb_publishable_isolated_test",
  SUPABASE_SERVICE_ROLE_KEY:"isolated-service-role-placeholder",
  UPSTOX_TOKEN_ENCRYPTION_KEY:"11".repeat(32),
  UPSTOX_CLIENT_ID:"isolated-client",UPSTOX_CLIENT_SECRET:"isolated-secret",
  UPSTOX_REDIRECT_URI:"https://gateway.example.test/upstox/oauth/callback",
  ZENURA_APP_REDIRECT_URI:"https://app.example.test/markets/stocks/",
  ALLOWED_ORIGINS:"https://app.example.test"
 });
 Module._load=function(request,parent,isMain){
  if(request==="@supabase/supabase-js")return {createClient(_url,key){
   return {auth:{async getUser(token){return token===ACCESS_TOKEN?{data:{user:{id:USER_ID,email:"isolated@example.test"}},error:null}:{data:{user:null},error:{message:"invalid token"}};}},
    from(table){return queryBuilder(table);},rpc:async()=>({data:null,error:null})};
  }};
  return originalLoad.call(this,request,parent,isMain);
 };
 global.fetch=async()=>{throw new Error("network access blocked by isolated test");};
 try{
  const {app}=require("../supabase-server");
  server=app.listen(0);await new Promise(resolve=>server.once("listening",resolve));
  const response=await new Promise((resolve,reject)=>{
   const req=http.get({hostname:"127.0.0.1",port:server.address().port,path:"/paper/derivatives/portfolio",headers:{Authorization:"Bearer "+ACCESS_TOKEN}},res=>{
    let body="";res.setEncoding("utf8");res.on("data",c=>body+=c);res.on("end",()=>{try{resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(body)});}catch(e){reject(e);}});
   });req.on("error",reject);
  });
  assert.equal(response.status,200,JSON.stringify(response.body));
  assert.equal(response.headers["cache-control"],"private, no-store");
  assert.equal(response.body.positions.length,1);
  assert.equal(response.body.positions[0].instrumentKey,POSITION.instrument_key);
  assert.equal(response.body.positions[0].tradingSymbol,POSITION.instrument_key);
  assert.equal(response.body.positions[0].netQuantity,-25);
  assert.equal(response.body.positions[0].valuationStatus,"stale_or_unavailable");
  assert.equal(response.body.positions[0].marketPricePaise,null);
  assert.equal(response.body.unrealizedPnlPaise,null);
  assert.equal(response.body.stalePositions,1);
  assert.equal(response.body.simulationOnly,true);
 }finally{
  if(server)await new Promise(resolve=>server.close(resolve));
  Module._load=originalLoad;global.fetch=originalFetch;
  for(const key of Object.keys(process.env))if(!(key in originalEnv))delete process.env[key];
  for(const [key,value] of Object.entries(originalEnv))process.env[key]=value;
  try{delete require.cache[require.resolve("../supabase-server")];}catch{}
 }
});
