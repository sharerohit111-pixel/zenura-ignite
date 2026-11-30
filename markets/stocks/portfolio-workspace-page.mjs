import { supabase } from "./supabase-client.js";
import { buildPortfolioWorkspace, exportPortfolioCsv } from "./portfolio-workspace.mjs";
const $ = id => document.getElementById(id);
let gateway = (document.querySelector('meta[name="market-gateway-url"]')?.content || "").trim();
while (gateway.endsWith("/")) gateway = gateway.slice(0, -1);
const money = value => value == null ? "Unavailable" : "₹" + (value / 100).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
let snapshot = null, view = null, protectiveOrders = [], protectiveWorkerEnabled = false, tab = "positions";
const columns = {
 positions:["asset","instrumentKey","product","side","quantity","averagePricePaise","markPricePaise","costBasisPaise","unrealizedPnlPaise"],
 holdings:["asset","instrumentKey","quantity","averagePricePaise","markPricePaise","costBasisPaise","unrealizedPnlPaise"],
 executions:["executionId","asset","orderId","side","quantity","executionPricePaise","grossPaise","chargesPaise","realizedPnlPaise","executedAt"],
 orders:["orderId","asset","status","side","quantity","filledQuantity","remainingQuantity","createdAt"],
 receipts:["executionId","settlementId","asset","orderId","side","quantity","executionPricePaise","grossPaise","chargesPaise","realizedPnlPaise","executedAt","settledAt","sourceTable","sourceKey"]
};
function cellValue(key,value){return /Paise$/.test(key)||["grossPaise","chargesPaise"].includes(key)?money(value):value??"—";}
function actionButton(label,kind,row){
 const button=document.createElement("button");button.type="button";button.className="row-action "+kind;button.textContent=label;
 button.addEventListener("click",()=>runRowAction(kind,row,button));return button;
}
async function authRequest(path,method="GET",body){
 const {data,error}=await supabase.auth.getSession();if(error)throw error;
 const token=data.session?.access_token;if(!token)throw new Error("Please sign in again.");
 const response=await fetch(gateway+path,{method,headers:{Authorization:"Bearer "+token,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),cache:"no-store"});
 const payload=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(payload.error||"Paper action failed ("+response.status+").");
 if(payload.simulationOnly===false)throw new Error("Refusing a non-simulated execution response.");
 return payload;
}
async function runRowAction(kind,row,button){
 if(button.disabled)return;button.disabled=true;const old=button.textContent;button.textContent="Please wait…";
 try{
  if(kind==="exit"){
   if(!window.confirm("Exit this entire Paper Trading position at the current verified market quote?"))return;
   const side=row.side==="SHORT"?"BUY":"SELL",key=row.instrumentKey,qty=Number(row.quantity);
   if(!key||!Number.isSafeInteger(qty)||qty<1)throw new Error("Position details are incomplete; exit was blocked.");
   if(row.asset==="EQUITY"&&protectiveOrders.some(x=>x.instrumentKey===key&&x.product===row.product&&["ACTIVE","TRIGGERED"].includes(x.status)))throw new Error("Cancel the active Stop Loss / Target first so its reserved shares can be released, then retry EXIT.");
   if(row.asset==="EQUITY"){
    await authRequest("/paper/orders","POST",{instrument_key:key,side,order_type:"MARKET",product:row.product,quantity:qty,idempotency_key:crypto.randomUUID()});
   }else if(row.asset==="FUTURES"){
    if(!Number.isSafeInteger(row.lotSize)||row.lotSize<1||qty%row.lotSize!==0)throw new Error("Verified Futures lot size is missing or quantity is not a whole number of lots.");
    await authRequest("/paper/futures/orders","POST",{instrument_key:key,side,order_type:"MARKET",product:row.product,lots:qty/row.lotSize,idempotency_key:crypto.randomUUID()});
   }else if(row.asset==="OPTIONS"){
    if(row.side!=="LONG"||!Number.isSafeInteger(row.lotSize)||row.lotSize<1||qty%row.lotSize!==0)throw new Error("Only verified long CE/PE positions with a whole number of lots can be exited.");
    await authRequest("/paper/derivative/orders","POST",{instrument_key:key,side:"SELL",order_type:"MARKET",lots:qty/row.lotSize,idempotency_key:crypto.randomUUID()});
   }else throw new Error("Unsupported position asset.");
   $("status").textContent="Exit order accepted by the Paper Trading engine. Refreshing the portfolio…";
   await load();
  }else if(kind==="cancel"){
   if(!window.confirm("Cancel this pending Paper LIMIT order?"))return;
   const raw=String(row.orderId||"");
   if(row.asset==="EQUITY")await authRequest("/paper/orders/"+encodeURIComponent(raw.replace(/^EQUITY:/,""))+"/cancel","POST",{});
   else if(row.asset==="FUTURES")await authRequest("/paper/futures/orders/"+encodeURIComponent(raw.replace(/^FUTURES:/,""))+"/cancel","POST",{});
   else if(row.asset==="OPTIONS")await authRequest("/paper/derivative/limit-orders/"+encodeURIComponent(raw.replace(/^OPTIONS_LIMIT:/,"")),"DELETE");
   else throw new Error("Unsupported order type.");
   $("status").textContent="Pending LIMIT order cancellation completed. Refreshing…";await load();
  }else if(kind==="cancel-protective"){
   if(!window.confirm("Cancel this active Stop Loss / Target?"))return;
   await authRequest("/paper/protective-orders/"+encodeURIComponent(row.orderId)+"/cancel","POST",{});
   $("status").textContent="Protective exit cancelled. Refreshing…";await load();
  }else if(kind==="stop"||kind==="target"){
   if(row.asset!=="EQUITY")throw new Error("Protective Stop Loss / Target execution is currently supported only for cash-equity positions; F&O trigger execution is not enabled.");
   const raw=window.prompt((kind==="stop"?"Stop Loss":"Target")+" price (₹ per share):");
   if(raw===null)return;const rupees=Number(raw),paise=Math.round(rupees*100);
   if(!Number.isFinite(rupees)||rupees<=0||!Number.isSafeInteger(paise)||paise<1)throw new Error("Enter a valid positive price in rupees.");
   const payload=await authRequest("/paper/protective-orders","POST",{order_id:crypto.randomUUID(),instrument_key:row.instrumentKey,product:row.product,trigger_type:kind==="stop"?"STOP_LOSS":"TARGET",trigger_price_paise:paise,quantity:Number(row.quantity)});
   $("status").textContent=(kind==="stop"?"Stop Loss":"Target")+" saved as "+payload.status+".";
   await load();
  }
 }catch(error){$("status").textContent=error.message;}
 finally{button.disabled=false;button.textContent=old;}
}
function renderTable(rows,keys){
 const table=document.createElement("table"),thead=document.createElement("thead"),tr=document.createElement("tr"),tbody=document.createElement("tbody");
 keys.forEach(k=>{const th=document.createElement("th");th.textContent=k;tr.append(th);});
 const showActions=tab==="positions"||tab==="orders";if(showActions){const th=document.createElement("th");th.textContent="Actions";tr.append(th);}thead.append(tr);
 rows.forEach(row=>{
  const line=document.createElement("tr");keys.forEach(k=>{const td=document.createElement("td");td.textContent=String(cellValue(k,row[k]));line.append(td);});
  if(showActions){const td=document.createElement("td");td.className="action-cell";
   if(tab==="positions"){
    td.append(actionButton("EXIT","exit",row));
    if(row.asset==="EQUITY"&&protectiveWorkerEnabled){td.append(actionButton("STOP LOSS","stop",row),actionButton("TARGET","target",row));}
    else {const note=document.createElement("small");note.className="action-note";note.textContent=row.asset!=="EQUITY"?"F&O SL/Target unavailable":"Equity SL/Target worker is not enabled";td.append(note);}
   }else if(["PENDING","PARTIALLY_FILLED"].includes(String(row.status).toUpperCase())&&row.orderType==="LIMIT"){
    td.append(actionButton("CANCEL ORDER","cancel",row));
   }else td.textContent="—";
   line.append(td);
  }
  tbody.append(line);
 });
 if(!rows.length){const line=document.createElement("tr"),td=document.createElement("td");td.colSpan=keys.length+(showActions?1:0);td.className="empty";td.textContent="No records for this view.";line.append(td);tbody.append(line);}
 table.append(thead,tbody);$("content").replaceChildren(table);
}
function render(){
 const cards=[
 ["Available balance",money(view.account.availableCashPaise)],
 ["Blocked balance",money(view.account.blockedCashPaise)],
 ["Period realized P&L (net)",money(view.realizedPnlPaise)],
 ["Overall realized P&L (net)",money(view.overallRealizedPnlPaise)],
 ["Unrealized P&L",money(view.unrealizedPnlPaise)],
 ["Overall total P&L*",money(view.totalPnlPaise)],
 ["Period charges",money(view.chargesPaise)]
 ];
 $("metrics").replaceChildren(...cards.map(([label,value])=>{const d=document.createElement("article");d.className="metric";const s=document.createElement("small");s.textContent=label;const b=document.createElement("strong");b.textContent=value;d.append(s,b);return d;}));
 $("coverage").textContent="Ledger reconciled: false · Snapshot consistency: "+view.snapshotConsistency+" · Lifetime source coverage: "+(view.lifetimeComplete?"complete":"incomplete")+" · Mark valuation: "+(view.valuationComplete?"complete":"unavailable")+" · Snapshot "+view.snapshotId+" · "+view.pnlSemantics;
 const rows=tab==="positions"?view.livePositions:tab==="holdings"?view.holdings:tab==="executions"?view.executions:tab==="orders"?view.orders:view.receipts;
 renderTable(rows,columns[tab]);
 const heading=document.createElement("h2");heading.textContent="Day-wise realized P&L";heading.style.padding="14px";
 const daily=document.createElement("table"),body=document.createElement("tbody");
 Object.entries(view.dayWiseRealizedPnlPaise).sort(([a],[b])=>b.localeCompare(a)).forEach(([day,pnl])=>{
   const row=document.createElement("tr"),date=document.createElement("td"),value=document.createElement("td");
   date.textContent=day;value.textContent=money(pnl);row.append(date,value);body.append(row);
 });
 if(!body.children.length){const row=document.createElement("tr"),cell=document.createElement("td");cell.colSpan=2;cell.textContent="No realized P&L in this date range.";row.append(cell);body.append(row);}
 daily.append(body);$("content").append(heading,daily);
 if(tab==="positions"){
  const ph=document.createElement("h2");ph.textContent="Active Stop Loss / Target";ph.style.padding="14px";$("content").append(ph);
  const pt=document.createElement("table"),pb=document.createElement("tbody");
  protectiveOrders.forEach(order=>{const row=document.createElement("tr");
   for(const value of [order.instrumentKey,order.triggerType,money(order.triggerPricePaise),order.quantity,order.status]){const td=document.createElement("td");td.textContent=String(value??"—");row.append(td);}
   const action=document.createElement("td");if(["ACTIVE","TRIGGERED"].includes(order.status))action.append(actionButton("CANCEL PROTECTION","cancel-protective",order));else action.textContent="—";row.append(action);pb.append(row);
  });
  if(!pb.children.length){const row=document.createElement("tr"),td=document.createElement("td");td.colSpan=6;td.textContent="No protective exits recorded.";row.append(td);pb.append(row);}
  pt.append(pb);$("content").append(pt);
 }
}
function applyFilters(){
 if(!snapshot)return;
 view=buildPortfolioWorkspace(snapshot,{from:$("from").value||undefined,to:$("to").value||undefined,asset:$("asset").value||undefined});
 render();
}
async function load(){
 if(!gateway)throw new Error("Market gateway URL is not configured. Portfolio data remains unavailable; no local fixture or invented balance is shown.");
 const {data,error}=await supabase.auth.getSession();
 if(error)throw error;
 const token=data.session?.access_token;
 if(!token)throw new Error("Sign in to view your private Paper Trading portfolio.");
 const response=await fetch(gateway+"/paper/portfolio/snapshot",{headers:{Authorization:"Bearer "+token,Accept:"application/json"},cache:"no-store"});
 const payload=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error(payload.error||"Authenticated portfolio snapshot request failed ("+response.status+").");
 if(!payload||payload.mode!=="DUMMY"||payload.simulationOnly!==true||payload.ledgerReconciled!==false)throw new Error("Portfolio snapshot failed the Paper Trading integrity contract.");
 snapshot=payload;
 try{const protection=await authRequest("/paper/protective-orders?limit=100");protectiveOrders=Array.isArray(protection.orders)?protection.orders:[];protectiveWorkerEnabled=protection.workerEnabled===true;}catch(_){protectiveOrders=[];protectiveWorkerEnabled=false;}
 applyFilters();$("status").textContent="Authenticated snapshot loaded · Paper Trading actions enabled where supported.";
}
$("refresh").addEventListener("click",()=>load().catch(e=>$("status").textContent=e.message));
$("apply").addEventListener("click",()=>{try{applyFilters();$("status").textContent="Filters applied to the current consistent snapshot.";}catch(e){$("status").textContent=e.message;}});
$("export").addEventListener("click",()=>{if(!view)return;const section=tab==="receipts"?"receipts":tab;const csv=exportPortfolioCsv(view,section);const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="s-trade-"+tab+".csv";a.click();URL.revokeObjectURL(url);});
$("pdf").addEventListener("click",()=>window.print());
document.querySelectorAll("[data-tab]").forEach(button=>button.addEventListener("click",()=>{tab=button.dataset.tab;document.querySelectorAll("[data-tab]").forEach(x=>x.classList.toggle("active",x===button));if(view)render();}));
supabase.auth.onAuthStateChange((_event,session)=>{if(session?.access_token)load().catch(e=>$("status").textContent=e.message);else{$("status").textContent="Sign in to view your private Paper Trading portfolio.";snapshot=null;view=null;$("metrics").replaceChildren();$("content").replaceChildren();}});
load().catch(error=>{$("status").textContent=error.message;});
