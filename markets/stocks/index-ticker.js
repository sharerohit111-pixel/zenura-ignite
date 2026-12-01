/* Shared authenticated Indian index ticker for every S-TRADE workspace view. */
(function(){
  "use strict";
  const appbar=document.querySelector(".st-appbar");
  if(!appbar||document.getElementById("st-index-ticker"))return;
  const gateway=(document.querySelector('meta[name="market-gateway-url"]')?.content||"").trim().replace(/\/+$/,"");
  const connector=()=>window.ZENURA_MARKET_CONNECTOR;
  const ticker=document.createElement("section");
  ticker.id="st-index-ticker";ticker.className="st-index-ticker";
  ticker.setAttribute("aria-label","Live Indian market indices");
  ticker.innerHTML='<div class="st-ticker-head"><span class="st-ticker-live-dot"></span><b>MARKET LIVE</b><small id="st-ticker-updated">Waiting for verified quotes</small></div><div class="st-ticker-track" id="st-ticker-track" role="list" aria-live="polite"><span class="st-ticker-empty">Connect Upstox to view live index prices</span></div>';
  appbar.append(ticker);
  const track=ticker.querySelector("#st-ticker-track"),updated=ticker.querySelector("#st-ticker-updated");
  let instruments=[],timer=null,busy=false,sequence=0,connected=false;
  const fmt=n=>Number.isFinite(Number(n))?Number(n).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2}):"—";
  const signed=n=>(Number(n)>0?"+":"")+fmt(n);
  const auth=async()=>{
    const c=connector();if(!gateway||!c?.getIdToken||!c?.getUserId?.())throw new Error("Sign in required");
    const uid=c.getUserId(),token=await c.getIdToken();
    if(c.getUserId()!==uid)throw new Error("Account changed");
    return {uid,headers:{Authorization:"Bearer "+token,Accept:"application/json","Content-Type":"application/json"}};
  };
  function showUnavailable(message){
    track.innerHTML='<span class="st-ticker-empty"></span>';track.firstElementChild.textContent=message;
    updated.textContent="Quotes unavailable";ticker.dataset.state="offline";
  }
  function render(quotes){
    track.textContent="";
    const byId=new Map(quotes.map(q=>[q.id,q]));
    const order=["NIFTY","BANKNIFTY","SENSEX","BANKEX","MIDCAP"];
    order.forEach(id=>{
      const q=byId.get(id);if(!q)return;
      const fresh=q.status==="fresh"&&Number.isFinite(Number(q.lastPrice));
      const positive=Number(q.netChange)>0,negative=Number(q.netChange)<0;
      const item=document.createElement("article");item.className="st-ticker-item";item.setAttribute("role","listitem");
      const label=document.createElement("b");label.textContent=q.label;
      const price=document.createElement("strong");price.textContent=fresh?fmt(q.lastPrice):"—";
      const change=document.createElement("span");change.className="st-ticker-change "+(positive?"up":negative?"down":"flat");
      change.textContent=fresh&&Number.isFinite(Number(q.netChange))?signed(q.netChange)+" ("+(positive?"+":"")+fmt(q.changePercent)+"%)":"LIVE QUOTE NOT AVAILABLE";
      const meta=document.createElement("small");meta.textContent=fresh?"LIVE":"STALE / NO FEED";
      item.dataset.state=fresh?"live":"stale";item.append(label,price,change,meta);track.append(item);
    });
    if(!track.children.length)showUnavailable("No supported index instruments were returned");
    const fresh=quotes.filter(q=>q.status==="fresh").length;
    updated.textContent=fresh+" / "+quotes.length+" fresh · "+new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",second:"2-digit"});
    ticker.dataset.state=fresh?"live":"stale";
  }
  async function loadInstruments(){
    const a=await auth(),response=await fetch(gateway+"/index-ticker/instruments",{headers:a.headers,cache:"no-store"});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||"Index instruments unavailable");
    instruments=Array.isArray(data.instruments)?data.instruments:[];
    if(!instruments.some(x=>x.id==="NIFTY")||!instruments.some(x=>x.id==="BANKNIFTY"))throw new Error("NIFTY / BANK NIFTY are not available in the verified instrument master");
  }
  async function refresh(){
    if(busy||document.hidden)return;
    const c=connector();if(!c?.getUserId?.()){connected=false;showUnavailable("Sign in and connect Upstox for live prices");return;}
    busy=true;const request=++sequence;
    try{
      if(!instruments.length)await loadInstruments();
      const a=await auth();
      const keys=instruments.map(x=>x.instrumentKey);
      const response=await fetch(gateway+"/index-ticker/quotes",{method:"POST",headers:a.headers,body:JSON.stringify({instrumentKeys:keys}),cache:"no-store"});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||"Live index quotes unavailable");
      if(request!==sequence||connector()?.getUserId?.()!==a.uid)return;
      render(Array.isArray(data.quotes)?data.quotes:[]);
      connected=true;
    }catch(error){
      if(request===sequence)showUnavailable(error.message||"Live index feed unavailable");
      if(/sign in|connect|authorized|token|session/i.test(error.message||""))instruments=[];
    }finally{busy=false;}
  }
  function stop(){if(timer){clearInterval(timer);timer=null;}}
  function start(){stop();refresh();timer=setInterval(refresh,3000);}
  window.addEventListener("zenura-market-auth-ready",()=>{instruments=[];start();});
  window.addEventListener("zenura-broker-connection-ready",()=>{instruments=[];start();});
  window.addEventListener("zenura-broker-connection-expired",()=>{instruments=[];showUnavailable("Reconnect Upstox to restore live prices");});
  window.addEventListener("online",start);window.addEventListener("offline",()=>showUnavailable("Device offline"));
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();else start();});
  window.addEventListener("pagehide",stop);
  start();
})();
