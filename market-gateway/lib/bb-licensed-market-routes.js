"use strict";
const crypto=require("node:crypto");
const {marketDataRightsApproval}=require("./market-data-rights-gate");
const {configuredSymbols}=require("./bb-shared-feed");
const KEY=/^(?:NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX|NSE_FO|BSE_FO)\|[A-Za-z0-9 ._-]{1,80}$/;
const RES={"1m":["minutes",1,31],"5m":["minutes",5,31],"15m":["minutes",15,31],"1h":["hours",1,92],"1D":["days",1,365],"1W":["weeks",1,3650],"1M":["months",1,3650]};
const CATEGORIES={equity:{segments:"EQ"},indices:{segments:"INDEX"},futures:{segments:"FO",instrument_types:"FUT"},options:{segments:"FO",instrument_types:"CE,PE"}};
function error(status,code){return Object.assign(new Error(code),{status,code});}
function credentialMatches(value,secret){
 if(typeof value!=="string"||typeof secret!=="string"||secret.length<32||value.length>512)return false;
 const hash=x=>crypto.createHash("sha256").update(x).digest();
 return crypto.timingSafeEqual(hash(value),hash("Bearer "+secret));
}
function date(value){
 if(typeof value!=="string")throw error(400,"invalid_date");
 if(/^\d{10}$/.test(value))value=new Date(Number(value)*1000).toISOString().slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value+"T00:00:00Z").toISOString().slice(0,10)!==value)throw error(400,"invalid_date");
 return value;
}
function candleParams(q){
 const symbol=q.symbol,resolution=q.resolution,p=RES[resolution];
 if(typeof symbol!=="string"||!KEY.test(symbol)||!p)throw error(400,"invalid_instrument_or_resolution");
 const from=date(q.from),to=date(q.to),days=(Date.parse(to)-Date.parse(from))/86400000;
 if(days<0||days>p[2]||Date.parse(to)>Date.now()+86400000)throw error(400,"invalid_historical_window");
 return {symbol,resolution,from,to,unit:p[0],interval:p[1]};
}
function normalizeBars(payload){
 const result=new Map();
 for(const row of Array.isArray(payload?.data?.candles)?payload.data.candles:[]){
  if(!Array.isArray(row)||row.length<5)continue;
  const time=Math.floor(Date.parse(row[0])/1000);
  const values=row.slice(1,6).map(Number),[open,high,low,close,volume=0]=values;
  if(!Number.isSafeInteger(time)||time<=0||row.slice(1,5).some(x=>x===null||x==="")||![open,high,low,close,volume].every(Number.isFinite)||low<=0||high<Math.max(open,close)||low>Math.min(open,close)||high<low||volume<0)continue;
  result.set(time,{time,open,high,low,close,volume});
 }
 return [...result.values()].sort((a,b)=>a.time-b.time).slice(-5000);
}
function normalizeQuoteSnapshot(quote,symbol,receivedAt){
 const raw=quote?.last_price,t=quote?.last_trade_time;
 const price=typeof raw==="number"||typeof raw==="string"&&raw.trim()!==""?Number(raw):NaN;
 const tradeTime=typeof t==="number"?t:typeof t==="string"&&/^\d{13}$/.test(t)?Number(t):typeof t==="string"&&/T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(t)?Date.parse(t):NaN;
 if(quote?.instrument_token!==symbol||!Number.isFinite(price)||price<=0||!Number.isSafeInteger(tradeTime)||tradeTime<946684800000||tradeTime>receivedAt+1000)throw error(502,"verified_quote_unavailable");
 return {source:"S-TRADE",symbol,price,tradeTime,receivedAt,fresh:receivedAt-tradeTime<=15000};
}
async function probeBBWebSocket(url,symbol,WebSocketImpl=require("ws")){
 return new Promise(resolve=>{
  let socket,done=false,opened=false,sent=false,frames=0;
  const finish=reason=>{if(done)return;done=true;clearTimeout(timeout);try{socket?.terminate()}catch{}resolve({connected:opened,subscriptionSent:sent,binaryFramesReceived:frames,reason})};
  const timeout=setTimeout(()=>finish("probe_window_complete"),12000);
  try{
   socket=new WebSocketImpl(require("./upstox-feed-url").validateUpstoxFeedUrl(url),{followRedirects:false,handshakeTimeout:8000,maxPayload:2*1024*1024,perMessageDeflate:false});
   socket.once("open",()=>{opened=true;require("./upstox-subscription").sendUpstoxSubscription(socket,{mode:"ltpc",instrumentKeys:[symbol]}).then(()=>{sent=true;if(frames)finish("binary_frame_received")}).catch(()=>finish("subscription_failed"))});
   socket.on("message",(_bytes,binary)=>{if(binary){frames++;if(sent)finish("binary_frame_received")}});
   socket.on("error",()=>finish("socket_error"));
   socket.on("close",()=>finish("socket_closed"));
  }catch{finish("socket_initialization_failed")}
 });
}
async function probeBBProvider({env=process.env,fetchProvider,readProviderJson,now=Date.now}){
 const token=env.BB_PROVIDER_ACCESS_TOKEN;
 if(typeof token!=="string"||!token.trim())return {configured:false};
 const symbol="NSE_EQ|INE848E01016",headers={Authorization:"Bearer "+token,Accept:"application/json"};
 const today=new Date(now()+19800000).toISOString().slice(0,10),from=new Date(now()+19800000-7*86400000).toISOString().slice(0,10);
 const checks=[
 ["quote","https://api.upstox.com/v3/market-quote/quotes?"+new URLSearchParams({instrument_key:symbol}),p=>{const quote=Object.values(p?.data||{}).find(x=>x?.instrument_token===symbol);return !!normalizeQuoteSnapshot(quote,symbol,now())}],
 ["historical","https://api.upstox.com/v3/historical-candle/"+[symbol,"days",1,today,from].map(encodeURIComponent).join("/"),p=>normalizeBars(p).length>0],
 ["websocketAuthorization","https://api.upstox.com/v3/feed/market-data-feed/authorize",async p=>{const url=require("./upstox-feed-url").validateUpstoxFeedUrl(p?.data?.authorized_redirect_uri);return {valid:true,socket:await probeBBWebSocket(url,symbol)}}]
 ];
 const results=await Promise.all(checks.map(async([name,url,check])=>{try{const r=await fetchProvider(url,{headers},10000);if(!r.ok)return [name,{http:r.status,valid:false}];let result=false;try{result=await check(await readProviderJson(r))}catch{}return [name,{http:r.status,valid:result===true||result?.valid===true,...(result?.socket?{socket:result.socket}:{})}]}catch{return [name,{http:null,valid:false}]}}));
 return {configured:true,...Object.fromEntries(results)};
}
function mountLicensedBBMarketRoutes(app,{env=process.env,fetchProvider,readProviderJson,searchUpstoxInstruments,loadSession,sharedFeed,now=Date.now}){
 let windowStart=0,requests=0,inflight=0,streams=0;
 const ready=()=>env.BB_MARKET_DATA_ENABLED==="true"&&!!marketDataRightsApproval(env)&&env.BB_PROVIDER_DISTRIBUTION_APPROVED==="true"&&typeof env.BB_PROVIDER_ACCESS_TOKEN==="string"&&env.BB_PROVIDER_ACCESS_TOKEN.trim().length>0;
 const streamReady=()=>ready()&&env.BB_QUOTES_ENABLED==="true"&&sharedFeed?.status()?.configured===true;
 const connectionReason=()=>env.BB_MARKET_DATA_ENABLED!=="true"?"market_data_disabled":typeof env.BB_PROVIDER_ACCESS_TOKEN!=="string"||!env.BB_PROVIDER_ACCESS_TOKEN.trim()?"provider_token_missing":env.BB_PROVIDER_DISTRIBUTION_APPROVED!=="true"?"distribution_approval_pending":env.MARKET_DATA_REGULATORY_APPROVED!=="true"?"regulatory_approval_pending":!marketDataRightsApproval(env)?"rights_configuration_incomplete":"provider_configuration_incomplete";
 const routes={session:async(q)=>{
  const exchange=String(q.exchange||"").toUpperCase(),checkedAt=now();
  if(!["NSE","BSE"].includes(exchange))throw error(400,"invalid_exchange");
  if(typeof loadSession!=="function")throw error(503,"session_calendar_unavailable");
  const session=await loadSession(exchange,checkedAt);
  if(!session||session.exchange!==exchange||session.isTradingDay!==true)return {source:"S-TRADE",exchange,verified:false,open:false,checkedAt,reason:"session_not_verified"};
  const start=Date.parse(session.sessionDate+"T00:00:00+05:30")+session.openMinute*60000;
  const end=Date.parse(session.sessionDate+"T00:00:00+05:30")+session.closeMinute*60000;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=end||end-start>86400000)throw error(503,"invalid_session_calendar");
  const open=checkedAt>=start&&checkedAt<end;
  return {source:"S-TRADE",exchange,sessionDate:session.sessionDate,verified:true,open,checkedAt,openAtMs:start,closeAtMs:end,validUntilMs:open?Math.min(end-1,checkedAt+5000):checkedAt};
 },status:async()=>({source:"S-TRADE",dataAccess:"enabled",serviceAuthenticated:true,historical:env.BB_HISTORICAL_ENABLED==="true",quoteSnapshots:env.BB_QUOTES_ENABLED==="true",streaming:streamReady(),sharedFeed:sharedFeed?.status()??null}),
 instruments:async(q,token)=>{
  if(env.BB_HISTORICAL_ENABLED!=="true"&&env.BB_QUOTES_ENABLED!=="true")throw error(503,"market_capability_disabled");
  const search=typeof q.q==="string"?q.q.trim():"",filter=CATEGORIES[String(q.segment||"equity").toLowerCase()];
  const exchange=String(q.exchange||"ALL").toUpperCase();
  if(!search||search.length>50||!filter||!["ALL","NSE","BSE"].includes(exchange))throw error(400,"invalid_search");
  const page=Math.min(100,Math.max(1,Number.parseInt(q.page,10)||1));
  const params=new URLSearchParams({query:search,page_number:String(page),records:"30",...filter});
  const data=await searchUpstoxInstruments({fetchProvider,readProviderJson,token,params,exchange});
  const rows=(Array.isArray(data?.data)?data.data:[]).filter(x=>typeof x.instrument_key==="string"&&KEY.test(x.instrument_key)).slice(0,30);
  return {source:"S-TRADE",results:rows.map(x=>({symbol:x.instrument_key,name:x.name,tradingSymbol:x.trading_symbol,segment:x.segment,exchange:x.exchange,instrumentType:x.instrument_type,lotSize:x.lot_size??null})),page:data?.meta_data?.page??{page_number:page,total_pages:1}};
 },
 candles:async(q,token)=>{
  if(env.BB_HISTORICAL_ENABLED!=="true")throw error(503,"historical_capability_disabled");
  const p=candleParams(q),path=[p.symbol,p.unit,p.interval,p.to,p.from].map(encodeURIComponent).join("/");
  const r=await fetchProvider("https://api.upstox.com/v3/historical-candle/"+path,{headers:{Authorization:"Bearer "+token,Accept:"application/json"}});
  if(!r.ok)throw error(r.status===429?429:502,"market_provider_unavailable");
  const bars=normalizeBars(await readProviderJson(r));
  return {source:"S-TRADE",symbol:p.symbol,resolution:p.resolution,bars};
 },
 quotes:async(q,token)=>{
  if(env.BB_QUOTES_ENABLED!=="true")throw error(503,"quotes_capability_disabled");
  const symbol=q.symbol;
  if(typeof symbol!=="string"||!KEY.test(symbol))throw error(400,"invalid_instrument");
  const cached=sharedFeed?.snapshot(symbol);
  if(cached)return cached;
  if(sharedFeed?.status().configured)void sharedFeed.start();
  const r=await fetchProvider("https://api.upstox.com/v3/market-quote/quotes?"+new URLSearchParams({instrument_key:symbol}),{headers:{Authorization:"Bearer "+token,Accept:"application/json"}});
  if(!r.ok)throw error(r.status===429?429:502,"market_provider_unavailable");
  const data=await readProviderJson(r),quote=Object.values(data?.data||{}).find(x=>x?.instrument_token===symbol);
  return normalizeQuoteSnapshot(quote,symbol,now());
 }};
 for(const [name,handler] of Object.entries(routes))app.get("/bb/v1/"+name,async(req,res)=>{
  res.set("Cache-Control","private, no-store");
  if(!credentialMatches(req.get("authorization"),env.BB_MARKET_SERVICE_KEY))return res.status(401).json({code:"service_auth_required"});
  const authorized=ready();
  if(name==="status"&&!authorized)return res.json({source:"S-TRADE",dataAccess:"not_enabled",historical:false,quoteSnapshots:false,streaming:false,serviceAuthenticated:true,sharedFeed:sharedFeed?.status()??null,connectionReason:connectionReason()});
  if(!authorized)return res.status(503).json({code:"licensed_data_access_not_enabled"});
  const t=now();if(t-windowStart>=60000){windowStart=t;requests=0;}
  if(requests>=60||inflight>=4){res.set("Retry-After","5");return res.status(429).json({code:"market_rate_limit"});}
  requests++;inflight++;
  try{return res.json(await handler(req.query||{},env.BB_PROVIDER_ACCESS_TOKEN));}
  catch(e){const status=[400,429,502,503].includes(e.status)?e.status:502;return res.status(status).json({code:typeof e.code==="string"&&/^[a-z_]{1,64}$/.test(e.code)?e.code:"market_service_error"});}
  finally{inflight--;}
 });
 // Short, reconnectable SSE windows share one licensed provider socket.
 app.get("/bb/v1/stream",(req,res)=>{
  res.set("Cache-Control","private, no-store");
  if(!credentialMatches(req.get("authorization"),env.BB_MARKET_SERVICE_KEY))return res.status(401).json({code:"service_auth_required"});
  if(!streamReady())return res.status(503).json({code:"licensed_stream_not_enabled"});
  const symbol=req.query?.symbol;
  if(typeof symbol!=="string"||!KEY.test(symbol)||!configuredSymbols(env).includes(symbol))return res.status(400).json({code:"stream_symbol_not_configured"});
  const t=now();if(t-windowStart>=60000){windowStart=t;requests=0;}
  if(requests>=60||streams>=4){res.set("Retry-After","5");return res.status(429).json({code:"market_rate_limit"});}
  requests++;streams++;
  let closed=false,timer=null,deadline=null,last="",lastPing=0;
  function finish(){if(closed)return;closed=true;streams--;clearInterval(timer);clearTimeout(deadline);if(!res.destroyed&&!res.writableEnded)res.end();}
  res.once("close",finish);res.once("error",finish);
  try{
   res.set("Content-Type","text/event-stream; charset=utf-8");
   res.set("X-Accel-Buffering","no");
   res.flushHeaders();
   res.write("retry: 3000\n\n");
   function tick(){
    if(closed)return;
    if(res.destroyed||res.writableEnded||!streamReady()||!configuredSymbols(env).includes(symbol))return finish();
    try{
     if(!sharedFeed.status().connected)void sharedFeed.start().catch(()=>{});
     const q=sharedFeed.snapshot(symbol),at=now();
     if(q?.source==="S-TRADE"&&q.symbol===symbol&&q.fresh===true&&Number.isFinite(q.price)&&q.price>0&&Number.isSafeInteger(q.tradeTime)&&q.tradeTime<=at+1000&&at-q.tradeTime<=15000&&Number.isSafeInteger(q.receivedAt)&&q.receivedAt<=at+1000&&at-q.receivedAt<=15000){
      const id=q.tradeTime+":"+q.price;
      if(id!==last){last=id;if(!res.write("event: quote\ndata: "+JSON.stringify(q)+"\n\n"))return finish();}
     }
     if(at-lastPing>=5000){lastPing=at;if(!res.write(": heartbeat\n\n"))return finish();}
    }catch{return finish();}
   }
   timer=setInterval(tick,1000);timer.unref?.();
   deadline=setTimeout(finish,25000);deadline.unref?.();
   tick();
  }catch{finish();}
 });
 // Short, reconnectable SSE windows share one licensed provider socket.
 app.get("/bb/v1/stream",(req,res)=>{
  res.set("Cache-Control","private, no-store");
  if(!credentialMatches(req.get("authorization"),env.BB_MARKET_SERVICE_KEY))return res.status(401).json({code:"service_auth_required"});
  if(!streamReady())return res.status(503).json({code:"licensed_stream_not_enabled"});
  const symbol=req.query?.symbol;
  if(typeof symbol!=="string"||!KEY.test(symbol)||!configuredSymbols(env).includes(symbol))return res.status(400).json({code:"stream_symbol_not_configured"});
  const t=now();if(t-windowStart>=60000){windowStart=t;requests=0;}
  if(requests>=60||streams>=4){res.set("Retry-After","5");return res.status(429).json({code:"market_rate_limit"});}
  requests++;streams++;
  let closed=false,timer=null,deadline=null,last="",lastPing=0;
  function finish(){if(closed)return;closed=true;streams--;clearInterval(timer);clearTimeout(deadline);if(!res.destroyed&&!res.writableEnded)res.end();}
  res.once("close",finish);res.once("error",finish);
  try{
   res.set("Content-Type","text/event-stream; charset=utf-8");
   res.set("X-Accel-Buffering","no");
   res.flushHeaders();
   res.write("retry: 3000\n\n");
   function tick(){
    if(closed)return;
    if(res.destroyed||res.writableEnded||!streamReady()||!configuredSymbols(env).includes(symbol))return finish();
    try{
     if(!sharedFeed.status().connected)void sharedFeed.start().catch(()=>{});
     const q=sharedFeed.snapshot(symbol),at=now();
     if(q?.source==="S-TRADE"&&q.symbol===symbol&&q.fresh===true&&Number.isFinite(q.price)&&q.price>0&&Number.isSafeInteger(q.tradeTime)&&q.tradeTime<=at+1000&&at-q.tradeTime<=15000&&Number.isSafeInteger(q.receivedAt)&&q.receivedAt<=at+1000&&at-q.receivedAt<=15000){
      const id=q.tradeTime+":"+q.price;
      if(id!==last){last=id;if(!res.write("event: quote\ndata: "+JSON.stringify(q)+"\n\n"))return finish();}
     }
     if(at-lastPing>=5000){lastPing=at;if(!res.write(": heartbeat\n\n"))return finish();}
    }catch{return finish();}
   }
   timer=setInterval(tick,1000);timer.unref?.();
   deadline=setTimeout(finish,25000);deadline.unref?.();
   tick();
  }catch{finish();}
 });
}
module.exports={mountLicensedBBMarketRoutes,credentialMatches,candleParams,normalizeBars,normalizeQuoteSnapshot,probeBBProvider}; // Log only readiness booleans once at startup; never log credentials or references.
 const referencePresent=value=>typeof value==="string"&&value.trim().length>0&&value.trim().length<=300;
 console.info("BB_GATEWAY_READINESS",JSON.stringify({
  serviceKeyPresent:typeof env.BB_MARKET_SERVICE_KEY==="string"&&env.BB_MARKET_SERVICE_KEY.length>=32,
  marketDataEnabled:env.BB_MARKET_DATA_ENABLED==="true",
  quotesEnabled:env.BB_QUOTES_ENABLED==="true",
  historicalEnabled:env.BB_HISTORICAL_ENABLED==="true",
  sharedStreamEnabled:env.BB_SHARED_STREAM_ENABLED==="true",
  providerTokenPresent:typeof env.BB_PROVIDER_ACCESS_TOKEN==="string"&&env.BB_PROVIDER_ACCESS_TOKEN.trim().length>0,
  distributionApproved:env.BB_PROVIDER_DISTRIBUTION_APPROVED==="true",
  rightsApproved:env.MARKET_DATA_RIGHTS_APPROVED==="true",
  rightsReferencePresent:referencePresent(env.MARKET_DATA_RIGHTS_REFERENCE),
  regulatoryApproved:env.MARKET_DATA_REGULATORY_APPROVED==="true",
  regulatoryReferencePresent:referencePresent(env.MARKET_DATA_REGULATORY_REFERENCE),
  authorizationReady:!!marketDataRightsApproval(env)
 }));
 const routes={session:async(q)=>{
  const exchange=String(q.exchange||"").toUpperCase(),checkedAt=now();
  if(!["NSE","BSE"].includes(exchange))throw error(400,"invalid_exchange");
  if(typeof loadSession!=="function")throw error(503,"session_calendar_unavailable");
  const session=await loadSession(exchange,checkedAt);
  if(!session||session.exchange!==exchange||session.isTradingDay!==true)return {source:"S-TRADE",exchange,verified:false,open:false,checkedAt,reason:"session_not_verified"};
  const start=Date.parse(session.sessionDate+"T00:00:00+05:30")+session.openMinute*60000;
  const end=Date.parse(session.sessionDate+"T00:00:00+05:30")+session.closeMinute*60000;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=end||end-start>86400000)throw error(503,"invalid_session_calendar");
  const open=checkedAt>=start&&checkedAt<end;
  return {source:"S-TRADE",exchange,sessionDate:session.sessionDate,verified:true,open,checkedAt,openAtMs:start,closeAtMs:end,validUntilMs:open?Math.min(end-1,checkedAt+5000):checkedAt};
 },status:async()=>({source:"S-TRADE",dataAccess:"enabled",serviceAuthenticated:true,historical:env.BB_HISTORICAL_ENABLED==="true",quoteSnapshots:env.BB_QUOTES_ENABLED==="true",streaming:streamReady(),sharedFeed:sharedFeed?.status()??null}),
 instruments:async(q,token)=>{
  if(env.BB_HISTORICAL_ENABLED!=="true"&&env.BB_QUOTES_ENABLED!=="true")throw error(503,"market_capability_disabled");
  const search=typeof q.q==="string"?q.q.trim():"",filter=CATEGORIES[String(q.segment||"equity").toLowerCase()];
  const exchange=String(q.exchange||"ALL").toUpperCase();
  if(!search||search.length>50||!filter||!["ALL","NSE","BSE"].includes(exchange))throw error(400,"invalid_search");
  const page=Math.min(100,Math.max(1,Number.parseInt(q.page,10)||1));
  const params=new URLSearchParams({query:search,page_number:String(page),records:"30",...filter});
  const data=await searchUpstoxInstruments({fetchProvider,readProviderJson,token,params,exchange});
  const rows=(Array.isArray(data?.data)?data.data:[]).filter(x=>typeof x.instrument_key==="string"&&KEY.test(x.instrument_key)).slice(0,30);
  return {source:"S-TRADE",results:rows.map(x=>({symbol:x.instrument_key,name:x.name,tradingSymbol:x.trading_symbol,segment:x.segment,exchange:x.exchange,instrumentType:x.instrument_type,lotSize:x.lot_size??null})),page:data?.meta_data?.page??{page_number:page,total_pages:1}};
 },
 candles:async(q,token)=>{
  if(env.BB_HISTORICAL_ENABLED!=="true")throw error(503,"historical_capability_disabled");
  const p=candleParams(q),path=[p.symbol,p.unit,p.interval,p.to,p.from].map(encodeURIComponent).join("/");
  const r=await fetchProvider("https://api.upstox.com/v3/historical-candle/"+path,{headers:{Authorization:"Bearer "+token,Accept:"application/json"}});
  if(!r.ok)throw error(r.status===429?429:502,"market_provider_unavailable");
  const bars=normalizeBars(await readProviderJson(r));
  return {source:"S-TRADE",symbol:p.symbol,resolution:p.resolution,bars};
 },
 quotes:async(q,token)=>{
  if(env.BB_QUOTES_ENABLED!=="true")throw error(503,"quotes_capability_disabled");
  const symbol=q.symbol;
  if(typeof symbol!=="string"||!KEY.test(symbol))throw error(400,"invalid_instrument");
  const cached=sharedFeed?.snapshot(symbol);
  if(cached)return cached;
  if(sharedFeed?.status().configured)void sharedFeed.start();
  const r=await fetchProvider("https://api.upstox.com/v3/market-quote/quotes?"+new URLSearchParams({instrument_key:symbol}),{headers:{Authorization:"Bearer "+token,Accept:"application/json"}});
  if(!r.ok)throw error(r.status===429?429:502,"market_provider_unavailable");
  const data=await readProviderJson(r),quote=Object.values(data?.data||{}).find(x=>x?.instrument_token===symbol);
  return normalizeQuoteSnapshot(quote,symbol,now());
 }};
 for(const [name,handler] of Object.entries(routes))app.get("/bb/v1/"+name,async(req,res)=>{
  res.set("Cache-Control","private, no-store");
  if(!credentialMatches(req.get("authorization"),env.BB_MARKET_SERVICE_KEY))return res.status(401).json({code:"service_auth_required"});
  const authorized=ready();
  if(name==="status"&&!authorized)return res.json({source:"S-TRADE",dataAccess:"not_enabled",historical:false,quoteSnapshots:false,streaming:false,serviceAuthenticated:true,sharedFeed:sharedFeed?.status()??null,connectionReason:connectionReason()});
  // Exchange-calendar metadata is independent of licensed quotes/candles.
  // Keep service authentication and all market-data authorization checks intact.
  if(!authorized&&name!=="session")return res.status(503).json({code:"licensed_data_access_not_enabled"});
  const t=now();if(t-windowStart>=60000){windowStart=t;requests=0;}
  if(requests>=60||inflight>=4){res.set("Retry-After","5");return res.status(429).json({code:"market_rate_limit"});}
  requests++;inflight++;
  try{return res.json(await handler(req.query||{},env.BB_PROVIDER_ACCESS_TOKEN));}
  catch(e){const status=[400,429,502,503].includes(e.status)?e.status:502;return res.status(status).json({code:typeof e.code==="string"&&/^[a-z_]{1,64}$/.test(e.code)?e.code:"market_service_error"});}
  finally{inflight--;}
 });
}
module.exports={mountLicensedBBMarketRoutes,credentialMatches,candleParams,normalizeBars,normalizeQuoteSnapshot,probeBBProvider};
