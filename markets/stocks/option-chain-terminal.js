/* Searchable NSE/BSE option chain terminal. All quotes are private Upstox user-authorized snapshots. */
(function(){
  "use strict";
  const root=document.getElementById("option-chain-terminal");
  if(!root)return;
  const $=id=>document.getElementById(id);
  const gateway=(document.querySelector('meta[name="market-gateway-url"]')?.content||"").trim().replace(/\/+$/,"");
  const query=$("oc-underlying-query"),exchange=$("oc-exchange"),searchButton=$("oc-search-button"),results=$("oc-search-results");
  const expiry=$("oc-expiry"),range=$("oc-strike-range"),display=$("oc-display-mode"),refresh=$("oc-refresh");
  const status=$("oc-status"),body=$("oc-chain-body"),feedState=$("oc-feed-state");
  const connectButton=document.createElement("button");connectButton.type="button";connectButton.id="oc-connect-upstox";connectButton.textContent="CONNECT UPSTOX";connectButton.className="oc-connect-button";feedState.insertAdjacentElement("afterend",connectButton);
  connectButton.addEventListener("click",()=>{if(typeof window.ZENURA_BROKER_CONNECT_MODAL?.open==="function")window.ZENURA_BROKER_CONNECT_MODAL.open();else if(typeof window.ZENURA_START_UPSTOX_OAUTH==="function")window.ZENURA_START_UPSTOX_OAUTH().catch(error=>setStatus(error.message||"Upstox connection could not start.","error"));else setStatus("Reload the app, sign in, then open Connect & Login from the broker menu.","error");});
  let brokerConnected=false,brokerStatusChecked=false,brokerStatusRequest=null;
  // Supabase emits zenura-market-auth-ready from inside onAuthStateChange.
  // Defer getSession()/getIdToken work until its internal auth lock is released.
  const scheduleBrokerStatusRefresh=()=>queueMicrotask(()=>{refreshBrokerStatus();});
  window.addEventListener("zenura-broker-connection-ready",scheduleBrokerStatusRefresh);
  window.addEventListener("zenura-market-auth-ready",scheduleBrokerStatusRefresh);
  window.addEventListener("zenura-broker-connection-expired",()=>{brokerConnected=false;brokerStatusChecked=true;connectButton.hidden=false;setFeed("UPSTOX DISCONNECTED","error");setStatus("Upstox session expired. Reconnect your broker account.","error");});
  const connector=()=>window.ZENURA_MARKET_CONNECTOR;
  let selectedUnderlying=null,contracts=[],contractByKey=new Map(),chainRows=[],selectedOption=null;
  let searchSeq=0,contractSeq=0,chainSeq=0,orderBusy=false,autoRefresh=null,lastUpdatedAt=0;
  const pendingStorageKey="zenura:option-chain-paper-order:v1";
  const number=(value,digits=2)=>Number.isFinite(Number(value))?Number(value).toLocaleString("en-IN",{maximumFractionDigits:digits}):"—";
  const money=value=>Number.isFinite(Number(value))?"₹"+number(value):"—";
  const dateLabel=value=>{const d=new Date(String(value||"")+"T00:00:00");return Number.isNaN(d.getTime())?String(value||""):d.toLocaleDateString("en-IN",{day:"2-digit",month:"short",year:"numeric"});};
  const escape=value=>String(value??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  const setStatus=(message,state)=>{status.textContent=message;status.dataset.state=state||"info";};
  const setFeed=(message,state)=>{feedState.textContent=message;feedState.dataset.state=state||"idle";};
  function authReady(){
    const c=connector();
    return Boolean(gateway&&c?.getIdToken&&c?.getUserId?.()&&brokerStatusChecked&&brokerConnected);
  }
  async function authHeaders(){
    const c=connector(),uid=c?.getUserId?.();
    if(!uid||!c?.getIdToken)throw new Error("Sign in and connect your Upstox account first.");
    const token=await c.getIdToken();
    if(c.getUserId()!==uid)throw new Error("Account changed. Sign in again.");
    return {headers:{Authorization:"Bearer "+token,Accept:"application/json"},uid};
  }
  async function api(path,options={}){
    const auth=await authHeaders();
    const response=await fetch(gateway+path,{...options,headers:{...auth.headers,...(options.headers||{})},cache:"no-store"});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(data.error||data.message||("Market API failed ("+response.status+")."));
    if(connector()?.getUserId?.()!==auth.uid)throw new Error("Account changed while market data was loading.");
    return data;
  }
  async function refreshBrokerStatus(){
    if(brokerStatusRequest)return brokerStatusRequest;
    const c=connector();
    if(!gateway||!c?.getIdToken||!c?.getUserId?.()){
      brokerConnected=false;brokerStatusChecked=false;connectButton.hidden=false;setFeed("SIGN IN REQUIRED","idle");return false;
    }
    brokerStatusRequest=(async()=>{
      try{
        const data=await api("/upstox/connection");
        brokerConnected=data?.connected===true&&data?.status==="connected";brokerStatusChecked=true;
        connectButton.hidden=brokerConnected;
        if(brokerConnected){setFeed("UPSTOX CONNECTED","live");setStatus("Upstox broker session verified. Search an index or stock to load the option chain.");}
        else{setFeed("UPSTOX NOT CONNECTED","error");setStatus("Your app login is active, but Upstox broker authorization is not verified. Connect Upstox to continue.","error");}
        return brokerConnected;
      }catch(error){brokerConnected=false;brokerStatusChecked=true;connectButton.hidden=false;setFeed("CONNECTION CHECK FAILED","error");setStatus(error.message||"Could not verify Upstox broker connection.","error");return false;}
      finally{brokerStatusRequest=null;}
    })();
    return brokerStatusRequest;
  }
  function renderSearchResults(rows){
    results.textContent="";
    if(!rows.length){const span=document.createElement("span");span.textContent="No matching index or stock found. Try another symbol or exchange.";results.append(span);return;}
    rows.slice(0,16).forEach(item=>{
      const button=document.createElement("button");button.type="button";button.className="oc-search-result";
      const strong=document.createElement("strong");strong.textContent=item.trading_symbol||item.name||item.instrument_key;
      const small=document.createElement("small");small.textContent=[item.exchange,item.segment,item.instrument_key].filter(Boolean).join(" · ");
      button.append(strong,small);button.addEventListener("click",()=>selectUnderlying(item));results.append(button);
    });
  }
  async function searchUnderlying(term){
    const q=String(term||"").trim().slice(0,50);
    if(!q){setStatus("Enter an index or stock name to search.");return;}
    if(!authReady()){setStatus("Sign in and connect Upstox before searching.", "error");return;}
    const request=++searchSeq;searchButton.disabled=true;results.textContent="Searching authorized Upstox instruments…";setStatus("Searching indices and stocks…");
    try{
      const ex=exchange.value||"ALL";
      const searchKind=async kind=>{
        const params=new URLSearchParams({kind,exchange:ex,q,limit:"30",page:"1"});
        return api("/instruments?"+params.toString());
      };
      const [indices,equities]=await Promise.all([searchKind("indices"),searchKind("equities")]);
      if(request!==searchSeq)return;
      const merged=new Map();
      [...(indices.results||[]),...(equities.results||[])].forEach(item=>{if(item.instrument_key)merged.set(item.instrument_key,item);});
      const rows=[...merged.values()].sort((a,b)=>{
        const aa=String(a.trading_symbol||a.name||"").toUpperCase(),bb=String(b.trading_symbol||b.name||"").toUpperCase(),needle=q.toUpperCase();
        return Number(!aa.startsWith(needle))-Number(!bb.startsWith(needle))||aa.localeCompare(bb);
      });
      renderSearchResults(rows);
      const preferred=window.ZENURA_OPTION_CHAIN_SELECTION?.findBestUnderlying(rows,q);
      if(preferred){
        selectUnderlying(preferred);
        setStatus("Selected "+(preferred.trading_symbol||preferred.name||preferred.instrument_key)+" automatically. Loading available expiries…");
      }else{
        setStatus(rows.length?rows.length+" matching instruments. Tap a result to select the underlying and load expiries.":"No results from the selected exchange.");
      }
    }catch(error){if(request===searchSeq){results.textContent="";const span=document.createElement("span");span.textContent=error.message;results.append(span);setStatus(error.message,"error");}}
    finally{if(request===searchSeq)searchButton.disabled=false;}
  }
  function clearChain(message){
    chainSeq++;chainRows=[];body.textContent="";
    const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=17;td.className="oc-empty";td.textContent=message;tr.append(td);body.append(tr);
    $("oc-metrics").querySelectorAll("strong").forEach(el=>el.textContent="—");
    $("oc-spot-price").textContent="—";$("oc-spot-change").textContent="—";
    selectedOption=null;$("oc-quick-actions").hidden=true;
  }
  function selectUnderlying(item){
    if(!item||!["NSE_INDEX","BSE_INDEX","NSE_EQ","BSE_EQ"].includes(item.segment)){setStatus("Choose an NSE/BSE index or cash-equity underlying.","error");return;}
    selectedUnderlying=item;contracts=[];contractByKey.clear();expiry.innerHTML='<option value="">Loading expiries…</option>';expiry.disabled=true;refresh.disabled=true;
    $("oc-underlying-name").textContent=item.trading_symbol||item.name||item.instrument_key;
    $("oc-underlying-key").textContent=[item.exchange,item.segment,item.instrument_key].filter(Boolean).join(" · ");
    clearChain("Loading verified option contracts for "+(item.trading_symbol||item.name)+"…");
    setStatus("Loading official option contracts and expiry dates…");setFeed("UPSTOX DATA","idle");
    loadContracts();
  }
  async function loadContracts(){
    if(!selectedUnderlying)return;
    const request=++contractSeq,key=selectedUnderlying.instrument_key,preferredExpiry=expiry.value;
    try{
      const params=new URLSearchParams({instrument_key:key});
      const data=await api("/option-contracts?"+params.toString());
      if(request!==contractSeq||selectedUnderlying?.instrument_key!==key)return;
      contracts=Array.isArray(data.contracts)?data.contracts:[];
      contractByKey=new Map(contracts.filter(x=>x.instrument_key).map(x=>[x.instrument_key,x]));
      expiry.innerHTML="";
      (data.expiries||[]).forEach(date=>{
        const option=document.createElement("option");option.value=date;option.textContent=dateLabel(date);expiry.append(option);
      });
      expiry.disabled=!data.expiries?.length;refresh.disabled=!data.expiries?.length;
      if(!data.expiries?.length){
        // Keep retry available even when the provider temporarily returns no contracts.
        refresh.disabled=false;
        const option=document.createElement("option");option.value="";option.textContent="No expiry available for this underlying";expiry.append(option);
        clearChain("No upcoming option contracts were returned for this underlying.");
        setFeed("UNAVAILABLE","error");
        setStatus("Upstox returned no active CE/PE contracts for "+(selectedUnderlying?.trading_symbol||selectedUnderlying?.name||key)+". Retry contract refresh or choose another expiry.","error");return;
      }
      expiry.value=data.expiries.includes(preferredExpiry)?preferredExpiry:data.expiries[0];
      setStatus(contracts.length+" verified CE/PE contracts · "+data.expiries.length+" expiry dates available.");
      await loadChain();
    }catch(error){if(request===contractSeq&&selectedUnderlying?.instrument_key===key){refresh.disabled=false;clearChain(error.message);setStatus(error.message,"error");setFeed("UNAVAILABLE","error");}}
  }
  function optionFields(contract){
    return {market:contract?.market_data||{},greeks:contract?.option_greeks||{}};
  }
  function calculateMetrics(rows,spot){
    let callOi=0,putOi=0,callVol=0,putVol=0,delta=0,gamma=0;
    const strikes=rows.map(row=>Number(row.strike_price)).filter(Number.isFinite);
    rows.forEach(row=>{
      const ce=optionFields(row.call_options),pe=optionFields(row.put_options);
      const coi=Number(ce.market.oi)||0,poi=Number(pe.market.oi)||0,cvol=Number(ce.market.volume)||0,pvol=Number(pe.market.volume)||0;
      callOi+=coi;putOi+=poi;callVol+=cvol;putVol+=pvol;
      if(Number.isFinite(Number(ce.greeks.delta)))delta+=coi*Number(ce.greeks.delta);
      if(Number.isFinite(Number(pe.greeks.delta)))delta+=poi*Number(pe.greeks.delta);
      if(Number.isFinite(Number(ce.greeks.gamma)))gamma+=coi*Number(ce.greeks.gamma);
      if(Number.isFinite(Number(pe.greeks.gamma)))gamma+=poi*Number(pe.greeks.gamma);
    });
    let maxPain=null,minPain=Infinity;
    strikes.forEach(candidate=>{
      let pain=0;
      rows.forEach(row=>{
        const strike=Number(row.strike_price),ce=optionFields(row.call_options),pe=optionFields(row.put_options);
        pain+=(Number(ce.market.oi)||0)*Math.max(0,candidate-strike);
        pain+=(Number(pe.market.oi)||0)*Math.max(0,strike-candidate);
      });
      if(pain<minPain){minPain=pain;maxPain=candidate;}
    });
    const pcr=callOi?putOi/callOi:null,volumePcr=callVol?putVol/callVol:null;
    $("oc-metric-spot").textContent=money(spot);
    $("oc-metric-pcr").textContent=pcr===null?"—":number(pcr,2);
    $("oc-metric-oi").textContent=number(callOi+putOi,0);
    $("oc-metric-volume-pcr").textContent=volumePcr===null?"—":number(volumePcr,2);
    $("oc-metric-max-pain").textContent=maxPain===null?"—":number(maxPain,2);
    $("oc-metric-distance").textContent=maxPain===null||!spot?"—":number((maxPain-spot)/spot*100,2)+"%";
    $("oc-metric-delta").textContent=number(delta,0);
    $("oc-metric-gamma").textContent=number(gamma,2);
  }
  function changePct(market){
    const ltp=Number(market?.ltp),close=Number(market?.close_price);
    return Number.isFinite(ltp)&&Number.isFinite(close)&&close>0?(ltp-close)/close*100:null;
  }
  function fmtIv(value){const n=Number(value);return Number.isFinite(n)?number(n<=2?n*100:n,2)+"%":"—";}
  function makeCell(value,cls=""){
    const td=document.createElement("td");td.textContent=value===null||value===undefined?"—":String(value);if(cls)td.className=cls;return td;
  }
  function updateDisplayHeaders(){
    const call=display.value==="greeks"?["IV","DELTA","GAMMA","THETA","VEGA","OI","VOL","LTP"]:["CHANGE","LTP","OI","VOL","IV","DELTA","BID","ASK"];
    const put=display.value==="greeks"?["BID","ASK","DELTA","IV","VOL","OI","GAMMA","THETA"]:["BID","ASK","DELTA","IV","VOL","OI","LTP","CHANGE"];
    call.forEach((label,index)=>{const cell=$("oc-call-col-"+index);if(cell)cell.textContent=label;});
    put.forEach((label,index)=>{const cell=$("oc-put-col-"+index);if(cell)cell.textContent=label;});
  }
  function renderChain(){
    updateDisplayHeaders();
    const rows=[...chainRows].sort((a,b)=>Number(a.strike_price)-Number(b.strike_price));
    body.textContent="";
    if(!rows.length){const tr=document.createElement("tr"),td=makeCell("No option chain rows returned for this expiry.","oc-empty");td.colSpan=17;tr.append(td);body.append(tr);return;}
    const spot=Number(rows[0].underlying_spot_price)||0;
    let start=0,end=rows.length;
    const closest=rows.reduce((best,row,index)=>Math.abs(Number(row.strike_price)-spot)<Math.abs(Number(rows[best].strike_price)-spot)?index:best,0);
    const visible=range.value==="all"?rows:rows.slice(Math.max(0,closest-Number(range.value)/2),Math.min(rows.length,closest+Number(range.value)/2+1));
    visible.forEach(row=>{
      const tr=document.createElement("tr");if(Number(row.strike_price)===Number(rows[closest]?.strike_price))tr.classList.add("atm-row");
      const ce=row.call_options||{},pe=row.put_options||{},cm=ce.market_data||{},pm=pe.market_data||{},cg=ce.option_greeks||{},pg=pe.option_greeks||{};
      const ceContract=contractByKey.get(ce.instrument_key),peContract=contractByKey.get(pe.instrument_key);
      const ceChange=changePct(cm),peChange=changePct(pm);
      const callVals=display.value==="greeks"?[fmtIv(cg.iv),number(cg.delta,4),number(cg.gamma,4),number(cg.theta,3),number(cg.vega,3),number(cm.oi,0),number(cm.volume,0),money(cm.ltp)]:[ceChange===null?"—":number(ceChange,2)+"%",money(cm.ltp),number(cm.oi,0),number(cm.volume,0),fmtIv(cg.iv),number(cg.delta,3),money(cm.bid_price),money(cm.ask_price)];
      const putVals=display.value==="greeks"?[money(pm.bid_price),money(pm.ask_price),number(pg.delta,3),fmtIv(pg.iv),number(pm.volume,0),number(pm.oi,0),number(pg.gamma,4),number(pg.theta,3)]:[money(pm.bid_price),money(pm.ask_price),number(pg.delta,3),fmtIv(pg.iv),number(pm.volume,0),number(pm.oi,0),money(pm.ltp),peChange===null?"—":number(peChange,2)+"%"];
      callVals.forEach((v,i)=>{const td=makeCell(v,(i===1||i===7?"oc-ltp ":"")+(ceChange>0&&i===0?"oc-positive":ceChange<0&&i===0?"oc-negative":""));td.classList.add("oc-call-cell");td.addEventListener("click",()=>selectOption(ce,ceContract,row,"CE"));tr.append(td);});
      const strike=makeCell(number(row.strike_price,2),"oc-strike");tr.append(strike);
      putVals.forEach((v,i)=>{const td=makeCell(v,(i===6?"oc-ltp ":"")+(peChange>0&&i===7?"oc-positive":peChange<0&&i===7?"oc-negative":""));td.classList.add("oc-put-cell");td.addEventListener("click",()=>selectOption(pe,peContract,row,"PE"));tr.append(td);});
      if(selectedOption?.type==="CE"&&selectedOption.key===ce.instrument_key)tr.children[1].classList.add("oc-selected-call");
      if(selectedOption?.type==="PE"&&selectedOption.key===pe.instrument_key)tr.children[15].classList.add("oc-selected-put");
      body.append(tr);
    });
    $("oc-spot-price").textContent=money(spot);$("oc-spot-change").textContent="Provider underlying spot";
    calculateMetrics(rows,spot);
  }
  function selectOption(side,contract,row,type){
    if(!side?.instrument_key||!contract){setStatus("Full verified contract metadata is missing for this option. Refresh contracts before selecting it.","error");return;}
    selectedOption={key:side.instrument_key,type,contract,market:side.market_data||{},greeks:side.option_greeks||{},strike:Number(row.strike_price),expiry:row.expiry||expiry.value};
    const panel=$("oc-quick-actions");panel.hidden=false;
    $("oc-quick-title").textContent=(selectedUnderlying?.trading_symbol||selectedUnderlying?.name||"Underlying")+" "+number(row.strike_price,2)+" "+type;
    $("oc-quick-meta").textContent=(contract.trading_symbol||contract.instrument_key)+" · "+dateLabel(row.expiry||expiry.value);
    $("oc-quick-ltp").textContent=money(selectedOption.market.ltp);
    $("oc-quick-iv").textContent=fmtIv(selectedOption.greeks.iv);
    $("oc-quick-delta").textContent=number(selectedOption.greeks.delta,4);
    $("oc-quick-gamma").textContent=number(selectedOption.greeks.gamma,5);
    $("oc-quick-theta").textContent=number(selectedOption.greeks.theta,4);
    $("oc-quick-vega").textContent=number(selectedOption.greeks.vega,4);
    $("oc-quick-oi").textContent=number(selectedOption.market.oi,0);
    $("oc-quick-lot").textContent=number(contract.lot_size,0);
    $("oc-order-status").textContent="Selected verified "+type+" contract. BUY opens a virtual long position; SELL can close existing long quantity.";
    $("oc-buy").disabled=false;$("oc-sell").disabled=false;
    $("oc-short-buy").disabled=false;$("oc-short-sell").disabled=false;
    renderChain();
    panel.scrollIntoView({behavior:"smooth",block:"nearest"});
  }
  async function loadChain({silent=false}={}){
    if(!selectedUnderlying||!expiry.value)return;
    if(!authReady()){setStatus("Sign in and connect Upstox before loading option chain.","error");return;}
    const request=++chainSeq,key=selectedUnderlying.instrument_key,expiryDate=expiry.value;
    if(!silent){refresh.disabled=true;setStatus("Loading authenticated option chain…");}
    setFeed("UPDATING","idle");
    try{
      const params=new URLSearchParams({instrument_key:key,expiry_date:expiryDate});
      const payload=await api("/option-chain?"+params.toString());
      if(request!==chainSeq||selectedUnderlying?.instrument_key!==key||expiry.value!==expiryDate)return;
      chainRows=Array.isArray(payload.data)?payload.data:[];
      lastUpdatedAt=Date.now();renderChain();
      const time=new Date(lastUpdatedAt).toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",second:"2-digit"});
      setStatus("Upstox authenticated snapshot · "+chainRows.length+" strikes · Updated "+time+" · Auto-refresh every 10 seconds.","success");
      setFeed("UPSTOX DATA","live");
      if(selectedOption){
        const current=chainRows.find(row=>Number(row.strike_price)===selectedOption.strike);
        const side=current?.[selectedOption.type==="CE"?"call_options":"put_options"];
        if(side?.instrument_key===selectedOption.key){
          selectedOption.market=side.market_data||{};selectedOption.greeks=side.option_greeks||{};
          $("oc-quick-ltp").textContent=money(selectedOption.market.ltp);
          $("oc-quick-iv").textContent=fmtIv(selectedOption.greeks.iv);
          $("oc-quick-delta").textContent=number(selectedOption.greeks.delta,4);
          $("oc-quick-gamma").textContent=number(selectedOption.greeks.gamma,5);
          $("oc-quick-theta").textContent=number(selectedOption.greeks.theta,4);
          $("oc-quick-vega").textContent=number(selectedOption.greeks.vega,4);
          $("oc-quick-oi").textContent=number(selectedOption.market.oi,0);
        }
      }
    }catch(error){if(request===chainSeq){setStatus(error.message||"Option chain refresh failed.","error");setFeed("UNAVAILABLE","error");}}
    finally{if(request===chainSeq&&!silent)refresh.disabled=false;}
  }
  function startAutoRefresh(){
    if(autoRefresh)clearInterval(autoRefresh);
    autoRefresh=setInterval(()=>{if(document.visibilityState==="visible"&&selectedUnderlying&&expiry.value)loadChain({silent:true});},10000);
  }
  async function submitPaperOrder(side){
    if(orderBusy||!selectedOption)return;
    if(!authReady()){setStatus("Sign in to submit paper orders.","error");return;}
    const lots=Number($("oc-order-lots").value),contract=selectedOption.contract,uid=connector().getUserId();
    if(!Number.isSafeInteger(lots)||lots<1||lots>10000){$("oc-order-status").textContent="Enter a whole number of lots from 1 to 10,000.";return;}
    if(!window.crypto?.randomUUID){$("oc-order-status").textContent="Secure order ID generation is not available in this browser.";return;}
    const fingerprint=[uid,selectedOption.key,side,lots].join("|");
    let pending=null;
    try{pending=JSON.parse(sessionStorage.getItem(pendingStorageKey)||"null");}catch(_){}
    if(pending&&pending.fingerprint!==fingerprint){$("oc-order-status").textContent="A previous order response is uncertain. Retry that same contract, side and lot quantity first.";return;}
    const idempotencyKey=pending?.idempotencyKey||window.crypto.randomUUID();
    if(!window.confirm(side+" "+lots+" lot(s) of "+(contract.trading_symbol||contract.instrument_key)+" as a PAPER MARKET order? No real broker order will be sent."))return;
    if(!pending){try{sessionStorage.setItem(pendingStorageKey,JSON.stringify({fingerprint,idempotencyKey}));}catch(_){$("oc-order-status").textContent="Session storage unavailable. No order was sent.";return;}}
    orderBusy=true;["oc-buy","oc-sell","oc-short-buy","oc-short-sell"].forEach(id=>$(id).disabled=true);$("oc-order-status").textContent="Checking fresh Upstox quote and processing simulated order…";
    try{
      const auth=await authHeaders();
      const response=await fetch(gateway+"/paper/derivative/orders",{method:"POST",headers:{...auth.headers,"Content-Type":"application/json"},body:JSON.stringify({instrument_key:selectedOption.key,side,lots,idempotency_key:idempotencyKey})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok){if(response.status>=400&&response.status<500)sessionStorage.removeItem(pendingStorageKey);throw new Error(data.error||"Paper option order rejected.");}
      if(connector().getUserId()!==uid)throw new Error("Account changed while order was processing.");
      if(typeof data.orderId!=="string"||!Number.isSafeInteger(data.quantity)||data.quantity<1||!Number.isSafeInteger(data.executionPricePaise)||data.executionPricePaise<1)throw new Error("Order receipt could not be verified. Retry the same request to check its result.");
      sessionStorage.removeItem(pendingStorageKey);
      $("oc-order-status").dataset.state="success";
      $("oc-order-status").textContent="SIMULATED "+side+" FILLED · "+(data.tradingSymbol||contract.trading_symbol)+" · "+number(data.quantity,0)+" units · "+money(data.executionPricePaise/100)+" · Paper only.";
    }catch(error){$("oc-order-status").dataset.state="error";$("oc-order-status").textContent=error.message||"Paper order failed.";}
    finally{orderBusy=false;["oc-buy","oc-sell","oc-short-buy","oc-short-sell"].forEach(id=>$(id).disabled=!selectedOption);}
  }
  async function submitShortMarketOrder(side){
    if(orderBusy||!selectedOption)return;
    if(!authReady()){setStatus("Sign in and connect Upstox before submitting a Short Options order.","error");return;}
    if(!["BUY","SELL"].includes(side))return;
    const lots=Number($("oc-order-lots").value),contract=selectedOption.contract,uid=connector().getUserId();
    const product=$("oc-short-product").value==="I"?"I":"D";
    if(!Number.isSafeInteger(lots)||lots<1||lots>10000){$("oc-order-status").textContent="Enter a whole number of lots from 1 to 10,000.";return;}
    if(!window.crypto?.randomUUID){$("oc-order-status").textContent="Secure order ID generation is unavailable. No order was sent.";return;}
    const fingerprint=[uid,"SHORT",selectedOption.key,side,lots,product].join("|");
    const shortPendingKey=pendingStorageKey+":short:"+uid;
    const legacyShortPendingKey=pendingStorageKey+":short";
    let pending=null;
    try{
      const scoped=sessionStorage.getItem(shortPendingKey);
      if(scoped)pending=JSON.parse(scoped);
      else{
        const legacy=sessionStorage.getItem(legacyShortPendingKey);
        const legacyPending=legacy?JSON.parse(legacy):null;
        if(legacyPending?.fingerprint?.startsWith(uid+"|")){
          pending=legacyPending;
          sessionStorage.setItem(shortPendingKey,JSON.stringify(pending));
          sessionStorage.removeItem(legacyShortPendingKey);
        }
      }
    }catch(_){}
    if(pending&&pending.fingerprint!==fingerprint){$("oc-order-status").textContent="A previous Short Options response is uncertain. Retry that same contract, side, lots and product first.";return;}
    const idempotencyKey=pending?.idempotencyKey||window.crypto.randomUUID();
    const action=side==="SELL"?"SELL TO OPEN SHORT":"BUY TO CLOSE SHORT";
    if(!window.confirm(action+" · "+lots+" lot(s) of "+(contract.trading_symbol||contract.instrument_key)+" as a PAPER MARKET order? BUY only closes an existing short; SELL opens/increases a short. No real broker order will be sent."))return;
    if(!pending){try{sessionStorage.setItem(shortPendingKey,JSON.stringify({fingerprint,idempotencyKey}));}catch(_){$("oc-order-status").textContent="Session storage unavailable. No order was sent.";return;}}
    orderBusy=true;
    ["oc-buy","oc-sell","oc-short-buy","oc-short-sell"].forEach(id=>$(id).disabled=true);
    $("oc-order-status").dataset.state="info";
    $("oc-order-status").textContent="Verifying fresh Upstox quote"+(side==="SELL"?" and opening margin":"")+" before simulated Short Options settlement…";
    try{
      const auth=await authHeaders();
      const response=await fetch(gateway+"/paper/derivative/short-market-orders",{
        method:"POST",
        headers:{...auth.headers,"Content-Type":"application/json"},
        body:JSON.stringify({instrument_key:selectedOption.key,side,lots,product,idempotency_key:idempotencyKey})
      });
      const data=await response.json().catch(()=>({}));
      if(!response.ok){if(response.status>=400&&response.status<500)sessionStorage.removeItem(shortPendingKey);throw new Error(data.error||"Short Options MARKET order rejected.");}
      if(connector().getUserId()!==uid)throw new Error("Account changed while order was processing.");
      if(typeof data.orderId!=="string"||!Number.isSafeInteger(data.quantity)||data.quantity<1||!Number.isSafeInteger(data.executionPricePaise)||data.executionPricePaise<1)
        throw new Error("Short Options receipt could not be verified. Retry the same request to check its result.");
      sessionStorage.removeItem(shortPendingKey);
      window.dispatchEvent(new Event("zenura:paper-order-settled"));
      $("oc-order-status").dataset.state="success";
      $("oc-order-status").textContent="PAPER SHORT "+side+" "+(side==="SELL"?"OPENED":"CLOSED")+" · "+(data.tradingSymbol||contract.trading_symbol)+" · "+number(data.quantity,0)+" units · "+money(data.executionPricePaise/100)+" · "+(data.idempotentReplay?"Confirmed prior fill":"FILLED")+" · Margin "+money((side==="SELL"?(data.marginAddedPaise||0):(data.marginReleasedPaise||0))/100)+" · Simulation only.";
    }catch(error){$("oc-order-status").dataset.state="error";$("oc-order-status").textContent=error.message||"Short Options MARKET order failed.";}
    finally{
      orderBusy=false;
      $("oc-buy").disabled=!selectedOption;$("oc-sell").disabled=!selectedOption;
      $("oc-short-buy").disabled=!selectedOption;$("oc-short-sell").disabled=!selectedOption;
    }
  }
  searchButton.addEventListener("click",()=>searchUnderlying(query.value));
  query.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();searchUnderlying(query.value);}});
  root.querySelectorAll("[data-oc-symbol]").forEach(button=>button.addEventListener("click",()=>{query.value=button.dataset.ocSymbol;searchUnderlying(query.value);}));
  expiry.addEventListener("change",()=>{selectedOption=null;$("oc-quick-actions").hidden=true;loadChain();});
  range.addEventListener("change",renderChain);display.addEventListener("change",renderChain);
  refresh.addEventListener("click",()=>{if(selectedUnderlying)loadContracts();});
  $("oc-quick-close").addEventListener("click",()=>{$("oc-quick-actions").hidden=true;selectedOption=null;renderChain();});
  $("oc-buy").addEventListener("click",()=>submitPaperOrder("BUY"));
  $("oc-sell").addEventListener("click",()=>submitPaperOrder("SELL"));
  $("oc-short-buy").addEventListener("click",()=>submitShortMarketOrder("BUY"));
  $("oc-short-sell").addEventListener("click",()=>submitShortMarketOrder("SELL"));
  document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible"&&selectedUnderlying&&expiry.value)loadChain({silent:true});});
  startAutoRefresh();
  if(!gateway)setStatus("Market gateway URL is not configured.","error");
  else if(connector()?.getIdToken&&connector()?.getUserId?.())refreshBrokerStatus();
  else{setFeed("SIGN IN REQUIRED","idle");setStatus("Sign in, then connect your Upstox broker account.");}
})();