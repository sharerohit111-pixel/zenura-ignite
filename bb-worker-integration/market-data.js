"use strict";(()=>{let pending;const get=async(path,params={},signal)=>{const u=new URL("/api/market/"+path,location.origin);Object.entries(params).forEach(([k,v])=>u.searchParams.set(k,String(v)));const r=await fetch(u,{signal,cache:"no-store",headers:{Accept:"application/json"}});const d=await r.json();if(!r.ok)throw new Error(d.message||"Market service unavailable");return d;};function normalize(rows){const bars=new Map();for(const x of Array.isArray(rows)?rows:[]){const time=Number(x.time),open=Number(x.open),high=Number(x.high),low=Number(x.low),close=Number(x.close),volume=Number(x.volume??0);if(!Number.isSafeInteger(time)||time<=0||![open,high,low,close,volume].every(Number.isFinite)||low<=0||high<Math.max(open,close)||low>Math.min(open,close)||volume<0)continue;bars.set(time,{time,open,high,low,close,volume});}return [...bars.values()].sort((a,b)=>a.time-b.time)}function watchQuote(symbol,onQuote,onState=()=>{}){
 let stopped=false,timer=null,es=null,attempts=0,lastTime=0,lastPrice=null;
 const state=s=>{if(!stopped)onState(s);};
 const close=()=>{es?.close();es=null;clearTimeout(timer);};
 const retry=()=>{close();if(stopped)return;if(++attempts>5){state("Stream paused · retry manually");return;}state("Reconnecting to S-TRADE…");timer=setTimeout(connect,Math.min(30000,3000*2**(attempts-1)));};
 async function connect(){
  if(stopped)return;
  try{
   const s=await get("status");if(stopped)return;
   if(s.dataAccess!=="enabled"||s.streaming!==true){state("Authorized live feed unavailable");return;}
   const url=new URL("/api/market/stream",location.origin);url.searchParams.set("symbol",symbol);
   const current=new EventSource(url);es=current;
   current.onopen=()=>{if(es===current&&!stopped)state("Connected · waiting for verified quote");};
   current.addEventListener("quote",e=>{
    if(stopped||es!==current)return;
    try{const q=JSON.parse(e.data),pricePaise=Math.round(q.price*100),now=Date.now();
     if(q.source!=="S-TRADE"||q.symbol!==symbol||q.fresh!==true||typeof q.price!=="number"||!Number.isSafeInteger(pricePaise)||pricePaise<=0||!Number.isSafeInteger(q.tradeTime)||q.tradeTime>now+1000||now-q.tradeTime>15000||!Number.isSafeInteger(q.receivedAt)||q.receivedAt>now+1000||now-q.receivedAt>15000||q.tradeTime<lastTime||q.tradeTime===lastTime&&pricePaise===lastPrice)return;
     attempts=0;lastTime=q.tradeTime;lastPrice=pricePaise;onQuote({...q,pricePaise});
    }catch{}
   });
   current.onerror=()=>{if(es===current)retry();};
  }catch{retry();}
 }
 void connect();return ()=>{stopped=true;close();};
}
const api={watchQuote,status:()=>get("status"),session:exchange=>get("session",{exchange}),quote:async(symbol,signal)=>{const q=await get("quotes",{symbol},signal),pricePaise=Math.round(q.price*100);if(q.source!=="S-TRADE"||q.symbol!==symbol||typeof q.price!=="number"||!Number.isSafeInteger(pricePaise)||pricePaise<=0||!Number.isSafeInteger(q.tradeTime)||q.tradeTime<=0||q.tradeTime>Date.now()+1000)throw Error("Verified quote unavailable");return {...q,pricePaise};},search:(q,segment,signal)=>get("instruments",{q,segment},signal),candles:async(symbol,resolution,from,to,signal)=>normalize((await get("candles",{symbol,resolution,from,to},signal)).bars)};window.BBMarketData=Object.freeze(api);const label=document.getElementById("bb-source-status"),check=document.getElementById("bb-check-source");async function refresh(){if(pending)return;pending=true;if(check)check.disabled=true;try{const s=await api.status();const reasons={private_demo_not_configured:"Private demo setup pending",private_demo_sign_in_required:"Sign in to your private demo account",private_demo_owner_only:"Private demo · owner only",private_demo_auth_unavailable:"Private demo authentication unavailable",provider_token_missing:"S-TRADE authenticated · provider data token missing",regulatory_approval_pending:"S-TRADE authenticated · regulatory approval pending",distribution_approval_pending:"Data distribution approval pending",rights_configuration_incomplete:"Data rights configuration pending",market_data_disabled:"Market data disabled",provider_configuration_incomplete:"S-TRADE authenticated · provider setup pending",bb_gateway_route_missing:"S-TRADE reachable · B&B endpoint not deployed",service_key_missing:"S-TRADE reachable · service key required",service_auth_failed:"Service authentication failed",gateway_access_not_enabled:"B&B data access not enabled"};if(label)label.textContent=s.dataAccess==="enabled"?(s.live?"S-TRADE · live quotes":"S-TRADE connected · awaiting verified feed"):reasons[s.connectionReason]||(s.upstreamReachable?"S-TRADE reachable · data access pending":"S-TRADE server unavailable");const f=document.querySelector(".feed");if(f)f.textContent=s.dataAccess==="enabled"?"S-TRADE service connected":s.upstreamReachable?"S-TRADE reachable · authorised feed pending":"Market service unavailable";}catch{if(label)label.textContent="Connection status unavailable";}finally{pending=false;if(check)check.disabled=false}}check?.addEventListener("click",refresh);window.addEventListener("bb:account",()=>{if(pending)setTimeout(refresh,1500);else refresh()});refresh()})();
