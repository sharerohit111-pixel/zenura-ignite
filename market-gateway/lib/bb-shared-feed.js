"use strict";
const {validateUpstoxFeedUrl}=require("./upstox-feed-url");
const {sendUpstoxSubscription}=require("./upstox-subscription");
const {decodeAndNormalizeUpstoxFeedResponse}=require("./upstox-feed-decoder");
const {marketDataRightsApproval}=require("./market-data-rights-gate");
const KEY=/^(NSE_EQ|BSE_EQ|NSE_INDEX|BSE_INDEX|NSE_FO|BSE_FO)\|[A-Za-z0-9 ._-]{1,80}$/;
function configuredSymbols(env){
 const raw=String(env.BB_SHARED_STREAM_SYMBOLS||"").split(",").map(x=>x.trim()).filter(Boolean);
 if(raw.length<1||raw.length>100||raw.some(x=>!KEY.test(x))||new Set(raw).size!==raw.length)return [];
 return raw;
}
function sharedFeedReady(env){return env.BB_MARKET_DATA_ENABLED==="true"&&env.BB_PROVIDER_DISTRIBUTION_APPROVED==="true"&&env.BB_SHARED_STREAM_ENABLED==="true"&&!!marketDataRightsApproval(env)&&typeof env.BB_PROVIDER_ACCESS_TOKEN==="string"&&env.BB_PROVIDER_ACCESS_TOKEN.trim().length>0&&configuredSymbols(env).length>0;}
function createBBSharedFeed({env=process.env,fetchProvider,readProviderJson,getFeedResponse,WebSocketImpl=require("ws"),now=Date.now}={}){
 let socket=null,starting=null,retryAt=0,failures=0,phase="not_started",lastFrameAt=null,generation=0;const quotes=new Map();
 const allowed=()=>configuredSymbols(env);
 function status(){return {configured:sharedFeedReady(env),connected:phase==="connected"&&socket?.readyState===1,phase,lastFrameAt,symbolCount:allowed().length,freshSnapshots:[...quotes.values()].filter(x=>now()-x.tradeTime<=15000).length}}
 function reset(next="disconnected"){generation++;const previous=socket;socket=null;quotes.clear();lastFrameAt=null;phase=next;try{previous?.terminate?.()}catch{}}
 function stop(){reset("stopped");retryAt=0;}
 function failed(){reset("disconnected");failures=Math.min(failures+1,8);retryAt=now()+Math.min(60000,1000*2**failures);}
 function snapshot(symbol){if(!sharedFeedReady(env)){if(socket)stop();return null}if(phase!=="connected"||socket?.readyState!==1)return null;const q=quotes.get(symbol);return q&&now()-q.tradeTime<=15000&&now()-q.receivedAt<=15000?{...q,fresh:true}:null}
 async function start(){
 if(!sharedFeedReady(env)){if(socket)stop();phase="configuration_pending";return false}
 if(socket?.readyState===1&&phase==="connected")return true;
 if(starting)return starting;
 if(now()<retryAt)return false;
 const id=++generation;phase="connecting";
 starting=(async()=>{
  const type=getFeedResponse();if(!type)throw Error("protobuf_unavailable");
  const response=await fetchProvider("https://api.upstox.com/v3/feed/market-data-feed/authorize",{headers:{Authorization:"Bearer "+env.BB_PROVIDER_ACCESS_TOKEN,Accept:"application/json"}});
  if(!response.ok)throw Error("provider_authorization_failed");
  const payload=await readProviderJson(response),url=validateUpstoxFeedUrl(payload?.data?.authorized_redirect_uri);
  if(id!==generation||!sharedFeedReady(env))return false;
  const symbols=allowed(),mapping=new Map(symbols.map(k=>[k,{nativeInstrumentKey:k,instrumentId:k,exchange:k.split("_")[0],entitlementReference:"configured-shared-market-feed"}]));
  const ws=new WebSocketImpl(url,{handshakeTimeout:10000,maxPayload:2*1024*1024});socket=ws;
  await new Promise((resolve,reject)=>{
   let settled=false;const timer=setTimeout(()=>finish(Error("connect_timeout")),12000);timer.unref?.();
   function finish(err){if(settled)return;settled=true;clearTimeout(timer);err?reject(err):resolve();}
   ws.once("open",()=>{if(id!==generation||!sharedFeedReady(env))return finish(Error("connection_cancelled"));sendUpstoxSubscription(ws,{mode:"ltpc",instrumentKeys:symbols}).then(()=>finish(),finish)});
   ws.on("error",()=>{finish(Error("socket_error"));if(id===generation&&phase==="connected")failed()});
   ws.on("close",()=>{finish(Error("socket_closed"));if(id===generation&&phase==="connected")failed()});
   ws.on("message",(bytes,binary)=>{if(id!==generation||!binary||!sharedFeedReady(env))return;try{const t=now();for(const item of decodeAndNormalizeUpstoxFeedResponse(type,Buffer.from(bytes),{instrumentMap:mapping,now:t,maxAgeMs:15000})){const existing=quotes.get(item.instrumentId);if(existing&&existing.tradeTime>item.lastTradeTimestampMs)continue;quotes.set(item.instrumentId,{source:"S-TRADE",symbol:item.instrumentId,price:item.lastPricePaise/100,tradeTime:item.lastTradeTimestampMs,receivedAt:t,fresh:true,transport:"shared_websocket"});lastFrameAt=t;}}catch{}});
  });
  if(id!==generation||socket!==ws||ws.readyState!==1||!sharedFeedReady(env))throw Error("socket_not_ready");
  phase="connected";failures=0;return true;
 })().catch(()=>{if(id===generation)failed();return false}).finally(()=>{starting=null});
 return starting;
 }
 return Object.freeze({start,stop,status,snapshot});
}
module.exports={configuredSymbols,sharedFeedReady,createBBSharedFeed};
