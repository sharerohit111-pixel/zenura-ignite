/* Indian Stock Market terminal — official instrument master and verified live feed only. */
(function(){
  'use strict';
  const tabs=[...document.querySelectorAll('[data-list]')];
  const title=document.getElementById('selected-name');
  const symbol=document.getElementById('selected-symbol');
  const price=document.getElementById('selected-price');
  const search=document.getElementById('instrument-search');
  const list=document.getElementById('instrument-list');
  const gateway=(document.querySelector('meta[name="market-gateway-url"]')?.content||'').trim().replace(/\/+$/,'');
  const labels={indices:'Indices',equities:'Equities',futures:'Futures',options:'Options'};
  let activeList='indices',items=[],selected=null,streamAbort=null,debounce=null,reconnectTimer=null,staleTimer=null,reconnectAttempt=0,lastQuoteText='',instrumentLoadSeq=0;
  let instrumentPage=0,instrumentTotalPages=1,instrumentQuery='';
  const instrumentMore=document.createElement('button');
  instrumentMore.type='button';instrumentMore.textContent='LOAD MORE INSTRUMENTS';
  instrumentMore.style.cssText='display:none;width:100%;margin:8px 0;padding:11px;border:1px solid #49617e;border-radius:9px;background:transparent;color:inherit;font-weight:700;';
  list.insertAdjacentElement('afterend',instrumentMore);
  instrumentMore.addEventListener('click',()=>loadInstruments({append:true}));
  const defaultQueries={indices:'NIFTY',equities:'RELIANCE',futures:'NIFTY',options:'NIFTY'};
  function clearFeedTimers(){if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}if(staleTimer){clearTimeout(staleTimer);staleTimer=null;}}
  function message(text){list.textContent='';const el=document.createElement('div');el.className='empty';el.textContent=text;list.append(el);}
  function escapeText(v){return String(v??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
  function render(rows){
    list.textContent='';
    if(!rows.length){message('No instruments matched this search.');return;}
    rows.forEach(item=>{
      const b=document.createElement('button');b.type='button';b.className='instrument-row'+(selected?.instrument_key===item.instrument_key?' active':'');
      const n=document.createElement('b');n.textContent=item.trading_symbol||item.name||item.instrument_key;
      const d=document.createElement('small');const expiry=item.expiry?(typeof item.expiry==='number'||/^\d{10,13}$/.test(String(item.expiry))?new Date(Number(item.expiry)):new Date(String(item.expiry)+'T00:00:00')):null;d.textContent=[item.exchange,item.instrument_type,expiry&&!Number.isNaN(expiry.getTime())?expiry.toLocaleDateString('en-IN'):''].filter(Boolean).join(' · ');
      b.append(n,d);b.addEventListener('click',()=>select(item));list.append(b);
    });
  }
  async function loadInstruments({append=false}={}){
    const request=++instrumentLoadSeq,requestedList=activeList,typedQuery=search.value.trim();
    const requestedQuery=typedQuery||defaultQueries[requestedList]||'NIFTY';
    if(!append){instrumentPage=1;instrumentQuery=requestedQuery;items=[];}
    else if(requestedQuery!==instrumentQuery)return;
    const page=append?instrumentPage+1:1;
    if(!gateway){message('Market gateway URL is not configured yet.');return;}
    const connector=window.ZENURA_MARKET_CONNECTOR;
    if(!connector?.getIdToken||!connector?.getUserId?.()){message('Sign in to search Upstox instruments.');instrumentMore.style.display='none';return;}
    if(!append)message('Searching Upstox '+labels[requestedList]+'…');
    instrumentMore.disabled=true;instrumentMore.textContent='LOADING…';
    const params=new URLSearchParams({kind:requestedList,limit:'30',page:String(page),q:requestedQuery});
    try{
      const token=await connector.getIdToken();
      if(request!==instrumentLoadSeq||requestedList!==activeList||requestedQuery!==(search.value.trim()||defaultQueries[requestedList]||'NIFTY'))return;
      const response=await fetch(gateway+'/instruments?'+params.toString(),{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store'});
      if(!response.ok){const failure=await response.json().catch(()=>({}));throw new Error(failure.error||'Instrument service unavailable ('+response.status+').');}
      const data=await response.json();
      if(request!==instrumentLoadSeq||requestedList!==activeList||requestedQuery!==(search.value.trim()||defaultQueries[requestedList]||'NIFTY'))return;
      const rows=data.results||[];
      items=append?items.concat(rows):rows;
      instrumentPage=page;
      instrumentTotalPages=Number(data.page?.total_pages)||1;
      render(items);
      instrumentMore.style.display=instrumentPage<instrumentTotalPages?'block':'none';
      instrumentMore.disabled=false;instrumentMore.textContent='LOAD MORE INSTRUMENTS ('+instrumentPage+'/'+instrumentTotalPages+')';
    }catch(error){
      if(request===instrumentLoadSeq&&requestedList===activeList){
        if(!append)message(error.message||'Could not load instruments.');
        instrumentMore.style.display='none';
      }
      instrumentMore.disabled=false;instrumentMore.textContent='LOAD MORE INSTRUMENTS';
    }
  }
  const watchAdd=document.getElementById('watchlist-add'),watchStatus=document.getElementById('watchlist-status'),watchBody=document.getElementById('saved-watchlist'),watchSelect=document.getElementById('watchlist-select');
  let savedWatchlist=[],watchQuotes=new Map(),activeWatchlist=watchSelect.value,watchlistLoadSeq=0,watchQuoteSeq=0;
  async function loadWatchlistQuotes(){
    const request=++watchQuoteSeq,name=activeWatchlist,items=savedWatchlist.slice(),connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!gateway||!connector?.getIdToken||!uid||!items.length){watchQuotes.clear();renderSavedWatchlist();return;}
    watchStatus.textContent='Refreshing verified watchlist prices…';
    try{
      const token=await connector.getIdToken();
      if(request!==watchQuoteSeq||connector.getUserId()!==uid||name!==activeWatchlist)return;
      const response=await fetch(gateway+'/watchlist/quotes?name='+encodeURIComponent(name),{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Watchlist quotes unavailable.');
      if(request!==watchQuoteSeq||connector.getUserId()!==uid||name!==activeWatchlist)return;
      watchQuotes=new Map((data.quotes||[]).map(q=>[q.instrumentKey,q]));
      renderSavedWatchlist();
      const fresh=(data.quotes||[]).filter(q=>q.status==='fresh').length;
      watchStatus.textContent=fresh+' of '+savedWatchlist.length+' watchlist prices are fresh provider quotes. '+(fresh<savedWatchlist.length?'Some prices are stale or unavailable.':'');
    }catch(error){if(request!==watchQuoteSeq||connector.getUserId()!==uid||name!==activeWatchlist)return;watchStatus.textContent=error.message||'Watchlist quotes unavailable.';renderSavedWatchlist();}
  }
  let watchlistSaveQueue=Promise.resolve(),watchlistEditSeq=0;
  function saveWatchlist(){
    const name=activeWatchlist,keys=savedWatchlist.map(x=>x.instrument_key),edit=watchlistEditSeq,connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!gateway||!connector?.getIdToken||!uid){watchStatus.textContent='Sign in and configure the gateway to save your watchlist.';return Promise.resolve(false);}
    const write=async()=>{
      if(name!==activeWatchlist)return false;
      try{
        if(!connector?.getIdToken||connector.getUserId()!==uid) return false;
        watchStatus.textContent='Saving your private watchlist…';
        const token=await connector.getIdToken();
        if(name!==activeWatchlist||edit!==watchlistEditSeq||connector.getUserId()!==uid)return false;
        const response=await fetch(gateway+'/watchlist',{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({name,instrumentKeys:keys})});
        const data=await response.json();if(!response.ok)throw new Error(data.error||'Watchlist save failed.');
        if(name===activeWatchlist&&edit===watchlistEditSeq&&connector.getUserId()===uid)watchStatus.textContent=data.count+' of 50 instruments saved to your account.';
        return connector.getUserId()===uid&&edit===watchlistEditSeq;
      }catch(error){if(name===activeWatchlist&&edit===watchlistEditSeq&&connector.getUserId()===uid)watchStatus.textContent=error.message||'Watchlist save failed.';return false;}
    };
    const result=watchlistSaveQueue.then(write,write);
    watchlistSaveQueue=result.then(()=>undefined,()=>undefined);
    return result;
  }
  function renderSavedWatchlist(){
    watchBody.textContent='';
    if(!savedWatchlist.length){const empty=document.createElement('div');empty.className='empty';empty.textContent='No saved instruments yet.';watchBody.append(empty);}
    savedWatchlist.forEach(item=>{
      const row=document.createElement('div');row.className='saved-watch-row';
      const info=document.createElement('div');info.className='saved-watch-info';
      const pick=document.createElement('button');pick.type='button';pick.className='saved-watch-pick';pick.textContent=item.trading_symbol||item.name||item.instrument_key;pick.addEventListener('click',()=>select(item));
      const quote=watchQuotes.get(item.instrument_key),detail=document.createElement('small');detail.className='saved-watch-quote';
      if(quote?.status==='fresh'){
        const change=Number(quote.netChange||0),pct=quote.changePercent;
        detail.textContent='₹'+Number(quote.lastPrice).toLocaleString('en-IN',{maximumFractionDigits:2})+' · '+(change>0?'+':'')+change.toFixed(2)+(pct===null?'':' ('+(pct>0?'+':'')+pct.toFixed(2)+'%)');
        detail.classList.add(change>0?'positive':change<0?'negative':'neutral');
      }else detail.textContent=quote?'STALE / UNAVAILABLE':'Price not refreshed';
      info.append(pick,detail);
      const remove=document.createElement('button');remove.type='button';remove.className='saved-watch-remove';remove.textContent='REMOVE';remove.setAttribute('aria-label','Remove '+(item.trading_symbol||item.instrument_key)+' from watchlist');remove.addEventListener('click',async()=>{const previous=savedWatchlist;savedWatchlist=savedWatchlist.filter(x=>x.instrument_key!==item.instrument_key);const edit=++watchlistEditSeq;renderSavedWatchlist();if(!await saveWatchlist()&&edit===watchlistEditSeq){savedWatchlist=previous;watchlistEditSeq++;renderSavedWatchlist();}});
      row.append(info,remove);watchBody.append(row);
    });
    watchAdd.disabled=!selected||savedWatchlist.some(x=>x.instrument_key===selected.instrument_key)||savedWatchlist.length>=50||!window.ZENURA_MARKET_CONNECTOR?.getIdToken||!window.ZENURA_MARKET_CONNECTOR?.getUserId?.();
  }
  async function loadSavedWatchlist(){
    const request=++watchlistLoadSeq,name=activeWatchlist,connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();if(!gateway||!connector?.getIdToken||!uid)return;
    try{
      const token=await connector.getIdToken();
      if(request!==watchlistLoadSeq||connector.getUserId()!==uid||name!==activeWatchlist)return;
      const response=await fetch(gateway+'/watchlist?name='+encodeURIComponent(name),{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
      const data=await response.json();if(!response.ok)throw new Error(data.error||'Watchlist unavailable');
      if(request!==watchlistLoadSeq||connector.getUserId()!==uid||name!==activeWatchlist)return;
      savedWatchlist=data.items||[];renderSavedWatchlist();await loadWatchlistQuotes();
    }catch(error){if(request===watchlistLoadSeq&&connector.getUserId()===uid&&name===activeWatchlist)watchStatus.textContent=error.message||'Watchlist could not be loaded.';}
  }
  watchSelect.addEventListener('change',async()=>{activeWatchlist=watchSelect.value;watchlistLoadSeq++;watchQuoteSeq++;watchlistEditSeq++;savedWatchlist=[];watchQuotes.clear();renderSavedWatchlist();await loadSavedWatchlist();});
  watchAdd.addEventListener('click',async()=>{
    if(!selected||savedWatchlist.some(x=>x.instrument_key===selected.instrument_key)||savedWatchlist.length>=50)return;
    const previous=savedWatchlist;savedWatchlist=[...savedWatchlist,selected];const edit=++watchlistEditSeq;renderSavedWatchlist();if(!await saveWatchlist()){if(edit===watchlistEditSeq){savedWatchlist=previous;watchlistEditSeq++;renderSavedWatchlist();}}else if(edit===watchlistEditSeq)await loadWatchlistQuotes();
  });
  const watchRefresh=document.getElementById('watchlist-refresh');
  watchRefresh.addEventListener('click',loadWatchlistQuotes);
  const paperProductMode=document.getElementById('paper-product-mode'),paperCash=document.getElementById('paper-cash'),paperRealized=document.getElementById('paper-realized'),paperAccountStatus=document.getElementById('paper-account-status'),paperOrderStatus=document.getElementById('paper-order-status'),paperQuantity=document.getElementById('paper-quantity'),paperBuy=document.getElementById('paper-buy'),paperSell=document.getElementById('paper-sell');
  function inrPaise(value){const amount=Number(value||0)/100,formatted=Math.abs(amount).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});return amount<0?'-₹'+formatted:'₹'+formatted;}
  let paperAccountRequest=0;
  async function loadPaperAccount(){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.(),request=++paperAccountRequest;
    if(!gateway||!connector?.getIdToken||!uid)return;
    try{
      const token=await connector.getIdToken();if(request!==paperAccountRequest||connector.getUserId()!==uid)return;
      const response=await fetch(gateway+'/paper/account',{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
      const data=await response.json();if(request!==paperAccountRequest||connector.getUserId()!==uid)return;if(!response.ok)throw new Error(data.error||'Paper account unavailable');
      paperCash.textContent=inrPaise(data.cashPaise);paperRealized.textContent=inrPaise(paperProductMode?.value==='INTRADAY'?(data.intradayRealizedPnlPaise??0):(data.deliveryRealizedPnlPaise??data.realizedPnlPaise));
      paperAccountStatus.textContent='Separate Indian-market virtual account · No real funds';
      updatePaperButtons();
    }catch(error){if(request===paperAccountRequest&&connector.getUserId()===uid)paperAccountStatus.textContent=error.message||'Paper account not ready';}
  }
  const paperMarketValue=document.getElementById('paper-market-value'),paperUnrealized=document.getElementById('paper-unrealized'),paperEquity=document.getElementById('paper-equity'),paperPortfolioStatus=document.getElementById('paper-portfolio-status'),paperPositions=document.getElementById('paper-positions'),paperHistory=document.getElementById('paper-history'),paperRefresh=document.getElementById('refresh-paper-portfolio'),paperHistoryMore=document.getElementById('paper-history-more'),paperHistoryStatus=document.getElementById('paper-history-status');
  function tableMessage(body,columns,message){body.textContent='';const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=columns;td.textContent=message;tr.append(td);body.append(tr);}
  function signedMoney(value){const n=Number(value||0);return (n>0?'+':n<0?'−':'')+inrPaise(Math.abs(n));}
  let currentProtectiveOrders=[];
  const positionExitPendingStorageKey='zenura-position-exit-pending-v1';
  let positionExitDialog=null,positionExitCurrent=null,positionExitSubmitting=false;
  
  function ensurePositionExitDialog(){
    if(positionExitDialog)return positionExitDialog;
    const dialog=document.createElement('dialog');dialog.className='position-exit-dialog';
    dialog.innerHTML='<form method="dialog" class="position-exit-card"><header><div><small class="position-exit-kind">PAPER POSITION</small><h2>Exit Order Ticket</h2></div><button type="button" class="position-exit-close" aria-label="Close">×</button></header><p class="position-exit-symbol"></p><p class="position-exit-summary"></p><fieldset><legend>Exit order type</legend><label><input type="radio" name="position-exit-type" value="MARKET" checked> MARKET</label><label><input type="radio" name="position-exit-type" value="LIMIT"> LIMIT</label></fieldset><label class="position-exit-field">Exit quantity <input class="position-exit-quantity" type="number" min="1" step="1" required></label><label class="position-exit-field position-exit-limit-field" hidden>Limit price (₹) <input class="position-exit-limit-price" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="Enter limit price"></label><p class="position-exit-hint"></p><p class="position-exit-status" role="status" aria-live="polite"></p><footer><button type="button" class="position-exit-cancel">CANCEL</button><button type="submit" class="position-exit-submit">PLACE EXIT</button></footer></form>';
    document.body.append(dialog);positionExitDialog=dialog;
    const form=dialog.querySelector('form'),limitField=dialog.querySelector('.position-exit-limit-field'),limit=dialog.querySelector('.position-exit-limit-price'),status=dialog.querySelector('.position-exit-status');
    const close=()=>{if(!positionExitSubmitting)dialog.close();};
    dialog.querySelector('.position-exit-close').addEventListener('click',close);
    dialog.querySelector('.position-exit-cancel').addEventListener('click',close);
    dialog.querySelectorAll('[name="position-exit-type"]').forEach(input=>input.addEventListener('change',()=>{
      const isLimit=dialog.querySelector('[name="position-exit-type"]:checked').value==='LIMIT';
      limitField.hidden=!isLimit;limit.required=isLimit;
      status.textContent='';
    }));
    form.addEventListener('submit',async event=>{
      event.preventDefault();if(positionExitSubmitting||!positionExitCurrent)return;
      const position=positionExitCurrent,quantity=Number(dialog.querySelector('.position-exit-quantity').value);
      const type=dialog.querySelector('[name="position-exit-type"]:checked').value;
      const limitPaise=Math.round(Number(limit.value)*100);
      const lotSize=position.asset==='EQUITY'?1:Number(position.lotSize);
      const available=Number(position.availableExitQuantity);
      if(!Number.isSafeInteger(quantity)||quantity<1||quantity>available||quantity%lotSize!==0){status.textContent=position.asset==='EQUITY'?'Enter a whole-share quantity within the available position.':'Enter a whole-lot quantity within the available position.';return;}
      if(type==='LIMIT'&&(!Number.isFinite(Number(limit.value))||!Number.isSafeInteger(limitPaise)||limitPaise<1)){status.textContent='Enter a valid positive LIMIT price.';return;}
      if(position.asset==='EQUITY'&&currentProtectiveOrders.some(x=>x.instrumentKey===position.instrumentKey&&x.product===position.product&&['ACTIVE','TRIGGERED'].includes(x.status))){status.textContent='Cancel the active Stop Loss / Target first to release reserved shares.';return;}
      positionExitSubmitting=true;const submit=dialog.querySelector('.position-exit-submit');submit.disabled=true;status.textContent='Submitting '+type+' paper exit…';
      try{
        await executePositionExit(position,quantity,type,limitPaise);
        status.textContent=type==='MARKET'?'MARKET EXIT FILLED · Paper simulation only.':'LIMIT EXIT ACCEPTED · Paper simulation only.';
        await loadPaperAccount();await refreshPaperViews();
        setTimeout(()=>{if(dialog.open)dialog.close();},type==='MARKET'?700:1100);
      }catch(error){status.textContent=error.message||'Paper position exit failed.';}
      finally{positionExitSubmitting=false;submit.disabled=false;}
    });
    return dialog;
  }
  function submitPositionExit(position,button){
    if(button?.disabled)return;
    const dialog=ensurePositionExitDialog(),p={...position};
    const quantity=Math.abs(Number(p.quantity??p.netQuantity));
    const lotSize=p.asset==='EQUITY'?1:Number(p.lotSize);
    if(!p.instrumentKey||!Number.isSafeInteger(quantity)||quantity<1||!Number.isSafeInteger(lotSize)||lotSize<1){paperPortfolioStatus.textContent='Position identity, quantity or verified lot size is invalid; exit was blocked.';return;}
    if(p.asset==='EQUITY'&&currentProtectiveOrders.some(x=>x.instrumentKey===p.instrumentKey&&x.product===p.product&&['ACTIVE','TRIGGERED'].includes(x.status))){paperPortfolioStatus.textContent='Cancel the active Stop Loss / Target first to release reserved shares.';return;}
    const available=quantity-(quantity%lotSize);
    if(available<lotSize){paperPortfolioStatus.textContent='No complete lot is available to exit.';return;}
    p.availableExitQuantity=available;positionExitCurrent=p;
    dialog.querySelector('.position-exit-kind').textContent=p.asset+' POSITION';
    dialog.querySelector('.position-exit-symbol').textContent=p.tradingSymbol||p.instrumentKey;
    dialog.querySelector('.position-exit-summary').textContent='Open: '+quantity+' units · Available to exit: '+available+(p.asset==='EQUITY'?'':' · Lot size: '+lotSize);
    const qty=dialog.querySelector('.position-exit-quantity');qty.min=String(lotSize);qty.max=String(available);qty.step=String(lotSize);qty.value=String(available);
    const limitRadio=dialog.querySelector('[value="LIMIT"]');
    limitRadio.disabled=false;
    dialog.querySelector('.position-exit-limit-field').hidden=true;dialog.querySelector('.position-exit-limit-price').required=false;dialog.querySelector('.position-exit-limit-price').value='';
    dialog.querySelector('[value="MARKET"]').checked=true;
    dialog.querySelector('.position-exit-hint').textContent=p.asset==='EQUITY'?'Choose MARKET or LIMIT and edit the number of shares.': 'Quantity must be a multiple of '+lotSize+'. Choose MARKET or LIMIT.';
    dialog.querySelector('.position-exit-status').textContent='';
    dialog.showModal();
  }
  async function executePositionExit(position,quantity,orderType,limitPricePaise){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!gateway||!uid||!connector?.getIdToken)throw new Error('Sign in and connect your Upstox account before exiting a position.');
    if(!window.crypto?.randomUUID||!window.ZenuraPaperOrderRetryPolicy)throw new Error('Secure order retry protection is unavailable. Reload before exiting.');
    const token=await connector.getIdToken();if(connector.getUserId()!==uid)throw new Error('Account changed. Sign in again before retrying.');
    const key=position.instrumentKey,lotSize=position.asset==='EQUITY'?1:Number(position.lotSize),lots=quantity/lotSize;
    let url,body;
    if(position.asset==='EQUITY'){
      const netQuantity=Number(position.netQuantity??position.quantity);
      if(!Number.isSafeInteger(netQuantity)||netQuantity<=0)throw new Error('Only a long Equity holding can be exited by the supported SELL flow.');
      url='/paper/orders';body={instrument_key:key,side:'SELL',quantity,product:position.product,order_type:orderType};
    }else if(position.asset==='OPTIONS'){
      if(Number(position.netQuantity??position.quantity)<=0)throw new Error('Only a long CE/PE position can be exited by the supported SELL flow.');
      if(!Number.isSafeInteger(lotSize)||lotSize<1||!Number.isSafeInteger(lots)||lots<1)throw new Error('Verified Options lot size is missing or quantity is not a whole number of lots.');
      url=orderType==='LIMIT'?'/paper/derivative/limit-orders':'/paper/derivative/orders';body={instrument_key:key,side:'SELL',lots,order_type:orderType};
    }else if(position.asset==='FUTURES'){
      const net=Number(position.netQuantity);
      if(!Number.isSafeInteger(lotSize)||lotSize<1||!Number.isSafeInteger(lots)||lots<1||!Number.isSafeInteger(net)||net===0)throw new Error('Verified Futures lot size or signed position quantity is invalid.');
      url='/paper/futures/orders';body={instrument_key:key,side:net>0?'SELL':'BUY',lots,product:position.product,order_type:orderType};
    }else throw new Error('Unsupported position type.');
    if(orderType==='LIMIT')body.limit_price_paise=limitPricePaise;
    const retry=window.ZenuraPaperOrderRetryPolicy,storageKey=retry.userScopedStorageKey(positionExitPendingStorageKey,uid);
    if(!storageKey)throw new Error('Could not identify the signed-in account for safe exit retry.');
    const fingerprint=JSON.stringify({asset:position.asset,instrumentKey:key,quantity,product:position.product||null,netQuantity:position.netQuantity??null,orderType,limitPricePaise:orderType==='LIMIT'?limitPricePaise:null});
    const pending=retry.readPendingPaperOrder(pendingOrderStorage,storageKey);let pendingKey=pending?.key||null;
    if(pendingKey&&!retry.canRetryPendingPaperOrder(pending.fingerprint,fingerprint))throw new Error('A previous exit response is uncertain. Retry the same position, quantity and order type first.');
    if(!pendingKey){pendingKey=window.crypto.randomUUID();if(!retry.writePendingPaperOrder(pendingOrderStorage,storageKey,{key:pendingKey,fingerprint}))throw new Error('Safe exit retry storage is unavailable. No exit order was sent.');}
    body.idempotency_key=pendingKey;
    const response=await fetch(gateway+url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(body),cache:'no-store'});
    const data=await response.json().catch(()=>({}));
    if(connector.getUserId()!==uid)throw new Error('Account changed while the exit was processing. Verify from the original account.');
    if(!response.ok){if((response.status>=400&&response.status<500)||response.status===503)retry.clearPendingPaperOrder(pendingOrderStorage,storageKey);throw new Error(data.error||'Paper exit order was rejected.');}
    if(data.simulationOnly!==true||typeof data.orderId!=='string')throw new Error('Exit response failed Paper Trading verification. Retry the same exit to safely verify its result.');
    if(orderType==='MARKET'&&(!Number.isSafeInteger(data.executionPricePaise)||data.executionPricePaise<1))throw new Error('Market exit receipt is incomplete. Retry the same exit to verify the result.');
    retry.clearPendingPaperOrder(pendingOrderStorage,storageKey);
    const status=position.asset==='EQUITY'?paperOrderStatus:position.asset==='OPTIONS'?optionStatus:futuresOrderStatus;
    if(status)status.textContent='EXIT '+(data.status||'accepted')+' · '+quantity+' units · '+orderType+' · Paper only.';
  }
  async function createPositionProtection(position,triggerType,button){
    if(button?.disabled)return;
    if(position.asset!=='EQUITY')return;
    if(!protectiveWorkerEnabled){paperPortfolioStatus.textContent='Equity protective execution is not enabled on this gateway; no trigger was sent.';return;}
    if(currentProtectiveOrders.some(x=>x.instrumentKey===position.instrumentKey&&x.product===position.product&&['ACTIVE','TRIGGERED'].includes(x.status))){paperPortfolioStatus.textContent='Cancel the existing active Stop Loss / Target before creating its replacement.';return;}
    if(!window.crypto?.randomUUID){paperPortfolioStatus.textContent='Secure protective-order identity is unavailable in this browser.';return;}
    const raw=window.prompt((triggerType==='STOP_LOSS'?'Stop Loss':'Target')+' price in ₹ per share:');
    if(raw===null)return;
    const rupees=Number(raw),triggerPricePaise=Math.round(rupees*100);
    if(!Number.isFinite(rupees)||rupees<=0||!Number.isSafeInteger(triggerPricePaise)||triggerPricePaise<1){paperPortfolioStatus.textContent='Enter a valid positive trigger price.';return;}
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!uid||!connector?.getIdToken)return;
    if(button){button.disabled=true;button.textContent='SAVING…';}
    try{
      const token=await connector.getIdToken();if(connector.getUserId()!==uid)throw new Error('Account changed. Sign in again.');
      const response=await fetch(gateway+'/paper/protective-orders',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({order_id:window.crypto.randomUUID(),instrument_key:position.instrumentKey,product:position.product,trigger_type:triggerType,trigger_price_paise:triggerPricePaise,quantity:position.quantity}),cache:'no-store'});
      const data=await response.json().catch(()=>({}));if(!response.ok)throw new Error(data.error||'Protective order could not be created.');
      paperPortfolioStatus.textContent=triggerType+' created for '+(position.tradingSymbol||position.instrumentKey)+' · '+inrPaise(triggerPricePaise)+' · Paper only.';
      await loadProtectiveOrders();await refreshPaperViews();
    }catch(error){paperPortfolioStatus.textContent=error.message||'Protective order failed.';}
    finally{if(button){button.disabled=false;button.textContent=triggerType==='STOP_LOSS'?'STOP LOSS':'TARGET';}}
  }
  function positionActionButton(label,handler,disabled=false){
    const button=document.createElement('button');button.type='button';button.className='position-action-button';button.textContent=label;button.disabled=disabled;
    button.addEventListener('click',()=>handler(button));return button;
  }
  let paperPortfolioRequest=0;
  async function loadPaperPortfolio(){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.(),request=++paperPortfolioRequest;
    if(!gateway||!connector?.getIdToken||!uid)return;
    paperPortfolioStatus.textContent='Refreshing verified market valuation…';
    try{
      const token=await connector.getIdToken();if(request!==paperPortfolioRequest||connector.getUserId()!==uid)return;
      const product=paperProductMode?.value==='INTRADAY'?'INTRADAY':'DELIVERY';
      const response=await fetch(gateway+'/paper/portfolio?product='+product,{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
      const data=await response.json();if(request!==paperPortfolioRequest||connector.getUserId()!==uid)return;if(!response.ok)throw new Error(data.error||'Portfolio valuation unavailable');
      paperMarketValue.textContent=inrPaise(data.marketValuePaise);paperUnrealized.textContent=signedMoney(data.unrealizedPnlPaise);paperEquity.textContent=inrPaise(data.equityPaise);
      paperPortfolioStatus.textContent=data.valuationStatus==='fresh'?'All holdings valued from fresh Upstox quotes.':data.valuationStatus==='last_traded'?'Market closed · P&L uses the latest available traded prices.':data.valuationStatus==='no_open_positions'?'No open holdings.':'Some prices are unavailable; affected positions are excluded from totals ('+data.stalePositions+').';
      paperPositions.textContent='';
      if(!data.positions?.length)tableMessage(paperPositions,7,'No open holdings.');
      else data.positions.forEach(p=>{
        const tr=document.createElement('tr');
        [p.tradingSymbol,p.quantity,inrPaise(p.averagePricePaise),p.lastPricePaise===null?'STALE':inrPaise(p.lastPricePaise),p.marketValuePaise===null?'—':inrPaise(p.marketValuePaise),p.unrealizedPnlPaise===null?'—':signedMoney(p.unrealizedPnlPaise)].forEach(v=>{const td=document.createElement('td');td.textContent=String(v);tr.append(td);});
        const actions=document.createElement('td');actions.append(positionActionButton('EXIT',button=>submitPositionExit({...p,asset:'EQUITY',product},button)));
        actions.append(positionActionButton('STOP LOSS',button=>createPositionProtection({...p,asset:'EQUITY',product},'STOP_LOSS',button)));
        actions.append(positionActionButton('TARGET',button=>createPositionProtection({...p,asset:'EQUITY',product},'TARGET',button)));
        tr.append(actions);paperPositions.append(tr);
      });
    }catch(error){if(request===paperPortfolioRequest&&connector.getUserId()===uid)paperPortfolioStatus.textContent=error.message||'Portfolio refresh failed.';}
  }
  let paperHistoryCursor=null,paperHistoryHasMore=false,paperHistoryLoading=false,paperHistoryLoadSeq=0;
  async function loadPaperHistory({append=false}={}){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!gateway||!connector?.getIdToken||!uid)return;
    if(append&&(paperHistoryLoading||!paperHistoryHasMore||!paperHistoryCursor))return;
    const seq=++paperHistoryLoadSeq,cursor=paperHistoryCursor;paperHistoryLoading=true;paperHistoryMore.disabled=true;
    if(paperHistoryStatus)paperHistoryStatus.textContent=append?'Loading older orders…':'Loading latest orders…';
    try{
      const token=await connector.getIdToken();if(seq!==paperHistoryLoadSeq||connector.getUserId()!==uid)return;
      const params=new URLSearchParams({limit:'50'});
      if(append)params.set('cursor',cursor);
      const response=await fetch(gateway+'/paper/orders?'+params.toString(),{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
      const data=await response.json();if(seq!==paperHistoryLoadSeq||connector.getUserId()!==uid)return;if(!response.ok)throw new Error(data.error||'Order history unavailable');
      if(!append)paperHistory.textContent='';
      if(!data.orders?.length&&!append)tableMessage(paperHistory,10,'No paper orders yet.');
      else data.orders.forEach(order=>{
        const tr=document.createElement('tr'),date=order.createdAt?new Date(order.createdAt).toLocaleString('en-IN'):'—';
        [date,order.tradingSymbol,order.product==='INTRADAY'?'INTRADAY':'DELIVERY',order.side,order.orderType||'MARKET',order.quantity,Number.isSafeInteger(order.executionPricePaise)?inrPaise(order.executionPricePaise):'—',order.chargesBreakdown?.schedule_version?inrPaise(order.chargesPaise):'—',Number.isSafeInteger(order.realizedPnlPaise)?signedMoney(order.realizedPnlPaise):'—',order.status+' · SIM'].forEach(v=>{const td=document.createElement('td');td.textContent=String(v);tr.append(td);});
        paperHistory.append(tr);
      });
      paperHistoryCursor=data.nextCursor||null;
      paperHistoryHasMore=!!data.hasMore&&!!paperHistoryCursor;
      if(paperHistoryStatus)paperHistoryStatus.textContent=paperHistoryHasMore?'Showing '+paperHistory.children.length+' orders':'All available orders loaded';
      paperHistoryMore.disabled=!paperHistoryHasMore;
    }catch(error){
      if(seq===paperHistoryLoadSeq&&connector.getUserId()===uid){if(paperHistoryStatus)paperHistoryStatus.textContent='Could not load order history';if(!append)tableMessage(paperHistory,10,error.message||'Could not load order history.');}
    }finally{if(seq===paperHistoryLoadSeq&&connector.getUserId()===uid){paperHistoryLoading=false;paperHistoryMore.disabled=!paperHistoryHasMore;}}
  }
  paperHistoryMore?.addEventListener('click',()=>loadPaperHistory({append:true}));
  paperProductMode?.addEventListener('change',()=>{loadPaperAccount();refreshPaperViews();});
  let derivativePortfolioRequest=0,derivativePortfolioLoading=false;
  async function loadDerivativePortfolio(){
    if(derivativePortfolioLoading)return;
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    const request=++derivativePortfolioRequest;
    const body=document.getElementById('derivative-positions'),status=document.getElementById('derivative-portfolio-status');
    const marketValue=document.getElementById('derivative-market-value'),unrealized=document.getElementById('derivative-unrealized-pnl');
    if(!body||!status||!gateway||!connector?.getIdToken||!uid)return;
    derivativePortfolioLoading=true;
    status.textContent='Refreshing verified option quotes…';
    try{
      const token=await connector.getIdToken();
      if(request!==derivativePortfolioRequest||connector.getUserId()!==uid)return;
      const response=await fetch(gateway+'/paper/derivatives/portfolio',{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store'});
      const data=await response.json();
      if(request!==derivativePortfolioRequest||connector.getUserId()!==uid)return;
      if(!response.ok)throw new Error(data.error||'Derivative portfolio unavailable');
      body.textContent='';
      if(!data.positions?.length)tableMessage(body,7,'No open derivative positions.');
      else data.positions.forEach(p=>{
        const tr=document.createElement('tr');
        const values=[
          ['CONTRACT',p.tradingSymbol||p.instrumentKey],
          ['NET QTY',p.netQuantity],
          ['AVG COST',inrPaise(p.averagePricePaise)],
          ['LTP',p.marketPricePaise==null?'—':inrPaise(p.marketPricePaise)],
          ['MARKET VALUE',p.marketValuePaise==null?'—':inrPaise(Math.abs(p.marketValuePaise))],
          ['UNREALIZED P&L',p.unrealizedPnlPaise==null?'—':signedMoney(p.unrealizedPnlPaise)]
        ];
        values.forEach(([label,value],index)=>{
          const td=document.createElement('td');td.dataset.label=label;td.textContent=String(value);
          if(index===5&&Number.isSafeInteger(p.unrealizedPnlPaise))td.className=p.unrealizedPnlPaise>0?'derivative-pnl-positive':p.unrealizedPnlPaise<0?'derivative-pnl-negative':'derivative-pnl-flat';
          tr.append(td);
        });
        const actions=document.createElement('td');actions.dataset.label='ACTIONS';
        actions.append(positionActionButton('EXIT',button=>submitPositionExit({...p,asset:'OPTIONS',quantity:p.netQuantity},button)));
        const unavailable=document.createElement('small');unavailable.className='position-action-note';unavailable.textContent='F&O Stop Loss / Target not enabled';actions.append(unavailable);
        tr.append(actions);body.append(tr);
      });
      const fresh=['fresh','last_traded','no_open_positions'].includes(data.valuationStatus);
      if(marketValue)marketValue.textContent=fresh?inrPaise(data.marketValuePaise):'—';
      if(unrealized)unrealized.textContent=fresh?signedMoney(data.unrealizedPnlPaise):'—';
      const updated=new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
      status.textContent=data.stalePositions>0?(data.positions.length+' open F&O position(s) · Last-traded price unavailable for '+data.stalePositions+' position(s); positions remain listed for exit when quotes return.'):(fresh?(data.positions.length+' open F&O position(s) · '+(data.valuationStatus==='last_traded'?'Last traded prices (market closed)':'Fresh Upstox quotes')+' · Updated '+updated+' · Auto-refresh 10 sec'):'Option valuation unavailable · '+(data.valuationStatus||'price unavailable'));
    }catch(error){
      if(request===derivativePortfolioRequest&&connector.getUserId()===uid){
        status.textContent=error.message||'Derivative portfolio unavailable';
        if(marketValue)marketValue.textContent='—';
        if(unrealized)unrealized.textContent='—';
        if(!body.querySelector('tr'))tableMessage(body,7,'Open option positions could not be refreshed. Existing position records are preserved; retry when your Upstox connection is available.');
      }
    }finally{
      derivativePortfolioLoading=false;
    }
  }
  let derivativeHistoryRequest=0;
  async function loadDerivativeHistory(){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.(),request=++derivativeHistoryRequest;
    const body=document.getElementById('derivative-history');
    if(!body||!gateway||!connector?.getIdToken||!uid)return;
    tableMessage(body,6,'Loading F&O order history…');
    try{
      const token=await connector.getIdToken();
      if(request!==derivativeHistoryRequest||connector.getUserId()!==uid)return;
      const response=await fetch(gateway+'/paper/derivative/orders?limit=100',{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store'});
      const data=await response.json();
      if(request!==derivativeHistoryRequest||connector.getUserId()!==uid)return;
      if(!response.ok)throw new Error(data.error||'F&O order history unavailable');
      body.textContent='';
      if(!data.orders?.length)tableMessage(body,6,'No F&O orders recorded for this account yet.');
      else data.orders.forEach(order=>{
        const tr=document.createElement('tr'),date=order.createdAt?new Date(order.createdAt).toLocaleString('en-IN'):'—';
        [date,order.tradingSymbol||order.instrumentKey,order.side,order.lots,inrPaise(order.grossPaise),order.status+' · fees '+inrPaise(order.chargesPaise)+' · SIM'].forEach(v=>{const td=document.createElement('td');td.textContent=String(v);tr.append(td);});
        body.append(tr);
      });
    }catch(error){
      if(request===derivativeHistoryRequest&&connector.getUserId()===uid)tableMessage(body,6,error.message||'Could not load F&O order history.');
    }
  }
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible')loadDerivativePortfolio();
  });
  window.setInterval(()=>{
    if(document.visibilityState==='visible'&&window.ZENURA_MARKET_CONNECTOR?.getUserId?.())
      loadDerivativePortfolio();
  },10000);
  window.setInterval(()=>{if(document.visibilityState==='visible'&&window.ZENURA_MARKET_CONNECTOR?.getUserId?.())loadCombinedPortfolio();},30000);
  let futuresPortfolioRequest=0;
  async function loadFuturesPortfolio(){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.(),request=++futuresPortfolioRequest;
    const body=document.getElementById('futures-positions'),status=document.getElementById('futures-portfolio-status');
    if(!body||!status||!gateway||!connector?.getIdToken||!uid)return;
    try{
      const token=await connector.getIdToken();
      if(request!==futuresPortfolioRequest||connector.getUserId()!==uid)return;
      const response=await fetch(gateway+'/paper/futures/portfolio',{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store'});
      const data=await response.json();
      if(request!==futuresPortfolioRequest||connector.getUserId()!==uid)return;
      if(!response.ok)throw new Error(data.error||'Futures portfolio unavailable');
      body.textContent='';
      if(!data.positions?.length)tableMessage(body,8,'No open futures positions.');
      else data.positions.forEach(p=>{
        const tr=document.createElement('tr');
        [p.tradingSymbol||p.instrumentKey,p.product,p.netQuantity,inrPaise(p.averagePricePaise),p.marketPricePaise==null?'STALE':inrPaise(p.marketPricePaise),p.unrealizedPnlPaise==null?'—':signedMoney(p.unrealizedPnlPaise),inrPaise(p.marginReservedPaise)].forEach(v=>{const td=document.createElement('td');td.textContent=String(v);tr.append(td);});
        const actions=document.createElement('td');actions.append(positionActionButton('EXIT',button=>submitPositionExit({...p,asset:'FUTURES',quantity:Math.abs(p.netQuantity)},button)));
        const unavailable=document.createElement('small');unavailable.className='position-action-note';unavailable.textContent='F&O Stop Loss / Target not enabled';actions.append(unavailable);
        tr.append(actions);body.append(tr);
      });
      status.textContent=data.stalePositions>0?'Last-traded price unavailable for '+data.stalePositions+' of '+data.positions.length+' futures positions.':data.valuationStatus==='last_traded'?'Market closed · P&L uses latest available futures traded prices. Margin shown is the entry reservation estimate.':data.marginStatus==='entry_estimate'?'Fresh futures quotes · Margin shown is the entry reservation estimate.':'No open futures positions.';
    }catch(error){if(request===futuresPortfolioRequest&&connector.getUserId()===uid)status.textContent=error.message||'Futures portfolio unavailable';}
  }
  let combinedPortfolioRequest=0;
  async function loadCombinedPortfolio(){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.(),request=++combinedPortfolioRequest;
    const value=document.getElementById('combined-portfolio-unrealized'),status=document.getElementById('combined-portfolio-status');
    if(!value||!status||!gateway||!connector?.getIdToken||!uid)return;
    status.textContent='Refreshing combined Stock + F&O + Futures valuation…';
    try{
      const token=await connector.getIdToken();
      if(request!==combinedPortfolioRequest||connector.getUserId()!==uid)return;
      const headers={Authorization:'Bearer '+token,Accept:'application/json'};
      const urls=[
        gateway+'/paper/portfolio?product=DELIVERY',
        gateway+'/paper/portfolio?product=INTRADAY',
        gateway+'/paper/derivatives/portfolio',
        gateway+'/paper/futures/portfolio'
      ];
      const responses=await Promise.all(urls.map(url=>fetch(url,{headers,cache:'no-store'})));
      const data=await Promise.all(responses.map(response=>response.json()));
      if(request!==combinedPortfolioRequest||connector.getUserId()!==uid)return;
      const failed=responses.findIndex(response=>!response.ok);
      if(failed>=0)throw new Error(data[failed]?.error||'One portfolio segment could not be valued.');
      const fresh=x=>['fresh','last_traded','no_open_positions'].includes(x?.valuationStatus)&&!(Number(x?.stalePositions)>0);
      if(!data.every(fresh)){
        value.textContent='—';
        const stale=data.map((x,i)=>!fresh(x)?['Delivery','Intraday','Options','Futures'][i]:null).filter(Boolean);
        status.textContent='Combined P&L withheld: a valid last-traded price is unavailable for '+stale.join(', ')+'. Individual segment values remain below.';
        return;
      }
      const total=[0,1,2,3].reduce((sum,index)=>sum+Number(data[index].unrealizedPnlPaise||0),0);
      if(!Number.isSafeInteger(total))throw new Error('Combined P&L total is outside the supported range.');
      value.textContent=signedMoney(total);
      value.dataset.pnl=total>0?'positive':total<0?'negative':'flat';
      const updated=new Date().toLocaleTimeString('en-IN',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
      status.textContent='Delivery + Intraday stocks + Options + Futures · '+(data.some(x=>x.valuationStatus==='last_traded')?'Latest available traded prices':'All quotes fresh')+' · Updated '+updated;
    }catch(error){
      if(request===combinedPortfolioRequest&&connector.getUserId()===uid){
        value.textContent='—';
        status.textContent='Combined P&L unavailable: '+(error.message||'portfolio valuation failed')+'. Refresh to retry.';
      }
    }
  }
  let futuresHistoryRequest=0;
  async function loadFuturesHistory(){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.(),request=++futuresHistoryRequest;
    const body=document.getElementById('futures-history');
    if(!body||!gateway||!connector?.getIdToken||!uid)return;
    tableMessage(body,8,'Loading Futures order history…');
    try{
      const token=await connector.getIdToken();
      if(request!==futuresHistoryRequest||connector.getUserId()!==uid)return;
      const response=await fetch(gateway+'/paper/futures/orders?limit=100',{headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store'});
      const data=await response.json();
      if(request!==futuresHistoryRequest||connector.getUserId()!==uid)return;
      if(!response.ok)throw new Error(data.error||'Futures order history unavailable');
      body.textContent='';
      if(!data.orders?.length)tableMessage(body,8,'No Futures orders recorded for this account yet.');
      else data.orders.forEach(order=>{
        const tr=document.createElement('tr'),date=order.createdAt?new Date(order.createdAt).toLocaleString('en-IN'):'—';
        [date,order.tradingSymbol||order.instrumentKey,order.side,order.product,order.quantity/(order.lotSize||1),order.executionPricePaise==null?'—':inrPaise(order.executionPricePaise),inrPaise(order.chargesPaise),order.status+' · SIM'].forEach(v=>{const td=document.createElement('td');td.textContent=String(v);tr.append(td);});
        body.append(tr);
      });
    }catch(error){
      if(request===futuresHistoryRequest&&connector.getUserId()===uid)tableMessage(body,8,error.message||'Could not load Futures order history.');
    }
  }
  async function refreshPaperViews(){await Promise.all([loadPaperPortfolio(),loadPaperHistory(),loadDerivativePortfolio(),loadDerivativeHistory(),loadFuturesPortfolio(),loadFuturesHistory(),loadCombinedPortfolio()]);}
  paperRefresh.addEventListener('click',refreshPaperViews);

  let paperOrderSubmitting=false,paperOrderSubmitSeq=0;
  function isCashEquityInstrument(item){
    if(!item)return false;
    const segment=String(item.segment||item.instrument_key||'').split('|')[0].toUpperCase();
    const type=String(item.instrument_type||'').toUpperCase();
    return ['NSE_EQ','BSE_EQ'].includes(segment)&&(!type||type==='EQ'||type==='EQUITY');
  }
  function updatePaperButtons(){
    const connector=window.ZENURA_MARKET_CONNECTOR;
    const cashEquity=isCashEquityInstrument(selected);
    const authenticated=!!connector?.getIdToken&&!!connector?.getUserId?.();
    const allowed=!paperOrderSubmitting&&cashEquity&&authenticated&&!!gateway;
    paperBuy.disabled=!allowed;paperSell.disabled=!allowed;
    if(allowed&&/^Sign in to place a private paper order\.?$/.test(paperOrderStatus.textContent.trim())){
      paperOrderStatus.textContent='Ready · '+(selected.trading_symbol||selected.name||selected.instrument_key)+' · Paper order only. Verify the live quote before buying or selling.';
    }else if(!paperOrderSubmitting&&!allowed&&selected&&cashEquity&&!authenticated){
      paperOrderStatus.textContent='Your market session is not ready. Sign in again to place a private paper order.';
    }else if(!paperOrderSubmitting&&!allowed&&selected&&!cashEquity){
      paperOrderStatus.textContent='Select an NSE/BSE cash-equity instrument to use this BUY/SELL ticket.';
    }
    updateProtectiveButton?.();
  }
  const pendingOrderStorage=(()=>{
    // Android WebView/PWA may expose localStorage but reject writes (privacy
    // mode, quota, or storage policy). Keep a session fallback for safe retries.
    const candidates=[];
    try{if(window.localStorage)candidates.push(window.localStorage);}catch(_){}
    try{if(window.sessionStorage)candidates.push(window.sessionStorage);}catch(_){}
    if(!candidates.length)return null;
    return {
      getItem(key){
        let failure=null,accessible=false;
        for(const storage of candidates){
          try{
            const value=storage.getItem(key);accessible=true;
            if(value!==null&&value!==undefined)return value;
          }catch(error){failure=error;}
        }
        if(accessible)return null;
        if(failure)throw failure;
        return null;
      },
      setItem(key,value){
        let failure=null;
        for(const storage of candidates){
          try{storage.setItem(key,value);return;}
          catch(error){failure=error;}
        }
        throw failure||new Error('Browser storage is unavailable.');
      },
      removeItem(key){
        let failure=null,removed=false;
        for(const storage of candidates){
          try{storage.removeItem(key);removed=true;}
          catch(error){failure=error;}
        }
        if(failure&&!removed)throw failure;
      }
    };
  })();
  const paperPendingStorageKey='zenura-indian-paper-order-pending-v1';
  const derivativePendingStorageKey='zenura-indian-derivative-order-pending-v1';
  const retryPolicy=window.ZenuraPaperOrderRetryPolicy;
  async function submitPaperOrder(side){
    if(paperOrderSubmitting)return;
    const qty=Number(paperQuantity.value);
    if(!Number.isSafeInteger(qty)||qty<1||qty>1000000){paperOrderStatus.textContent='Enter a whole-number quantity between 1 and 1,000,000.';return;}
    if(!isCashEquityInstrument(selected)){paperOrderStatus.textContent='Select an NSE/BSE cash equity first.';return;}
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!uid||!connector?.getIdToken){paperOrderStatus.textContent='Sign in before placing a paper order.';return;}
    if(!retryPolicy){paperOrderStatus.textContent='Secure order retry protection is unavailable. Reload the page before placing an order.';return;}
    const storageKey=retryPolicy.userScopedStorageKey(paperPendingStorageKey,uid);
    if(!storageKey){paperOrderStatus.textContent='Could not identify the signed-in account. Please sign in again.';return;}
    const legacy=retryPolicy.inspectLegacyPendingPaperOrder(pendingOrderStorage,paperPendingStorageKey,uid,storageKey);
    if(legacy.state==='ambiguous'){paperOrderStatus.textContent='A legacy pending order from an earlier version cannot be safely attributed to this account. No retry was sent. Review this account’s paper order history before continuing.';return;}
    if(legacy.state==='unavailable'){paperOrderStatus.textContent='Legacy pending-order recovery could not be verified. No order was sent; retry after browser storage is available.';return;}
    const pending=retryPolicy.readPendingPaperOrder(pendingOrderStorage,storageKey);
    let pendingKey=pending?.key||null;
    const instrumentKey=selected.instrument_key,tradingSymbol=selected.trading_symbol||selected.name||selected.instrument_key;
    const product=paperProductMode?.value==='INTRADAY'?'INTRADAY':'DELIVERY';
    const fingerprintPayload={instrument_key:instrumentKey,side,quantity:qty};if(product==='INTRADAY')fingerprintPayload.product=product;
    const fingerprint=JSON.stringify(fingerprintPayload);
    if(pendingKey&&!retryPolicy.canRetryPendingPaperOrder(pending.fingerprint,fingerprint)){
      paperOrderStatus.textContent='A previous order response is uncertain for this account. Retry the same stock, side and quantity first.';return;
    }
    if(!pendingKey){
      if(!window.crypto?.randomUUID){paperOrderStatus.textContent='A secure order request ID could not be created in this browser.';return;}
      pendingKey=window.crypto.randomUUID();
      if(!retryPolicy.writePendingPaperOrder(pendingOrderStorage,storageKey,{key:pendingKey,fingerprint})){
        paperOrderStatus.textContent='Browser storage is unavailable. The order was not sent because safe retry protection could not be saved.';
        return;
      }
    }
    paperOrderSubmitting=true;const submitSeq=++paperOrderSubmitSeq;updatePaperButtons();paperOrderStatus.textContent='Verifying fresh provider quote and processing simulated order…';
    try{
      const token=await connector.getIdToken();
      if(connector.getUserId()!==uid)throw new Error('Account changed. Sign back into the original account to safely verify this pending order.');
      const response=await fetch(gateway+'/paper/orders',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({instrument_key:instrumentKey,side,quantity:qty,product,idempotency_key:pendingKey})});
      const data=await response.json().catch(()=>({}));
      if(connector.getUserId()!==uid)throw new Error('Account changed while the order was processing. Sign back into the original account to verify its result.');
      if(!response.ok){if(response.status>=400&&response.status<500)retryPolicy.clearPendingPaperOrder(pendingOrderStorage,storageKey);throw new Error(data.error||'Paper order rejected');}
      if(typeof data.orderId!=='string'||!Number.isSafeInteger(data.executionPricePaise)||data.executionPricePaise<1)
        throw new Error('Order response could not be verified. Retry the same order to safely check its result.');
      retryPolicy.clearPendingPaperOrder(pendingOrderStorage,storageKey);
      const fillMessage=side+' '+qty+' '+(data.tradingSymbol||tradingSymbol)+' filled at '+inrPaise(data.executionPricePaise)+' · Simulated only';
      paperOrderStatus.textContent=fillMessage;
      try{await loadPaperAccount();await refreshPaperViews();}
      catch(refreshError){if(connector.getUserId()===uid)paperOrderStatus.textContent=fillMessage+' Portfolio refresh failed; use Refresh to reload balances.';}
    }catch(error){if(connector.getUserId()===uid)paperOrderStatus.textContent=error.message||'Paper order failed.';}
    finally{if(submitSeq===paperOrderSubmitSeq){paperOrderSubmitting=false;updatePaperButtons();}}
  }
  paperBuy.addEventListener('click',()=>submitPaperOrder('BUY'));
  paperSell.addEventListener('click',()=>submitPaperOrder('SELL'));
  const protectiveCreate=document.getElementById('paper-protective-create');
  const protectiveType=document.getElementById('paper-protective-type');
  const protectivePrice=document.getElementById('paper-protective-price');
  const protectiveStatus=document.getElementById('paper-protective-status');
  const protectiveListStatus=document.getElementById('paper-protective-list-status');
  const protectiveBody=document.getElementById('paper-protective-orders-body');
  const protectiveRefresh=document.getElementById('paper-protective-refresh');
  let protectiveWorkerEnabled=false,protectiveSubmitting=false,protectiveLoadSeq=0;
  function updateProtectiveButton(){
    const allowed=!protectiveSubmitting&&protectiveWorkerEnabled&&!!selected
      &&['NSE_EQ','BSE_EQ'].includes(selected.segment)&&selected.instrument_type==='EQ'
      &&!!window.ZENURA_MARKET_CONNECTOR?.getIdToken&&!!window.ZENURA_MARKET_CONNECTOR?.getUserId?.()&&!!gateway;
    if(protectiveCreate)protectiveCreate.disabled=!allowed;
    if(protectivePrice)protectivePrice.disabled=!allowed;
  }
  function protectiveTime(value){
    const ms=Date.parse(value||'');return Number.isFinite(ms)?new Date(ms).toLocaleString('en-IN'):'—';
  }
  async function loadProtectiveOrders(){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.(),request=++protectiveLoadSeq;
    if(!gateway||!connector?.getIdToken||!uid){protectiveWorkerEnabled=false;updateProtectiveButton();return;}
    protectiveListStatus.textContent='Loading your private protective orders…';
    try{
      const token=await connector.getIdToken();
      if(request!==protectiveLoadSeq||connector.getUserId()!==uid)return;
      const response=await fetch(gateway+'/paper/protective-orders?limit=100',{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
      const data=await response.json().catch(()=>({}));
      if(request!==protectiveLoadSeq||connector.getUserId()!==uid)return;
      if(!response.ok)throw new Error(data.error||'Protective orders could not be loaded.');
      protectiveWorkerEnabled=data.workerEnabled===true;currentProtectiveOrders=data.orders||[];updateProtectiveButton();
      protectiveBody.textContent='';
      const orders=data.orders||[];
      if(!orders.length)tableMessage(protectiveBody,8,'No protective orders yet.');
      orders.forEach(order=>{
        const tr=document.createElement('tr');
        const instrument=items.find(x=>x.instrument_key===order.instrumentKey);
        const values=[protectiveTime(order.createdAt),instrument?.trading_symbol||order.instrumentKey,order.product,
          order.triggerType,order.quantity,inrPaise(order.triggerPricePaise),order.status];
        values.forEach(value=>{const td=document.createElement('td');td.textContent=String(value);tr.append(td);});
        const action=document.createElement('td');
        if(['ACTIVE','TRIGGERED'].includes(order.status)){
          const cancel=document.createElement('button');cancel.type='button';cancel.textContent='CANCEL';
          cancel.addEventListener('click',()=>cancelProtectiveOrder(order.orderId));action.append(cancel);
        }else action.textContent=order.executionPricePaise?('Filled '+inrPaise(order.executionPricePaise)):'—';
        tr.append(action);protectiveBody.append(tr);
      });
      protectiveListStatus.textContent=protectiveWorkerEnabled
        ?'Equity protective worker is enabled. Orders are simulated; share quantity is rechecked at execution and is not reserved.'
        :'Protective execution is disabled on this gateway. No new protective exits can be created.';
      protectiveStatus.textContent=protectiveWorkerEnabled
        ?'NSE/BSE cash equities only · SELL-to-close · Simulated execution.'
        :'Protective execution is not enabled on this gateway.';
    }catch(error){
      if(request===protectiveLoadSeq&&connector.getUserId()===uid){
        protectiveWorkerEnabled=false;currentProtectiveOrders=[];updateProtectiveButton();
        protectiveListStatus.textContent=error.message||'Protective order list unavailable.';
        protectiveStatus.textContent=protectiveListStatus.textContent;
      }
    }
  }
  async function submitProtectiveOrder(){
    if(protectiveSubmitting||!protectiveWorkerEnabled||!selected)return;
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!uid||!connector?.getIdToken)return;
    const quantity=Number(paperQuantity.value),priceRupees=Number(protectivePrice.value);
    const triggerPricePaise=Math.round(priceRupees*100),product=paperProductMode.value==='INTRADAY'?'INTRADAY':'DELIVERY';
    const triggerType=protectiveType.value;
    if(!Number.isSafeInteger(quantity)||quantity<1||quantity>1000000){protectiveStatus.textContent='Enter a valid whole-number exit quantity.';return;}
    if(!Number.isFinite(priceRupees)||!Number.isSafeInteger(triggerPricePaise)||triggerPricePaise<1){protectiveStatus.textContent='Enter a valid trigger price in rupees.';return;}
    if(!['NSE_EQ','BSE_EQ'].includes(selected.segment)||selected.instrument_type!=='EQ'){protectiveStatus.textContent='Select an NSE/BSE cash equity first.';return;}
    if(!window.crypto?.randomUUID){protectiveStatus.textContent='Secure order identity is unavailable in this browser.';return;}
    protectiveSubmitting=true;updateProtectiveButton();protectiveStatus.textContent='Validating held shares and creating the simulated protective exit…';
    const instrumentKey=selected.instrument_key,orderId=window.crypto.randomUUID();
    try{
      const token=await connector.getIdToken();
      if(connector.getUserId()!==uid||selected?.instrument_key!==instrumentKey)throw new Error('Account or selected instrument changed. Retry from the intended account and stock.');
      const response=await fetch(gateway+'/paper/protective-orders',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},
        body:JSON.stringify({order_id:orderId,instrument_key:instrumentKey,product,trigger_type:triggerType,trigger_price_paise:triggerPricePaise,quantity})});
      const data=await response.json().catch(()=>({}));
      if(connector.getUserId()!==uid)throw new Error('Account changed while the protective order was processing.');
      if(!response.ok)throw new Error(data.error||'Protective order rejected.');
      protectiveStatus.textContent=(data.idempotentReplay?'Verified existing':'Created')+' '+triggerType+' for '+quantity+' '+(data.tradingSymbol||instrumentKey)+' at '+inrPaise(triggerPricePaise)+'. Simulation only.';
      await loadProtectiveOrders();
    }catch(error){if(connector.getUserId()===uid)protectiveStatus.textContent=error.message||'Protective order could not be created.';}
    finally{protectiveSubmitting=false;updateProtectiveButton();}
  }
  async function cancelProtectiveOrder(orderId){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!uid||!connector?.getIdToken)return;
    try{
      const token=await connector.getIdToken();
      if(connector.getUserId()!==uid)return;
      const response=await fetch(gateway+'/paper/protective-orders/'+encodeURIComponent(orderId)+'/cancel',{method:'POST',headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(data.error||'Protective cancellation failed.');
      protectiveStatus.textContent=data.alreadyFilled?'Order was already filled; its execution remains recorded.':data.cancelled?'Protective order cancelled.':'Protective order status: '+data.status+'.';
      await loadProtectiveOrders();
    }catch(error){if(connector.getUserId()===uid)protectiveStatus.textContent=error.message||'Protective cancellation failed.';}
  }
  protectiveCreate?.addEventListener('click',submitProtectiveOrder);
  protectiveRefresh?.addEventListener('click',loadProtectiveOrders);
  if(paperQuantity)paperQuantity.addEventListener('input',updateProtectiveButton);
  if(paperProductMode)paperProductMode.addEventListener('change',updateProtectiveButton);


  const futuresMarginButton=document.getElementById('futures-margin-preview');
  const futuresMarginLots=document.getElementById('futures-margin-lots');
  const futuresMarginSide=document.getElementById('futures-margin-side');
  const futuresMarginProduct=document.getElementById('futures-margin-product');
  const futuresMarginStatus=document.getElementById('futures-margin-status');
  let futuresOrderSubmitting=false;
  function updateFuturesOrderButtons(){
    const enabled=!futuresOrderSubmitting&&!!selected&&selected.instrument_type==='FUT'
      &&['NSE_FO','BSE_FO'].includes(selected.segment)
      &&!!window.ZENURA_MARKET_CONNECTOR?.getUserId?.()&&!!gateway;
    const buy=document.getElementById('futures-order-buy'),sell=document.getElementById('futures-order-sell');
    if(buy)buy.disabled=!enabled;if(sell)sell.disabled=!enabled;
  }
  async function submitFuturesOrder(side){
    if(futuresOrderSubmitting)return;
    if(!selected||selected.instrument_type!=='FUT'){futuresOrderStatus.textContent='Select a verified futures contract first.';return;}
    const instrumentKey=selected.instrument_key,tradingSymbol=selected.trading_symbol||selected.name||selected.instrument_key;
    const lots=Number(futuresOrderLots.value),product=futuresOrderProduct.value;
    if(!Number.isSafeInteger(lots)||lots<1||lots>10000){futuresOrderStatus.textContent='Enter whole lots from 1 to 10,000.';return;}
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!uid||!connector?.getIdToken){futuresOrderStatus.textContent='Sign in before placing a futures paper order.';return;}
    const storageKey=retryPolicy.userScopedStorageKey(futuresPendingStorageKey,uid);
    if(!storageKey){futuresOrderStatus.textContent='Could not identify the signed-in account.';return;}
    const fingerprint=JSON.stringify({instrument_key:instrumentKey,side,lots,product});
    const pending=retryPolicy.readPendingPaperOrder(pendingOrderStorage,storageKey);
    let key=pending?.key||null;
    if(key&&!retryPolicy.canRetryPendingPaperOrder(pending.fingerprint,fingerprint)){
      futuresOrderStatus.textContent='A previous futures order response is uncertain. Retry the same contract, side, lots and product first.';return;
    }
    if(!key){
      if(!window.crypto?.randomUUID){futuresOrderStatus.textContent='Secure request ID is unavailable.';return;}
      key=window.crypto.randomUUID();
      if(!retryPolicy.writePendingPaperOrder(pendingOrderStorage,storageKey,{key,fingerprint})){
        futuresOrderStatus.textContent='Safe order retry storage is unavailable. No order was sent.';return;
      }
    }
    futuresOrderSubmitting=true;updateFuturesOrderButtons();
    futuresOrderStatus.textContent='Verifying fresh futures quote and Upstox margin…';
    try{
      const token=await connector.getIdToken();
      if(connector.getUserId()!==uid)throw new Error('Account changed. Sign back into the original account to verify this order.');
      if(selected?.instrument_key!==instrumentKey)throw new Error('Selected futures contract changed. Re-submit the order for the intended contract.');
      const response=await fetch(gateway+'/paper/futures/orders',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({instrument_key:instrumentKey,side,lots,product,order_type:'MARKET',idempotency_key:key})});
      const data=await response.json().catch(()=>({}));
      if(connector.getUserId()!==uid)throw new Error('Account changed while the futures order was processing.');
      if(!response.ok){if(response.status>=400&&response.status<500)retryPolicy.clearPendingPaperOrder(pendingOrderStorage,storageKey);throw new Error(data.error||'Futures paper order rejected.');}
      if(typeof data.orderId!=='string'||!Number.isSafeInteger(data.executionPricePaise)||data.executionPricePaise<1)throw new Error('Order response could not be verified. Retry the same order to safely check its result.');
      retryPolicy.clearPendingPaperOrder(pendingOrderStorage,storageKey);
      futuresOrderStatus.textContent=side+' '+lots+' lot(s) · '+(data.tradingSymbol||tradingSymbol)+' filled at '+inrPaise(data.executionPricePaise)+' · Charges '+inrPaise(data.chargesPaise)+' · Conservative order-quantity margin estimate '+inrPaise(data.openingMarginPaise)+' · SIM';
      await loadPaperAccount();await refreshPaperViews();
    }catch(error){if(connector.getUserId()===uid)futuresOrderStatus.textContent=error.message||'Futures order failed.';}
    finally{futuresOrderSubmitting=false;updateFuturesOrderButtons();}
  }
  const futuresOrderLots=document.getElementById('futures-order-lots');
  const futuresOrderProduct=document.getElementById('futures-order-product');
  const futuresOrderStatus=document.getElementById('futures-order-status');
  const futuresPendingStorageKey='zenura-futures-paper-order-pending-v1';
  document.getElementById('futures-order-buy')?.addEventListener('click',()=>submitFuturesOrder('BUY'));
  document.getElementById('futures-order-sell')?.addEventListener('click',()=>submitFuturesOrder('SELL'));
  function updateFuturesMarginButton(){
    const signedIn=!!window.ZENURA_MARKET_CONNECTOR?.getUserId?.();
    if(futuresMarginButton)futuresMarginButton.disabled=!signedIn||!gateway||!selected||selected.instrument_type!=='FUT';
    updateFuturesOrderButtons();
    if(futuresMarginStatus&&!signedIn)futuresMarginStatus.textContent='Sign in to request broker margin preview.';
    else if(futuresMarginStatus&&(!selected||selected.instrument_type!=='FUT'))futuresMarginStatus.textContent='Select a verified futures contract from the Futures watchlist.';
  }
  let futuresMarginRequest=0;
  async function requestFuturesMarginPreview(){
    if(!selected||selected.instrument_type!=='FUT'){futuresMarginStatus.textContent='Choose a futures contract first.';return;}
    const lots=Number(futuresMarginLots.value),side=futuresMarginSide.value,product=futuresMarginProduct.value;
    if(!Number.isSafeInteger(lots)||lots<1||lots>10000){futuresMarginStatus.textContent='Enter whole lots from 1 to 10,000.';return;}
    const connector=window.ZENURA_MARKET_CONNECTOR;
    if(!gateway||!connector?.getIdToken){futuresMarginStatus.textContent='Sign in and connect Upstox to request broker margin.';return;}
    const instrumentKey=selected.instrument_key,uid=connector.getUserId?.(),request=++futuresMarginRequest;
    if(!uid){futuresMarginStatus.textContent='Sign in before requesting broker margin.';return;}
    futuresMarginButton.disabled=true;futuresMarginStatus.textContent='Fetching fresh futures quote and Upstox margin estimate…';
    try{
      const token=await connector.getIdToken();
      if(request!==futuresMarginRequest||connector.getUserId()!==uid||selected?.instrument_key!==instrumentKey)return;
      const response=await fetch(gateway+'/paper/derivative/margin-preview',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({instrument_key:instrumentKey,lots,side,product})});
      const data=await response.json();
      if(!response.ok){
        const retryAfter=Number.parseInt(response.headers.get('Retry-After')||'',10);
        const message=response.status===429&&Number.isSafeInteger(retryAfter)&&retryAfter>0
          ?'Please wait '+retryAfter+' second(s) before requesting another margin preview.'
          :(data.error||'Broker margin preview failed.');
        throw new Error(message);
      }
      if(request!==futuresMarginRequest||connector.getUserId()!==uid||selected?.instrument_key!==instrumentKey)return;
      const required=inrPaise(data.requiredMarginPaise),cash=inrPaise(data.availableVirtualCashPaise),shortfall=inrPaise(data.shortfallPaise);
      const finalText=data.finalMarginPaise===null?'':' · Final margin '+inrPaise(data.finalMarginPaise);
      const quoteText=data.quote?.pricePaise?' · Quote '+inrPaise(data.quote.pricePaise):'';
      const components=data.marginComponents?.[0]||{};
      const componentText=[['SPAN',components.spanPaise],['Exposure',components.exposurePaise],['Option premium',components.optionPremiumPaise],['Net buy premium',components.netBuyPremiumPaise],['Tender',components.tenderPaise],['Delivery',components.deliveryPaise],['Total margin',components.totalMarginPaise]]
        .filter(([,value])=>Number.isSafeInteger(value)).map(([label,value])=>label+' '+inrPaise(value)).join(' · ');
      futuresMarginStatus.textContent='PREVIEW ONLY · '+data.tradingSymbol+' · '+side+' '+lots+' lot(s) / '+data.quantity+' qty · '+(product==='I'?'Intraday':'Delivery')+' margin'+quoteText+' · Required margin '+required+finalText+(componentText?' · '+componentText:'')+' · Virtual cash '+cash+' · Shortfall '+shortfall+'. No order placed; no funds reserved.';
    }catch(error){if(request===futuresMarginRequest&&connector.getUserId()===uid&&selected?.instrument_key===instrumentKey)futuresMarginStatus.textContent=error.message||'Futures margin preview failed.';}
    finally{if(request===futuresMarginRequest)updateFuturesMarginButton();}
  }
  futuresMarginButton?.addEventListener('click',requestFuturesMarginPreview);
  const optionExpiry=document.getElementById('option-expiry');
  const optionButton=document.getElementById('load-option-chain');
  const optionStatus=document.getElementById('option-status');
  const optionBody=document.getElementById('option-chain-body');
  function cellValue(value){return value===null||value===undefined?'—':Number.isFinite(Number(value))?Number(value).toLocaleString('en-IN',{maximumFractionDigits:2}):String(value);}
  function renderOptionChain(rows){
    optionBody.textContent='';
    if(!rows.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=11;td.className='option-empty';td.textContent='No option contracts returned for this expiry.';tr.append(td);optionBody.append(tr);return;}
    rows.forEach(row=>{
      const ce=row.call_options||{},pe=row.put_options||{},cm=ce.market_data||{},pm=pe.market_data||{},cg=ce.option_greeks||{},pg=pe.option_greeks||{};
      const tr=document.createElement('tr');
      [cm.ltp,cm.oi,cm.volume,cg.iv,cg.delta,row.strike_price,pg.delta,pg.iv,pm.volume,pm.oi,pm.ltp].forEach((v,i)=>{const td=document.createElement('td');td.textContent=cellValue(v);if(i===5)td.className='strike-cell';tr.append(td);});
      [[0,ce,'CE'],[10,pe,'PE']].forEach(([index,contract,type])=>{if(typeof contract.instrument_key!=='string'||!contract.instrument_key)return;const td=tr.children[index];['BUY','SELL'].forEach(side=>{const button=document.createElement('button');button.type='button';button.className='option-buy-button '+(side==='SELL'?'option-sell-button':'');button.textContent=side+' '+type;button.addEventListener('click',()=>submitDerivativeOrder(contract.instrument_key,type,row.strike_price,side));td.append(document.createTextNode(' '),button);});});
      optionBody.append(tr);
    });
  }
  let optionChainRequest=0;
  function resetOptionChain(message){
    optionChainRequest++;
    optionButton.disabled=false;
    optionBody.textContent='';
    const tr=document.createElement('tr'),td=document.createElement('td');
    td.colSpan=11;td.className='option-empty';td.textContent='Choose an underlying instrument and load a real option chain.';
    tr.append(td);optionBody.append(tr);
    optionStatus.textContent=message;
  }
  optionExpiry.addEventListener('change',()=>resetOptionChain('Expiry changed. Reload the option chain for the selected expiry.'));
  async function loadOptionChain(){
    if(!selected){optionStatus.textContent='Select an underlying instrument first';return;}
    if(!['NSE_INDEX','BSE_INDEX','NSE_EQ','BSE_EQ'].includes(selected.segment)){optionStatus.textContent='Option chain requires an NSE/BSE index or cash-equity underlying, not an option or futures contract.';return;}
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!gateway||!connector?.getIdToken||!uid){optionStatus.textContent='Sign in and configure the market gateway first';return;}
    const request=++optionChainRequest,instrumentKey=selected.instrument_key,expiry=optionExpiry.value;
    optionButton.disabled=true;optionStatus.textContent='Loading official Upstox option chain…';
    try{
      const token=await connector.getIdToken();
      if(request!==optionChainRequest||connector.getUserId()!==uid||selected?.instrument_key!==instrumentKey||optionExpiry.value!==expiry)return;
      // Upstox option-chain requires a concrete YYYY-MM-DD expiry, not UI aliases
      // such as "current_week". Resolve the selected underlying against the
      // authenticated user's own instrument search before requesting the chain.
      let expiryDate=expiry;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)){
        const searchParams=new URLSearchParams({
          kind:'options',exchange:'NSE',q:selected.trading_symbol||selected.name||'NIFTY',
          expiry,limit:'30'
        });
        const searchResponse=await fetch(gateway+'/instruments?'+searchParams,{
          headers:{Authorization:'Bearer '+token,Accept:'application/json'},cache:'no-store'
        });
        const searchData=await searchResponse.json().catch(()=>({}));
        if(!searchResponse.ok)throw new Error(searchData.error||'Could not resolve option expiries ('+searchResponse.status+').');
        const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
        const expiries=[...new Set((searchData.results||[]).map(item=>{
          const value=item.expiry;
          if(typeof value==='number'||/^\d{10,13}$/.test(String(value||''))){
            const ms=Number(value)<1e12?Number(value)*1000:Number(value);
            return new Date(ms).toISOString().slice(0,10);
          }
          return typeof value==='string'?value.slice(0,10):'';
        }).filter(value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&value>=today))].sort();
        if(!expiries.length)throw new Error('Upstox returned no upcoming option expiry dates for this underlying.');
        // Ask Upstox Instrument Search for the selected expiry alias (current_week,
        // next_week, current_month or next_month). Do not guess the month/week by
        // array position: the provider can return multiple strikes per expiry.
        expiryDate=expiries[0];
      }
      const params=new URLSearchParams({instrument_key:instrumentKey,expiry_date:expiryDate});
      const response=await fetch(gateway+'/option-chain?'+params,{headers:{Authorization:'Bearer '+token,Accept:'application/json'}});
      if(!response.ok){const failure=await response.json().catch(()=>({}));throw new Error(failure.error||'Option chain unavailable ('+response.status+').');}
      const payload=await response.json();
      if(request!==optionChainRequest||connector.getUserId()!==uid||selected?.instrument_key!==instrumentKey||optionExpiry.value!==expiry)return;
      renderOptionChain(payload.data||[]);
      optionStatus.textContent='Provider response · '+(payload.data?.length||0)+' strikes · '+expiryDate;
    }catch(error){if(request===optionChainRequest&&connector.getUserId()===uid&&selected?.instrument_key===instrumentKey&&optionExpiry.value===expiry)optionStatus.textContent=error.message||'Option chain request failed.';}
    finally{if(request===optionChainRequest)optionButton.disabled=false;}
  }
  let derivativeOrderSubmitting=false,derivativeOrderSubmitSeq=0;
  async function submitDerivativeOrder(instrumentKey,type,strike,side='BUY'){
    if(derivativeOrderSubmitting)return;
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.(),chainRequest=optionChainRequest,underlyingKey=selected?.instrument_key,expiry=optionExpiry.value;
    if(!gateway||!connector?.getIdToken||!uid||!underlyingKey){optionStatus.textContent='Sign in and connect Upstox before placing a paper order.';return;}
    const lotsRaw=window.prompt('Number of '+type+' lots to '+side.toLowerCase()+' (market paper order):','1');
    if(lotsRaw===null)return;
    if(connector.getUserId()!==uid||optionChainRequest!==chainRequest||selected?.instrument_key!==underlyingKey||optionExpiry.value!==expiry){optionStatus.textContent='Account, expiry or selected option chain changed. Reload the option chain before placing an order.';return;}
    const lots=Number(lotsRaw);
    if(!Number.isSafeInteger(lots)||lots<1||lots>10000){optionStatus.textContent='Enter a whole number of lots from 1 to 10,000.';return;}
    if(!window.crypto?.randomUUID){optionStatus.textContent='A secure order request ID could not be created in this browser.';return;}
    const storageKey=retryPolicy.userScopedStorageKey(derivativePendingStorageKey,uid);
    if(!storageKey){optionStatus.textContent='Could not identify the signed-in account. Please sign in again.';return;}
    const legacy=retryPolicy.inspectLegacyPendingPaperOrder(pendingOrderStorage,derivativePendingStorageKey,uid,storageKey);
    if(legacy.state==='ambiguous'){optionStatus.textContent='A legacy option order from an earlier version cannot be safely attributed to this account. No retry was sent. Review this account’s derivative order history before continuing.';return;}
    if(legacy.state==='unavailable'){optionStatus.textContent='Legacy option-order recovery could not be verified. No order was sent; retry after browser storage is available.';return;}
    const pending=retryPolicy.readPendingPaperOrder(pendingOrderStorage,storageKey);
    const fingerprint=instrumentKey+'|'+side+'|'+lots;
    if(pending&&pending.fingerprint!==fingerprint){optionStatus.textContent='A previous option order response is uncertain for this account. Retry the same contract and lot quantity first.';return;}
    const pendingKey=pending?.key||window.crypto.randomUUID();
    if(!pending&&!retryPolicy.writePendingPaperOrder(pendingOrderStorage,storageKey,{fingerprint,key:pendingKey})){
      optionStatus.textContent='Browser session storage is unavailable. The option order was not sent because safe retry protection could not be saved.';
      return;
    }
    derivativeOrderSubmitting=true;const submitSeq=++derivativeOrderSubmitSeq;optionButton.disabled=true;optionStatus.textContent='Verifying live option quote and placing simulated '+type+' '+side+'…';
    try{
      const token=await connector.getIdToken();
      if(connector.getUserId()!==uid)throw new Error('Account changed. Sign back into the original account to safely verify this pending option order.');
      const response=await fetch(gateway+'/paper/derivative/orders',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({instrument_key:instrumentKey,side,lots,idempotency_key:pendingKey})});
      const data=await response.json();
      if(connector.getUserId()!==uid)throw new Error('Account changed while the option order was processing. Sign back into the original account to verify its result.');
      if(!response.ok){if(response.status>=400&&response.status<500)retryPolicy.clearPendingPaperOrder(pendingOrderStorage,storageKey);throw new Error(data.error||'Derivative paper order rejected.');}
      if(typeof data.orderId!=='string'||!Number.isSafeInteger(data.quantity)||data.quantity<1||
         !Number.isSafeInteger(data.executionPricePaise)||data.executionPricePaise<1)
        throw new Error('Option order response could not be verified. Retry the same order to safely check its result.');
      retryPolicy.clearPendingPaperOrder(pendingOrderStorage,storageKey);
      const fillMessage='SIMULATED '+side+' FILLED · '+data.tradingSymbol+' · '+data.quantity+' units · Premium '+inrPaise(data.grossPaise)+' · Estimated charges '+inrPaise(data.chargesPaise)+' · '+(side==='BUY'?'Total debit '+inrPaise(data.totalDebitPaise):'Net proceeds '+inrPaise(data.netCreditPaise))+'.';
      optionStatus.textContent=fillMessage;
      try{await loadPaperAccount();await refreshPaperViews();}
      catch(refreshError){if(connector.getUserId()===uid)optionStatus.textContent=fillMessage+' Portfolio refresh failed; use Refresh to reload balances.';}
    }catch(error){if(connector.getUserId()===uid)optionStatus.textContent=error.message||'Derivative paper order failed.';}
    finally{if(submitSeq===derivativeOrderSubmitSeq){derivativeOrderSubmitting=false;if(connector.getUserId()===uid&&optionChainRequest===chainRequest)optionButton.disabled=false;}}
  }
  optionButton.addEventListener('click',loadOptionChain);

  const chart=document.getElementById('market-chart');
  const chartStatus=document.getElementById('chart-status');
  const timeframeButtons=[...document.querySelectorAll('[data-timeframe]')];
  let activeTimeframe='1m',chartRequest=0;
  const frames={'1m':['minutes',1,7],'5m':['minutes',5,14],'15m':['minutes',15,30],'1h':['hours',1,90],'1D':['days',1,365]};
  function localDate(offset=0){
    const d=new Date();d.setDate(d.getDate()+offset);
    return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
  }
  async function loadCandles(){
    if(!selected||!gateway)return;
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    if(!connector?.getIdToken||!uid){chartStatus.textContent='Sign in to load historical candles';return;}
    const request=++chartRequest,instrument={...selected},timeframe=activeTimeframe;
    // Never clear the chart container here: KLineChart owns its canvas/DOM.
    // Clearing textContent on a subsequent symbol/auth refresh detaches that canvas
    // while the existing chart instance is reused, leaving a permanently blank plot.
    delete chart.dataset.dataError;
    chartStatus.textContent='Loading historical candles · KLineChart 10.1.1';
    try{
      const engine=window.ZenuraProfessionalChart;
      if(!engine)throw new Error('Professional chart engine is not available. Reload the page and retry.');
      await engine.mount({
        container:chart,instrument,timeframe,gateway,
        getAccessToken:()=>connector.getIdToken(),
        supabase:window.ZENURA_SUPABASE,
        onTimeframeChange:next=>{
          activeTimeframe=next;
          timeframeButtons.forEach(button=>button.classList.toggle('active',button.dataset.timeframe===next));
        },
        onError:error=>{
          if(request===chartRequest&&connector.getUserId()===uid&&selected?.instrument_key===instrument.instrument_key){
            chart.dataset.dataError=error?.message||'Could not load historical candles.';
            chartStatus.textContent='Historical data unavailable · '+chart.dataset.dataError;
          }
        }
      });
      if(request!==chartRequest||connector.getUserId()!==uid||selected?.instrument_key!==instrument.instrument_key)return;
      chartStatus.textContent=chart.dataset.dataError?'Historical data unavailable · '+chart.dataset.dataError:'Professional chart · Upstox V3 · '+timeframe;
    }catch(error){
      if(request!==chartRequest||connector.getUserId()!==uid)return;
      chartStatus.textContent='Chart data unavailable · '+(error.message||'Could not load historical candles.');
    }
  }
  timeframeButtons.forEach(button=>button.addEventListener('click',()=>{activeTimeframe=button.dataset.timeframe;timeframeButtons.forEach(x=>x.classList.toggle('active',x===button));loadCandles();}));
  function setFeedStatus(heading,message){const h=document.querySelector('.chart-placeholder b'),s=document.querySelector('.chart-placeholder span');if(h)h.textContent=heading;if(s)s.textContent=message;}
  function scheduleReconnect(item,uid){
    const connector=window.ZENURA_MARKET_CONNECTOR;
    if(!uid||connector?.getUserId?.()!==uid||selected?.instrument_key!==item.instrument_key||reconnectTimer)return;
    const retry=window.ZenuraReconnectPolicy.nextReconnectDelay(reconnectAttempt);reconnectAttempt=retry.nextAttempt;
    const delay=window.ZenuraReconnectPolicy.jitteredReconnectDelay(retry.delayMs)??retry.delayMs;
    setFeedStatus('Live feed disconnected','Reconnecting in '+Math.round(delay/1000)+'s…');
    reconnectTimer=setTimeout(()=>{reconnectTimer=null;if(connector?.getUserId?.()===uid&&selected?.instrument_key===item.instrument_key)select(item,true);},delay);
  }
  async function select(item,isReconnect=false){
    const connector=window.ZENURA_MARKET_CONNECTOR,uid=connector?.getUserId?.();
    clearFeedTimers();
    if(streamAbort){streamAbort.abort();streamAbort=null;}
    selected=item;window.dispatchEvent(new CustomEvent('zenura:instrument-selected',{detail:{instrument:item}}));if(!isReconnect)resetOptionChain('Underlying changed. Load the option chain for the selected instrument.');if(futuresMarginStatus)futuresMarginStatus.textContent=item.instrument_type==='FUT'?'Selected '+(item.trading_symbol||'futures contract')+'. Request a fresh broker margin preview.':'Select a verified futures contract from the Futures watchlist.';updateFuturesMarginButton();chartRequest++;lastQuoteText='';if(!isReconnect)reconnectAttempt=0;title.textContent=item.trading_symbol||item.name;symbol.textContent=item.instrument_key;price.textContent='—';
    setFeedStatus('Waiting for verified live quote','Connecting to Upstox V3 feed. Prices will appear only when received from the provider.');
    render(items);updatePaperButtons();renderSavedWatchlist();loadCandles();
    if(!gateway||!connector?.getIdToken||!uid){setFeedStatus('Market gateway not configured','Sign in and configure the deployed market gateway to start live quotes.');return;}
    const controller=new AbortController();streamAbort=controller;
    let reader=null;
    try{
      const token=await connector.getIdToken();
      if(controller.signal.aborted||connector.getUserId()!==uid||selected?.instrument_key!==item.instrument_key)return;
      const response=await fetch(gateway+'/stream',{method:'POST',signal:controller.signal,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Accept:'text/event-stream'},body:JSON.stringify({instrumentKeys:[item.instrument_key],mode:'ltpc'})});
      if(controller.signal.aborted||connector.getUserId()!==uid||selected?.instrument_key!==item.instrument_key)return;
      if(!response.ok){
        const failure=await response.json().catch(()=>({}));
        if(!window.ZenuraReconnectPolicy.shouldRetryFeedStatus(response.status)){
          if(response.status===401||response.status===403){
            setFeedStatus('Upstox authorization required','Your sign-in or broker token is no longer valid. Reconnect Upstox, then select this instrument again.');
          }else{
            setFeedStatus('Live feed request rejected',failure.error||('The gateway rejected this request ('+response.status+'). Check the selected instrument and gateway configuration.'));
          }
          return;
        }
        throw new Error('Live feed unavailable ('+response.status+').');
      }
      if(!response.body)throw new Error('Live feed stream is not supported by this browser.');
      reader=response.body.getReader();const decoder=new TextDecoder();let buffer='';
      const processEvent=event=>{
          if(connector.getUserId()!==uid||selected?.instrument_key!==item.instrument_key)return;
          const eventName=event.event,dataText=event.data;
          try{
            const data=JSON.parse(dataText);
            if(eventName==='status'&&data.connecting){setFeedStatus('Connecting to live feed','Waiting for the Upstox websocket handshake.');return;}
            if(eventName==='status'&&data.connected===true){setFeedStatus('Live feed connected','Upstox websocket is open. Waiting for the first market quote.');return;}
            if(eventName==='status'&&data.connected===false){if(staleTimer){clearTimeout(staleTimer);staleTimer=null;}price.textContent=lastQuoteText?'STALE · '+lastQuoteText:'—';setFeedStatus('Live feed disconnected','The Upstox stream closed. Reconnecting automatically.');scheduleReconnect(item,uid);return;}
            if(eventName==='error'){if(staleTimer){clearTimeout(staleTimer);staleTimer=null;}price.textContent=lastQuoteText?'STALE · '+lastQuoteText:'—';setFeedStatus('Live feed error',data.message||'The provider stream reported an error.');if(window.ZenuraReconnectPolicy.shouldReconnectAfterFeedError(eventName))scheduleReconnect(item,uid);return;}
            const feed=data.feeds?.[item.instrument_key],quote=window.ZenuraLiveQuote?.extractFreshQuote(feed);
            if(quote){
              // A fresh quote proves the existing stream recovered; cancel any pending reconnect.
              if(reconnectTimer){clearTimeout(reconnectTimer);reconnectTimer=null;}
              reconnectAttempt=0;
              lastQuoteText='₹'+(quote.pricePaise/100).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});price.textContent=lastQuoteText;
              window.ZenuraProfessionalChart?.updateQuote(quote);
              if(staleTimer)clearTimeout(staleTimer);
              staleTimer=setTimeout(()=>{if(connector.getUserId()===uid&&selected?.instrument_key===item.instrument_key){price.textContent='STALE · '+lastQuoteText;setFeedStatus('Live quote is stale','No fresh provider quote received for 15 seconds. Do not use this price for paper orders.');scheduleReconnect(item,uid);}},15000);
              setFeedStatus('Live quote connected','Verified Upstox V3 ticks are updating the professional chart.');
            }
          }catch(_){}
      };
      while(true){
        const {value,done}=await reader.read();
        if(controller.signal.aborted||connector.getUserId()!==uid||selected?.instrument_key!==item.instrument_key)break;
        const chunk=decoder.decode(value||new Uint8Array(),{stream:!done});
        const parsed=window.ZenuraSseParser.parseSseChunk(buffer,chunk,{final:done});
        buffer=parsed.buffer;parsed.events.forEach(processEvent);
        if(done)break;
      }
      if(connector.getUserId()===uid&&selected?.instrument_key===item.instrument_key&&!controller.signal.aborted)scheduleReconnect(item,uid);
    }catch(error){
      if(!controller.signal.aborted&&error.name!=='AbortError'&&connector.getUserId()===uid&&selected?.instrument_key===item.instrument_key){setFeedStatus('Live feed unavailable',error.message||'Live feed connection failed.');scheduleReconnect(item,uid);}
    }finally{
      if(reader){try{await reader.cancel();}catch(_){}}
      if(streamAbort===controller)streamAbort=null;
    }
  }
  tabs.forEach(tab=>tab.addEventListener('click',()=>{
    clearFeedTimers();if(streamAbort){streamAbort.abort();streamAbort=null;}
    tabs.forEach(x=>x.classList.toggle('active',x===tab));activeList=tab.dataset.list;instrumentMore.style.display='none';selected=null;window.dispatchEvent(new CustomEvent('zenura:instrument-selected',{detail:{instrument:null}}));resetOptionChain('Select an underlying instrument to load an option chain.');updateFuturesMarginButton();chartRequest++;
    title.textContent='No instrument selected';symbol.textContent='Choose an instrument';price.textContent='—';updatePaperButtons();renderSavedWatchlist();loadInstruments();
  }));
  search.addEventListener('input',()=>{clearTimeout(debounce);debounce=setTimeout(loadInstruments,250);});
  function clearPrivateSession(){
    clearFeedTimers();
    if(streamAbort){streamAbort.abort();streamAbort=null;}
    selected=null;window.dispatchEvent(new CustomEvent('zenura:instrument-selected',{detail:{instrument:null}}));lastQuoteText='';reconnectAttempt=0;
    ++watchlistLoadSeq;++watchQuoteSeq;++watchlistEditSeq;++paperAccountRequest;++paperPortfolioRequest;
    ++paperHistoryLoadSeq;++derivativeHistoryRequest;++futuresHistoryRequest;++derivativePortfolioRequest;++optionChainRequest;++futuresMarginRequest;++chartRequest;
    ++paperOrderSubmitSeq;++derivativeOrderSubmitSeq;paperOrderSubmitting=false;derivativeOrderSubmitting=false;
    chart.textContent='';chartStatus.textContent='Sign in to load historical candles';
    futuresMarginStatus.textContent='Sign in to request broker margin preview.';
    paperHistoryCursor=null;paperHistoryHasMore=false;paperHistoryLoading=false;
    savedWatchlist=[];watchQuotes.clear();renderSavedWatchlist();
    watchStatus.textContent='Sign in to view or save your private watchlists.';
    paperCash.textContent='—';paperRealized.textContent='—';
    paperAccountStatus.textContent='Sign in to load your private Indian-market account.';
    paperMarketValue.textContent='—';paperUnrealized.textContent='—';paperEquity.textContent='—';
    const combinedValue=document.getElementById('combined-portfolio-unrealized'),combinedStatus=document.getElementById('combined-portfolio-status');if(combinedValue)combinedValue.textContent='—';if(combinedStatus)combinedStatus.textContent='Sign in to view combined Stock + F&O + Futures P&L.';
    paperPortfolioStatus.textContent='Sign in to view your private portfolio.';
    tableMessage(paperPositions,7,'Sign in to view holdings.');
    tableMessage(paperHistory,10,'Sign in to view order history.');
    if(paperHistoryStatus)paperHistoryStatus.textContent='Sign in required';
    if(paperHistoryMore)paperHistoryMore.disabled=true;
    const derivativeBody=document.getElementById('derivative-positions');
    const derivativeStatus=document.getElementById('derivative-portfolio-status');
    const derivativeHistory=document.getElementById('derivative-history');
    if(derivativeBody)tableMessage(derivativeBody,7,'Sign in to view derivative positions.');
    if(derivativeHistory)tableMessage(derivativeHistory,6,'Sign in to view derivative order history.');
    if(derivativeStatus)derivativeStatus.textContent='Sign in required';
    const derivativeMarketValue=document.getElementById('derivative-market-value'),derivativeUnrealized=document.getElementById('derivative-unrealized-pnl');
    if(derivativeMarketValue)derivativeMarketValue.textContent='—';if(derivativeUnrealized)derivativeUnrealized.textContent='—';
    paperOrderStatus.textContent='Sign in to place a private paper order.';
    optionStatus.textContent='Sign in to load a private option chain or place an option paper order.';
    price.textContent='—';title.textContent='No instrument selected';symbol.textContent='Sign in to load market data';
    setFeedStatus('SIGN IN REQUIRED','Your private market session has ended.');
    resetOptionChain('Sign in to load a private option chain.');
    updatePaperButtons();updateFuturesMarginButton();protectiveWorkerEnabled=false;currentProtectiveOrders=[];protectiveLoadSeq++;updateProtectiveButton();tableMessage(protectiveBody,8,"Sign in to view protective orders.");protectiveListStatus.textContent="Sign in required";protectiveStatus.textContent="Sign in to load protective execution status.";
  }
  // Track the owner of the private workspace. Supabase emits INITIAL_SESSION and
  // TOKEN_REFRESHED as well as sign-in/out events; clearing the workspace on every
  // event used to detach the chart canvas and discard the selected instrument on
  // routine token refreshes, leaving both chart and BUY/SELL unusable.
  let activePrivateUserId=null;
  window.addEventListener('zenura-market-auth-ready',event=>{
    const connector=window.ZENURA_MARKET_CONNECTOR;
    const signedIn=!!event.detail?.signedIn&&!!connector?.isAuthenticated?.();
    const nextUserId=signedIn?connector.getUserId():null;
    if(!nextUserId){
      activePrivateUserId=null;
      clearPrivateSession();
      return;
    }
    // Clear private state only when ownership actually changes, never for a
    // same-user INITIAL_SESSION, TOKEN_REFRESHED, or USER_UPDATED notification.
    if(activePrivateUserId&&activePrivateUserId!==nextUserId)clearPrivateSession();
    activePrivateUserId=nextUserId;
    loadInstruments();
    if(selected)loadCandles();
    loadPaperAccount();refreshPaperViews();loadSavedWatchlist();loadProtectiveOrders();
  });
  window.ZENURA_INDIAN_MARKET={mode:'indian-stocks',provider:'upstox',status:'gateway-configurable',activeList:()=>activeList,getSelectedInstrument:()=>selected,refresh:loadInstruments};
  loadInstruments();
  renderSavedWatchlist();
})();