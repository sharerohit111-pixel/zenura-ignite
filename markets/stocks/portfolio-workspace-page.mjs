import { supabase } from "./supabase-client.js";
import { buildPortfolioWorkspace, exportPortfolioCsv } from "./portfolio-workspace.mjs";
const $ = id => document.getElementById(id);
let gateway = (document.querySelector('meta[name="market-gateway-url"]')?.content || "").trim();
while (gateway.endsWith("/")) gateway = gateway.slice(0, -1);
const money = value => value == null ? "Unavailable" : "₹" + (value / 100).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
let snapshot = null, view = null, tab = "positions";
const columns = {
 positions:["asset","instrumentKey","product","side","quantity","averagePricePaise","markPricePaise","costBasisPaise","unrealizedPnlPaise"],
 holdings:["asset","instrumentKey","quantity","averagePricePaise","markPricePaise","costBasisPaise","unrealizedPnlPaise"],
 executions:["executionId","asset","orderId","side","quantity","executionPricePaise","grossPaise","chargesPaise","realizedPnlPaise","executedAt"],
 orders:["orderId","asset","status","side","quantity","filledQuantity","remainingQuantity","createdAt"],
 receipts:["executionId","settlementId","asset","orderId","side","quantity","executionPricePaise","grossPaise","chargesPaise","realizedPnlPaise","executedAt","settledAt","sourceTable","sourceKey"]
};
function cellValue(key,value){return /Paise$/.test(key)||["grossPaise","chargesPaise"].includes(key)?money(value):value??"—";}
function renderTable(rows,keys){
 const table=document.createElement("table"),thead=document.createElement("thead"),tr=document.createElement("tr"),tbody=document.createElement("tbody");
 keys.forEach(k=>{const th=document.createElement("th");th.textContent=k;tr.append(th);});thead.append(tr);
 rows.forEach(row=>{const line=document.createElement("tr");keys.forEach(k=>{const td=document.createElement("td");td.textContent=String(cellValue(k,row[k]));line.append(td);});tbody.append(line);});
 if(!rows.length){const line=document.createElement("tr"),td=document.createElement("td");td.colSpan=keys.length;td.className="empty";td.textContent="No records for this view.";line.append(td);tbody.append(line);}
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
 snapshot=payload;applyFilters();$("status").textContent="Authenticated snapshot loaded · read-only Paper Trading data.";
}
$("refresh").addEventListener("click",()=>load().catch(e=>$("status").textContent=e.message));
$("apply").addEventListener("click",()=>{try{applyFilters();$("status").textContent="Filters applied to the current consistent snapshot.";}catch(e){$("status").textContent=e.message;}});
$("export").addEventListener("click",()=>{if(!view)return;const section=tab==="receipts"?"receipts":tab;const csv=exportPortfolioCsv(view,section);const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="s-trade-"+tab+".csv";a.click();URL.revokeObjectURL(url);});
$("pdf").addEventListener("click",()=>window.print());
document.querySelectorAll("[data-tab]").forEach(button=>button.addEventListener("click",()=>{tab=button.dataset.tab;document.querySelectorAll("[data-tab]").forEach(x=>x.classList.toggle("active",x===button));if(view)render();}));
supabase.auth.onAuthStateChange((_event,session)=>{if(session?.access_token)load().catch(e=>$("status").textContent=e.message);else{$("status").textContent="Sign in to view your private Paper Trading portfolio.";snapshot=null;view=null;$("metrics").replaceChildren();$("content").replaceChildren();}});
load().catch(error=>{$("status").textContent=error.message;});
