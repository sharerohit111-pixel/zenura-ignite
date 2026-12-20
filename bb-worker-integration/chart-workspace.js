"use strict";
(()=>{
const $=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];
const canvas=$("#bb-canvas"),wrap=$("#bb-plot"),status=$("#chart-message"),legend=$("#bb-ohlc");
if(!canvas||!wrap)return;
const ctx=canvas.getContext("2d",{alpha:false});
let bars=[],symbol=null,period="1m",count=90,offset=0,volumeRatio=.23,hover=null,frame=0,request=null,tool="cursor",drawings=[],draft=null,drag=null,pointers=new Map(),pinch=null;
const colors=()=>document.body.dataset.theme==="night"?{bg:"#141d34",grid:"#293550",text:"#a0afcd",ink:"#edf3ff",up:"#1ab993",down:"#f05e70",blue:"#7299ff"}:{bg:"#ffffff",grid:"#e9edf5",text:"#69758d",ink:"#14213d",up:"#079b76",down:"#df435b",blue:"#2455ed"};
let geometry=null,liveQuote=null,liveTimer=null,historyLabel='';
function freshQuote(){const q=liveQuote,t=Date.now();return q?.symbol===symbol&&q.fresh===true&&q.source==='S-TRADE'&&Number.isFinite(q.price)&&q.price>0&&Number.isSafeInteger(q.tradeTime)&&q.tradeTime<=t+1000&&t-q.tradeTime<=15000&&Number.isSafeInteger(q.receivedAt)&&q.receivedAt<=t+1000&&t-q.receivedAt<=15000?q:null;}
function liveStatus(){const q=freshQuote();if(historyLabel)status.textContent=historyLabel+(q?' · Live LTP ₹'+fmt(q.price):liveQuote?' · Last updated '+new Date(liveQuote.tradeTime).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})+' IST':'');}
window.addEventListener('bb:live-quote',e=>{const q=e.detail;if(q?.symbol!==symbol||q.source!=='S-TRADE'||(liveQuote&&q.tradeTime<liveQuote.tradeTime))return;liveQuote=q;clearTimeout(liveTimer);liveTimer=setTimeout(()=>{liveStatus();schedule()},Math.max(0,15001-(Date.now()-q.tradeTime)));liveStatus();schedule();});
window.addEventListener('bb:account',e=>{if(!e.detail){liveQuote=null;clearTimeout(liveTimer);liveStatus();schedule();}});
function schedule(){if(!frame)frame=requestAnimationFrame(()=>{frame=0;paint()})}
function clamp(v,a,b){return Math.min(b,Math.max(a,v))}
function fmt(n){return Number(n).toLocaleString("en-IN",{minimumFractionDigits:2,maximumFractionDigits:2})}
function istDate(t){return new Date(t.getTime()+19800000).toISOString().slice(0,10)}function timeLabel(t){const opts=["1D","1W","1M"].includes(period)?{month:"short",day:"numeric"}:{hour:"2-digit",minute:"2-digit",hour12:false};return new Intl.DateTimeFormat("en-IN",{timeZone:"Asia/Kolkata",...opts}).format(new Date(t*1000))}
function paint(){
 const w=wrap.clientWidth,h=wrap.clientHeight;if(w<10||h<10)return;
 const dpr=Math.min(2,window.devicePixelRatio||1),pw=Math.round(w*dpr),ph=Math.round(h*dpr);
 if(canvas.width!==pw||canvas.height!==ph){canvas.width=pw;canvas.height=ph}
 ctx.setTransform(dpr,0,0,dpr,0,0);const c=colors();ctx.fillStyle=c.bg;ctx.fillRect(0,0,w,h);geometry=null;
 const right=76,bottom=25,plotW=Math.max(20,w-right),plotH=Math.max(70,h-bottom),split=plotH*(1-volumeRatio);
 ctx.font="10px system-ui";ctx.lineWidth=1;ctx.strokeStyle=c.grid;
 for(let i=0;i<=5;i++){const y=split*i/5;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(plotW,y);ctx.stroke()}
 for(let i=0;i<=6;i++){const x=plotW*i/6;ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,plotH);ctx.stroke()}
 ctx.beginPath();ctx.moveTo(plotW,0);ctx.lineTo(plotW,plotH);ctx.moveTo(0,plotH);ctx.lineTo(w,plotH);ctx.moveTo(0,split);ctx.lineTo(w,split);ctx.stroke();
 const handle=$("#bb-pane-grip");handle.style.top=split+"px";handle.hidden=!bars.length;
 if(!bars.length){const q=freshQuote();legend.textContent=q?'OHLC — · Live LTP '+fmt(q.price):'OHLC —';return}
 count=clamp(count,12,Math.max(12,Math.min(600,bars.length)));offset=clamp(offset,0,Math.max(0,bars.length-count));
 const end=bars.length-offset,start=Math.max(0,end-count),visible=bars.slice(start,end);
 if(!visible.length)return;
 let lo=Math.min(...visible.map(x=>x.low)),hi=Math.max(...visible.map(x=>x.high));const live=offset===0?freshQuote():null;if(live){lo=Math.min(lo,live.price);hi=Math.max(hi,live.price);}const pad=Math.max((hi-lo)*.08,hi*.0004,.01);lo-=pad;hi+=pad;
 const step=plotW/(visible.length+2),x=i=>(i+.6)*step,y=p=>10+(hi-p)/(hi-lo)*Math.max(20,split-20),vol=Math.max(1,...visible.map(b=>b.volume));
 geometry={w,h,plotW,plotH,split,visible,start,step,lo,hi,x,y};
 ctx.fillStyle=c.text;ctx.textAlign="left";
 for(let i=0;i<=5;i++){let p=hi-(hi-lo)*i/5;ctx.fillText(fmt(p),plotW+5,Math.min(split-3,Math.max(10,y(p)+3)))}
 const stride=Math.max(1,Math.ceil(visible.length/5));for(let i=0;i<visible.length;i+=stride)ctx.fillText(timeLabel(visible[i].time),Math.min(plotW-30,x(i)),plotH+16);
 ctx.save();ctx.beginPath();ctx.rect(0,0,plotW,plotH);ctx.clip();
 for(let i=0;i<visible.length;i++){const b=visible[i],col=b.close>=b.open?c.up:c.down,xx=x(i),bw=Math.max(1,Math.min(13,step*.68));ctx.strokeStyle=col;ctx.beginPath();ctx.moveTo(xx,y(b.high));ctx.lineTo(xx,y(b.low));ctx.stroke();ctx.fillStyle=col;ctx.fillRect(xx-bw/2,Math.min(y(b.open),y(b.close)),bw,Math.max(1,Math.abs(y(b.open)-y(b.close))));ctx.globalAlpha=.48;const vh=(plotH-split-6)*b.volume/vol;ctx.fillRect(xx-bw/2,plotH-vh,bw,vh);ctx.globalAlpha=1}
 const last=visible.at(-1),py=y(last.close);ctx.strokeStyle=last.close>=last.open?c.up:c.down;ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(0,py);ctx.lineTo(plotW,py);ctx.stroke();ctx.setLineDash([]);
 function point(p){return {x:x(p.index-start),y:y(p.price)}}function line(d){const a=point(d.a),b=point(d.b||d.a);ctx.strokeStyle=c.blue;ctx.lineWidth=1.5;ctx.beginPath();if(d.type==="horizontal"){ctx.moveTo(0,a.y);ctx.lineTo(plotW,a.y)}else if(d.type==="vertical"){ctx.moveTo(a.x,0);ctx.lineTo(a.x,split)}else{ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y)}ctx.stroke();ctx.lineWidth=1}
 for(const d of drawings)line(d);if(draft)line(draft);
 let b=last;
 if(hover&&hover.x>=0&&hover.x<plotW&&hover.y>=0&&hover.y<plotH){const i=clamp(Math.round(hover.x/step-.6),0,visible.length-1);b=visible[i];ctx.strokeStyle=c.text;ctx.setLineDash([3,3]);ctx.beginPath();ctx.moveTo(x(i),0);ctx.lineTo(x(i),plotH);ctx.moveTo(0,hover.y);ctx.lineTo(plotW,hover.y);ctx.stroke();ctx.setLineDash([])}
 ctx.restore();if(live){const ly=y(live.price);ctx.strokeStyle=c.blue;ctx.setLineDash([3,3]);ctx.beginPath();ctx.moveTo(0,ly);ctx.lineTo(plotW,ly);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=c.blue;ctx.fillRect(plotW,clamp(ly-8,0,split-16),right,16);ctx.fillStyle='#fff';ctx.fillText(fmt(live.price),plotW+5,clamp(ly+3,11,split-5));}else{ctx.fillStyle=last.close>=last.open?c.up:c.down;ctx.fillRect(plotW,clamp(py-8,0,split-16),right,16);ctx.fillStyle="#fff";ctx.fillText(fmt(last.close),plotW+5,clamp(py+3,11,split-5));}
 legend.textContent="O "+fmt(b.open)+"  H "+fmt(b.high)+"  L "+fmt(b.low)+"  C "+fmt(b.close)+"  V "+b.volume.toLocaleString("en-IN");
}
function coords(e){const r=canvas.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top}}
function anchor(p){const g=geometry;if(!g)return null;return {index:g.start+clamp(Math.round(p.x/g.step-.6),0,g.visible.length-1),price:g.hi-(p.y-10)/Math.max(20,g.split-20)*(g.hi-g.lo)}}
canvas.addEventListener("pointerdown",e=>{if(!bars.length)return;const p=coords(e);pointers.set(e.pointerId,p);canvas.setPointerCapture(e.pointerId);if(pointers.size===2){const [a,b]=[...pointers.values()];pinch={distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),count};drag=null;return}if(pointers.size>2)return;hover=p;if(tool!=="cursor"){const a=anchor(p);if(!a)return;if(tool==="horizontal"||tool==="vertical"){drawings.push({type:tool,a});setTool("cursor")}else if(!draft){draft={type:"trend",a,b:a}}else{draft.b=a;drawings.push(draft);draft=null;setTool("cursor")}}else drag={x:p.x,offset};schedule()});
canvas.addEventListener("pointermove",e=>{const p=coords(e);if(pointers.has(e.pointerId))pointers.set(e.pointerId,p);if(pinch&&pointers.size===2){const[a,b]=[...pointers.values()];count=Math.round(clamp(pinch.count*pinch.distance/Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)),12,600));schedule();return}hover=p;if(drag&&geometry)offset=clamp(Math.round(drag.offset+(p.x-drag.x)/geometry.step),0,Math.max(0,bars.length-count));if(draft&&geometry)draft.b=anchor(p);schedule()});
function end(e){pointers.delete(e.pointerId);drag=null;if(pointers.size<2)pinch=null;schedule()}
canvas.addEventListener("pointerup",end);canvas.addEventListener("pointercancel",end);canvas.addEventListener("pointerleave",()=>{if(!pointers.size){hover=null;schedule()}});
canvas.addEventListener("wheel",e=>{if(!bars.length)return;e.preventDefault();count=Math.round(clamp(count*(e.deltaY>0?1.15:.87),12,600));schedule()},{passive:false});
const grip=$("#bb-pane-grip");let gripStart=null;
grip.addEventListener("pointerdown",e=>{e.preventDefault();grip.setPointerCapture(e.pointerId);gripStart={y:e.clientY,ratio:volumeRatio}});
grip.addEventListener("pointermove",e=>{if(!gripStart)return;volumeRatio=clamp(gripStart.ratio+(gripStart.y-e.clientY)/Math.max(100,wrap.clientHeight-25),.12,.55);schedule()});
for(const name of ["pointerup","pointercancel"])grip.addEventListener(name,()=>{gripStart=null});
function setTool(next){tool=next;all("[data-bb-tool]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.bbTool===tool)));if(tool==="cursor")draft=null;schedule()}
all("[data-bb-tool]").forEach(b=>b.onclick=()=>{let t=b.dataset.bbTool;if(t==="reset"){count=90;offset=0;hover=null;schedule()}else if(t==="undo"){drawings.pop();draft=null;schedule()}else setTool(t)});
new ResizeObserver(schedule).observe(wrap);new MutationObserver(schedule).observe(document.body,{attributes:true,attributeFilter:["data-theme"]});document.addEventListener("fullscreenchange",schedule);window.addEventListener("hashchange",schedule);
const days={"1m":3,"5m":10,"15m":30,"1h":80,"1D":365,"1W":1825,"1M":3650};
async function load(){request?.abort();request=new AbortController();const owner=request;bars=[];offset=0;hover=null;draft=null;drawings=[];schedule();if(!symbol){status.textContent="Select an instrument from Markets.";return}historyLabel="Loading S-TRADE historical candles…";liveStatus();try{const to=new Date(),from=new Date(to.getTime()-days[period]*86400000);const result=await window.BBMarketData.candles(symbol,period,istDate(from),istDate(to),owner.signal);if(request!==owner||owner.signal.aborted)return;bars=result;count=Math.min(90,Math.max(12,bars.length));historyLabel=bars.length?"Historical data · S-TRADE · "+bars.length+" candles":"No candles returned for this period.";liveStatus();schedule()}catch(e){if(request===owner&&!owner.signal.aborted){historyLabel=e.message;liveStatus();}}}
function select(item){liveQuote=null;historyLabel='';clearTimeout(liveTimer);symbol=item.symbol;$("#bb-chart-symbol").textContent=item.tradingSymbol||item.name||symbol;window.dispatchEvent(new CustomEvent("bb:instrument",{detail:item}));location.hash="chart";load()}
window.BBChartSelect=select;
all("#timeframes button").forEach(b=>b.onclick=()=>{all("#timeframes button").forEach(x=>x.classList.toggle("active",x===b));period=b.dataset.time;load()});
$("#bb-retry-chart").onclick=load;
let searchTimer,searchAbort,cat="equity";const results=$("#bb-results"),msg=$("#market-msg"),search=$("#search");
async function find(){clearTimeout(searchTimer);searchAbort?.abort();const query=search.value.trim();results.replaceChildren();if(!query){msg.textContent="Search for an NSE or BSE instrument.";return}const owner=new AbortController();searchAbort=owner;msg.textContent="Searching S-TRADE…";try{const response=await window.BBMarketData.search(query,cat,owner.signal);if(searchAbort!==owner)return;const rows=Array.isArray(response.results)?response.results:[];msg.textContent=rows.length?rows.length+" instruments found":"No matching instruments";for(const item of rows){if(typeof item.symbol!=="string")continue;const b=document.createElement("button");b.className="bb-instrument";const label=document.createElement("strong"),sub=document.createElement("small");label.textContent=item.tradingSymbol||item.name||item.symbol;sub.textContent=item.segment||item.exchange||"";b.append(label,sub);b.onclick=()=>select(item);results.append(b)}}catch(e){if(searchAbort===owner&&!owner.signal.aborted)msg.textContent=e.message}}
search.addEventListener("input",()=>{clearTimeout(searchTimer);searchAbort?.abort();searchTimer=setTimeout(find,220)});all("#market-tabs button").forEach(b=>b.onclick=()=>{all("#market-tabs button").forEach(x=>x.classList.toggle("active",x===b));cat=b.dataset.cat.toLowerCase();$("#market-cat").textContent=b.dataset.cat;find()});
$("#bb-search-go").onclick=find;
schedule();
})();
