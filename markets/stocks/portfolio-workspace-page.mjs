import { buildPortfolioWorkspace, exportPortfolioCsv } from "./portfolio-workspace.mjs";
const $ = id => document.getElementById(id);
const money = value => value == null ? "Unavailable" : "₹" + (value / 100).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2});
let snapshot = null, view = null, tab = "positions";
const columns = {
 positions:["asset","instrumentKey","product","side","quantity","averagePricePaise","markPricePaise","costBasisPaise","unrealizedPnlPaise"],
 holdings:["asset","instrumentKey","quantity","averagePricePaise","markPricePaise","costBasisPaise","unrealizedPnlPaise"],
 executions:["executionId","asset","orderId","side","quantity","executionPricePaise","grossPaise","chargesPaise","realizedPnlPaise","executedAt"],
 orders:["orderId","asset","status","side","quantity","filledQuantity","remainingQuantity","createdAt"],
 receipts:["executionId","asset","orderId","sourceTable","sourceKey","executedAt","grossPaise","chargesPaise"]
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
 ["Available balance",money(view.account.availableCashPaise)],["Blocked balance",money(view.account.blockedCashPaise)],
 ["Realized P&L",money(view.realizedPnlPaise)],["Observed realized P&L",money(view.observedRealizedPnlPaise)],
 ["Unrealized P&L",money(view.unrealizedPnlPaise)],["Charges",money(view.chargesPaise)]
 ];
 $("metrics").replaceChildren(...cards.map(([label,value])=>{const d=document.createElement("article");d.className="metric";const s=document.createElement("small");s.textContent=label;const b=document.createElement("strong");b.textContent=value;d.append(s,b);return d;}));
 $("coverage").textContent="Ledger reconciled: false · Snapshot consistency: "+view.snapshotConsistency+" · Lifetime coverage: "+(view.lifetimeComplete?"complete":"incomplete")+" · Valuation: "+(view.valuationComplete?"complete":"incomplete")+" · Snapshot "+view.snapshotId;
 const rows=tab==="positions"?view.livePositions:tab==="holdings"?view.holdings:tab==="executions"?view.executions:tab==="orders"?view.orders:view.executions;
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
async function load(){
 const provider=window.S_TRADE_PORTFOLIO_SNAPSHOT_PROVIDER;
 if(!provider||typeof provider.getSnapshot!=="function")throw new Error("Authenticated snapshot provider is not wired. This page will not fall back to mock/demo fixtures or fabricate data.");
 snapshot=await provider.getSnapshot({cache:"no-store"});
 if(!snapshot||snapshot.mode!=="DUMMY")throw new Error("Unsupported snapshot mode; only the approved Paper Trading DUMMY contract is accepted.");
 view=buildPortfolioWorkspace(snapshot,{from:$("from").value||undefined,to:$("to").value||undefined,asset:$("asset").value||undefined});
 render();$("status").textContent="Snapshot loaded · read-only Paper Trading view.";
}
$("refresh").addEventListener("click",()=>load().catch(e=>$("status").textContent=e.message));
$("apply").addEventListener("click",()=>load().catch(e=>$("status").textContent=e.message));
$("export").addEventListener("click",()=>{if(!view)return;const csv=exportPortfolioCsv(view,tab==="receipts"?"executions":tab);const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="s-trade-"+tab+".csv";a.click();URL.revokeObjectURL(url);});
$("pdf").addEventListener("click",()=>window.print());
document.querySelectorAll("[data-tab]").forEach(button=>button.addEventListener("click",()=>{tab=button.dataset.tab;document.querySelectorAll("[data-tab]").forEach(x=>x.classList.toggle("active",x===button));if(view)render();}));
load().catch(error=>{$("status").textContent=error.message;});
