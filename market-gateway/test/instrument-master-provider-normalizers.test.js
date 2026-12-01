"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {parseUpstoxInstrumentMaster,parseAngelOneInstrumentMaster,parseFyersInstrumentMaster}=require("../lib/instrument-master-provider-parsers");
const {
 normalizeUpstoxInstrument,normalizeUpstoxInstrumentMaster,normalizeAngelOneInstrument,normalizeFyersInstrument,
 buildProviderUnderlyingIndex,buildAngelOneReferenceIndexes
}=require("../lib/instrument-master-provider-normalizers");

const expiryMs=Date.parse("2026-12-31T23:59:59Z");
const expirySeconds=Math.floor(expiryMs/1000);
const isin="INE002A01018";

test("normalizes Upstox equity, futures and options into stable canonical identities",()=>{
 const [equity]=parseUpstoxInstrumentMaster([
  {segment:"NSE_EQ",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",isin,instrument_type:"EQ",instrument_key:"NSE_EQ|"+isin,lot_size:1,tick_size:5,exchange_token:"2885",trading_symbol:"RELIANCE"}
 ]);
 const canonicalEquity=normalizeUpstoxInstrument(equity);
 assert.equal(canonicalEquity.instrumentId,"EQ:NSE:"+isin);
 assert.equal(canonicalEquity.tickSizePaise,5);
 const underlyingByProviderKey=new Map([[equity.providerInstrumentKey,canonicalEquity.instrumentId]]);
 const [future,option]=parseUpstoxInstrumentMaster([
  {segment:"NSE_FO",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",instrument_type:"FUT",instrument_key:"NSE_FO|10001",lot_size:250,tick_size:5,exchange_token:"10001",trading_symbol:"RELIANCE FUT 31 DEC 26",expiry:expiryMs,underlying_key:equity.providerInstrumentKey,underlying_symbol:"RELIANCE"},
  {segment:"NSE_FO",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",instrument_type:"CE",instrument_key:"NSE_FO|10002",lot_size:250,tick_size:5,exchange_token:"10002",trading_symbol:"RELIANCE 1500 CE 31 DEC 26",expiry:expiryMs,strike_price:1500,underlying_key:equity.providerInstrumentKey,underlying_symbol:"RELIANCE"}
 ]);
 const normalizedFuture=normalizeUpstoxInstrument(future,{underlyingByProviderKey});
 const normalizedOption=normalizeUpstoxInstrument(option,{underlyingByProviderKey});
 assert.match(normalizedFuture.instrumentId,/^FUT:NSE:NSE_FO:EQ:NSE:INE002A01018:2026-12-31$/);
 assert.match(normalizedOption.instrumentId,/^OPT:NSE:NSE_FO:EQ:NSE:INE002A01018:2026-12-31:CE:150000$/);
});

test("normalizes FYERS equity and F&O using exchange-specific token maps",()=>{
 const [equity]=parseFyersInstrumentMaster({
  "NSE:RELIANCE-EQ":{fyToken:"1010001",isin,exSymbol:"RELIANCE",symDetails:"RELIANCE INDUSTRIES",symTicker:"NSE:RELIANCE-EQ",exchange:10,segment:10,exSymName:"RELIANCE",exToken:2885,exSeries:"EQ",optType:"XX",exInstType:0,minLotSize:1,tickSize:0.05,exchangeName:"NSE",tradeStatus:1}
 });
 const canonicalEquity=normalizeFyersInstrument(equity);
 assert.equal(canonicalEquity.instrumentId,"EQ:NSE:"+isin);
 assert.equal(canonicalEquity.tickSizePaise,5);
 const underlyingByProviderKey=buildProviderUnderlyingIndex([canonicalEquity]);
 const [option]=parseFyersInstrumentMaster({
  "NSE:RELIANCE26DEC1500CE":{fyToken:"1010002",symTicker:"NSE:RELIANCE26DEC1500CE",exchange:10,segment:11,exInstType:15,minLotSize:250,tickSize:0.05,expiryDate:expirySeconds,strikePrice:1500,optType:"CE",tradeStatus:1,exchangeName:"NSE",symDetails:"RELIANCE 1500 CE",underSym:"RELIANCE",underFyTok:"1010001"}
 });
 const normalized=normalizeFyersInstrument(option,{underlyingByProviderKey});
 assert.match(normalized.instrumentId,/^OPT:NSE:NSE_FO:EQ:NSE:INE002A01018:2026-12-31:CE:150000$/);
});

test("FYERS parses NSE/BSE index reference rows as separate canonical identities",()=>{
 const parsed=parseFyersInstrumentMaster({
  "NSE:NIFTY50-INDEX":{fyToken:"idx-101",symTicker:"NSE:NIFTY50-INDEX",exchange:10,segment:10,exInstType:10,exchangeName:"NSE",minLotSize:0,tickSize:0},
  "BSE:SENSEX-INDEX":{fyToken:"idx-202",symTicker:"BSE:SENSEX-INDEX",exchange:12,segment:10,exInstType:10,exchangeName:"BSE",minLotSize:0,tickSize:0}
 });
 assert.deepEqual(parsed.map(x=>x.segment),["NSE_INDEX","BSE_INDEX"]);
 const indices=parsed.map(x=>normalizeFyersInstrument(x));
 assert.deepEqual(indices.map(x=>x.instrumentId),["IDX:NSE:NIFTY50","IDX:BSE:SENSEX"]);
});

test("FYERS index options resolve only to the matching canonical index token",()=>{
 const parsed=parseFyersInstrumentMaster({
  "NSE:NIFTY50-INDEX":{fyToken:"idx-101",symTicker:"NSE:NIFTY50-INDEX",exchange:10,segment:10,exInstType:10,exchangeName:"NSE",minLotSize:0,tickSize:0},
  "NSE:NIFTY26DEC25000CE":{fyToken:"opt-101",symTicker:"NSE:NIFTY26DEC25000CE",exchange:10,segment:11,exInstType:14,exchangeName:"NSE",minLotSize:65,tickSize:0.05,expiryDate:expirySeconds,strikePrice:25000,optType:"CE",underFyTok:"idx-101",underSym:"NIFTY50"}
 });
 const index=normalizeFyersInstrument(parsed[0]);
 const option=normalizeFyersInstrument(parsed[1],{indexByProviderKey:new Map([["idx-101",index.instrumentId]])});
 assert.equal(option.underlyingInstrumentId,"IDX:NSE:NIFTY50");
 assert.throws(()=>normalizeFyersInstrument(parsed[1],{underlyingByProviderKey:new Map([["idx-101","EQ:NSE:"+isin]])}),/no verified canonical instrument mapping/);
});

test("Angel One index derivatives join only to attested canonical index identities",()=>{
 const indices=[{instrumentType:"INDEX",exchange:"NSE",indexCode:"NIFTY50",instrumentId:"IDX:NSE:NIFTY50",symbol:"NIFTY 50",providerSymbol:"NIFTY 50"},{instrumentType:"INDEX",exchange:"BSE",indexCode:"SENSEX",instrumentId:"IDX:BSE:SENSEX",symbol:"SENSEX",providerSymbol:"SENSEX"}];
 const equities=[{instrumentType:"EQUITY",exchange:"NSE",isin:"INE009A01021",instrumentId:"EQ:NSE:INE009A01021",symbol:"NIFTY",providerSymbol:"NIFTY"}];
 const refs=buildAngelOneReferenceIndexes(equities,indices);
 assert.equal(refs.indexBySymbol.get("NSE:NIFTY50"),"IDX:NSE:NIFTY50");
 assert.equal(refs.indexBySymbol.get("BSE:SENSEX"),"IDX:BSE:SENSEX");
 assert.equal(refs.underlyingBySymbol.get("NSE:NIFTY"),"EQ:NSE:INE009A01021");
 const row={providerId:"angel_one",segment:"NSE_FO",exchange:"NSE",instrumentType:"OPTIDX",providerSymbol:"NIFTY26JAN25000CE",providerInstrumentKey:"token-idx",name:"NIFTY",underlyingSymbol:"NIFTY 50",tickSize:0.05,lotSize:25,expiry:"27JAN2027",strikePrice:25000,optionType:"CE",raw:{trading_symbol:"NIFTY26JAN25000CE"}};
 const result=normalizeAngelOneInstrument(row,refs);
 assert.equal(result.underlyingInstrumentId,"IDX:NSE:NIFTY50");
 assert.throws(()=>normalizeAngelOneInstrument({...row,underlyingSymbol:"NIFTY UNKNOWN"},refs),/no verified canonical instrument mapping/);
});

test("Angel One equity requires a separate verified ISIN join and derivative normalization uses that canonical join",()=>{
 const [equity]=parseAngelOneInstrumentMaster([
  {token:"2885",symbol:"RELIANCE-EQ",name:"RELIANCE",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"",exch_seg:"nse_cm",tick_size:"5.000000"}
 ]);
 assert.throws(()=>normalizeAngelOneInstrument(equity),/separately verified exchange ISIN mapping/);
 const [option]=parseAngelOneInstrumentMaster([
  {token:"99999",symbol:"NIFTY01DEC2620850CE",name:"NIFTY",expiry:"01DEC2026",strike:"2085000.000000",lotsize:"65",instrumenttype:"OPTIDX",exch_seg:"nfo",tick_size:"5.000000"}
 ]);
 // A provider index label must never be joined to a similarly named equity.
 assert.throws(()=>normalizeAngelOneInstrument(option,{
  underlyingBySymbol:new Map([["NSE:NIFTY","EQ:NSE:"+isin]])
 }),/no verified canonical instrument mapping/);
});

test("fails closed for unsupported index/MCX rows and missing derivative underlyings",()=>{
 const [index]=parseUpstoxInstrumentMaster([
  {segment:"NSE_INDEX",name:"NIFTY 50",exchange:"NSE",instrument_type:"INDEX",instrument_key:"NSE_INDEX|Nifty 50",exchange_token:"99926000",trading_symbol:"Nifty 50"}
 ]);
 const normalizedIndex=normalizeUpstoxInstrument(index);
 assert.equal(normalizedIndex.instrumentType,"INDEX");
 assert.equal(normalizedIndex.instrumentId,"IDX:NSE:NIFTY50");
 const [indexFuture]=parseUpstoxInstrumentMaster([
  {segment:"NSE_FO",name:"NIFTY",exchange:"NSE",instrument_type:"FUTIDX",instrument_key:"NSE_FO|NIFTY26DECFUT",lot_size:65,tick_size:5,trading_symbol:"NIFTY FUT 31 DEC 26",expiry:expiryMs,underlying_key:"NSE_INDEX|Nifty 50",underlying_symbol:"NIFTY"}
 ]);
 assert.throws(()=>normalizeUpstoxInstrument(indexFuture,{
  underlyingByProviderKey:new Map([["NSE_INDEX|Nifty 50","EQ:NSE:"+isin]])
 }),/Index futures require a separately validated canonical index identity/);
 const [future]=parseUpstoxInstrumentMaster([
  {segment:"MCX_FO",name:"GOLD",exchange:"MCX",instrument_type:"FUT",instrument_key:"MCX_FO|123",lot_size:1,tick_size:1,exchange_token:"123",trading_symbol:"GOLD FUT",expiry:expiryMs,underlying_key:"MCX_EQ|GOLD"}
 ]);
 assert.throws(()=>normalizeUpstoxInstrument(future),/outside the supported/);
 const [option]=parseFyersInstrumentMaster({
  "NSE:RELIANCE26DEC1500CE":{fyToken:"1010002",symTicker:"NSE:RELIANCE26DEC1500CE",exchange:10,segment:11,exInstType:15,minLotSize:250,tickSize:0.05,expiryDate:expirySeconds,strikePrice:1500,optType:"CE",tradeStatus:1,exchangeName:"NSE",underFyTok:"missing"}
 });
 assert.throws(()=>normalizeFyersInstrument(option),/no verified canonical instrument mapping/);
});

test("underlying index rejects conflicting provider-key collisions",()=>{
 const canonical=[{instrumentType:"EQUITY",instrumentId:"EQ:NSE:INE000000001",providerInstrumentKey:"shared",providerSymbol:"A-EQ"}];
 const second={...canonical[0],instrumentId:"EQ:NSE:INE000000002",providerInstrumentKey:"shared",providerSymbol:"B-EQ"};
 assert.throws(()=>buildProviderUnderlyingIndex([...canonical,second]),/collision/);
});

test("normalizes a complete Upstox BOD master in two passes even when derivatives precede equities",()=>{
 const [future,option,equity]=parseUpstoxInstrumentMaster([
  {segment:"NSE_FO",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",instrument_type:"FUT",instrument_key:"NSE_FO|10001",lot_size:250,tick_size:5,trading_symbol:"RELIANCE FUT 31 DEC 26",expiry:expiryMs,underlying_key:"NSE_EQ|"+isin,underlying_symbol:"RELIANCE"},
  {segment:"NSE_FO",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",instrument_type:"CE",instrument_key:"NSE_FO|10002",lot_size:250,tick_size:5,trading_symbol:"RELIANCE 1500 CE 31 DEC 26",expiry:expiryMs,strike_price:1500,underlying_key:"NSE_EQ|"+isin,underlying_symbol:"RELIANCE"},
  {segment:"NSE_EQ",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",isin,instrument_type:"EQ",instrument_key:"NSE_EQ|"+isin,lot_size:1,tick_size:5,trading_symbol:"RELIANCE"}
 ]);
 const normalized=normalizeUpstoxInstrumentMaster([future,option,equity]);
 assert.equal(normalized.length,3);
 assert.equal(normalized[0].instrumentId,"EQ:NSE:"+isin);
 assert.equal(normalized[0].tickSizePaise,5);
 assert.equal(normalized[1].instrumentType,"FUTURE");
 assert.equal(normalized[2].instrumentType,"OPTION");
 assert.equal(normalized[2].strikePricePaise,150000);
});

test("Upstox index rows receive separate exchange-scoped INDEX identities for broad index coverage",()=>{
 const names=["NIFTY 50","NIFTY BANK","NIFTY MIDCAP 50","NIFTY NEXT 50","NIFTY IT","SENSEX","BANKEX","BSE MIDCAP"];
 const rows=names.map((name,i)=>({segment:i<5?"NSE_INDEX":"BSE_INDEX",name,exchange:i<5?"NSE":"BSE",instrument_type:"INDEX",instrument_key:(i<5?"NSE_INDEX|":"BSE_INDEX|")+name,exchange_token:String(99000+i),trading_symbol:name}));
 const parsed=parseUpstoxInstrumentMaster(rows);
 const normalized=normalizeUpstoxInstrumentMaster(parsed);
 assert.equal(normalized.length,names.length);
 assert.equal(normalized.find(x=>x.symbol==="NIFTY 50").instrumentId,"IDX:NSE:NIFTY50");
 assert.equal(normalized.find(x=>x.symbol==="NIFTY BANK").instrumentId,"IDX:NSE:NIFTYBANK");
 assert.equal(normalized.find(x=>x.symbol==="SENSEX").instrumentId,"IDX:BSE:SENSEX");
 assert.equal(normalized.find(x=>x.symbol==="BANKEX").instrumentId,"IDX:BSE:BANKEX");
 assert.ok(normalized.every(x=>x.instrumentType==="INDEX"&&x.isin===undefined));
});

test("Upstox complete-master normalizer fails closed when a derivative underlying is absent",()=>{
 const [equity,option]=parseUpstoxInstrumentMaster([
  {segment:"NSE_EQ",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",isin,instrument_type:"EQ",instrument_key:"NSE_EQ|"+isin,lot_size:1,tick_size:5,trading_symbol:"RELIANCE"},
  {segment:"NSE_FO",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",instrument_type:"CE",instrument_key:"NSE_FO|10002",lot_size:250,tick_size:5,trading_symbol:"RELIANCE 1500 CE 31 DEC 26",expiry:expiryMs,strike_price:1500,underlying_key:"missing"}
 ]);
 assert.throws(()=>normalizeUpstoxInstrumentMaster([equity,option]),/no verified canonical instrument mapping/);
});


test("Angel One crosswalk resolves exact aliases and excludes ambiguous canonical symbols",()=>{
 const references=buildAngelOneReferenceIndexes([
  {instrumentType:"EQUITY",exchange:"NSE",isin, instrumentId:"EQ:NSE:"+isin,symbol:"RELIANCE",providerSymbol:"NSE:RELIANCE-EQ"},
  {instrumentType:"EQUITY",exchange:"BSE",isin, instrumentId:"EQ:BSE:"+isin,symbol:"RELIANCE",providerSymbol:"BSE:RELIANCE-EQ"},
  {instrumentType:"EQUITY",exchange:"NSE",isin:"INE111A01017",instrumentId:"EQ:NSE:INE111A01017",symbol:"DUPLICATE",providerSymbol:"NSE:DUPLICATE-EQ"},
  {instrumentType:"EQUITY",exchange:"NSE",isin:"INE222A01018",instrumentId:"EQ:NSE:INE222A01018",symbol:"DUPLICATE",providerSymbol:"NSE:DUPLICATE-EQ"}
 ]);
 assert.equal(references.isinBySymbol.get("NSE:RELIANCE"),isin);
 assert.equal(references.isinBySymbol.get("BSE:RELIANCE"),isin);
 assert.equal(references.isinBySymbol.has("NSE:DUPLICATE"),false);
 assert.equal(references.underlyingBySymbol.get("NSE:RELIANCE"),"EQ:NSE:"+isin);
 assert.deepEqual(references.ambiguousAliases,["NSE:DUPLICATE"]);
 const [angelEquity]=parseAngelOneInstrumentMaster([
  {token:"2885",symbol:"RELIANCE-EQ",name:"RELIANCE",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"",exch_seg:"nse_cm",tick_size:"5.000000"}
 ]);
 const normalized=normalizeAngelOneInstrument(angelEquity,references);
 assert.equal(normalized.instrumentId,"EQ:NSE:"+isin);
 assert.throws(()=>normalizeAngelOneInstrument(angelEquity,{
  isinBySymbol:new Map(),underlyingBySymbol:new Map()
 }),/separately verified exchange ISIN mapping/);
});


test("Upstox complete master resolves index futures and options only through exchange-scoped index keys",()=>{
 const rows=parseUpstoxInstrumentMaster([
  {segment:"NSE_INDEX",name:"NIFTY 50",exchange:"NSE",instrument_type:"INDEX",instrument_key:"NSE_INDEX|Nifty 50",trading_symbol:"NIFTY 50"},
  {segment:"NSE_INDEX",name:"NIFTY BANK",exchange:"NSE",instrument_type:"INDEX",instrument_key:"NSE_INDEX|Nifty Bank",trading_symbol:"NIFTY BANK"},
  {segment:"BSE_INDEX",name:"SENSEX",exchange:"BSE",instrument_type:"INDEX",instrument_key:"BSE_INDEX|SENSEX",trading_symbol:"SENSEX"},
  {segment:"BSE_INDEX",name:"AUTO",exchange:"BSE",instrument_type:"INDEX",instrument_key:"BSE_INDEX|AUTO",trading_symbol:"AUTO"},
  {segment:"NSE_FO",name:"NIFTY 50",exchange:"NSE",instrument_type:"FUT",instrument_key:"NSE_FO|NIFTY-FUT",lot_size:25,tick_size:5,trading_symbol:"NIFTY FUT",expiry:expiryMs,underlying_key:"NSE_INDEX|Nifty 50",underlying_type:"INDEX"},
  {segment:"NSE_FO",name:"NIFTY BANK",exchange:"NSE",instrument_type:"CE",instrument_key:"NSE_FO|BANK-OPT",lot_size:15,tick_size:5,trading_symbol:"BANKNIFTY CE",expiry:expiryMs,strike_price:50000,underlying_key:"NSE_INDEX|Nifty Bank",underlying_type:"INDEX"},
  {segment:"BSE_FO",name:"SENSEX",exchange:"BSE",instrument_type:"FUT",instrument_key:"BSE_FO|SENSEX-FUT",lot_size:10,tick_size:5,trading_symbol:"SENSEX FUT",expiry:expiryMs,underlying_key:"BSE_INDEX|SENSEX",underlying_type:"INDEX"}
 ]);
 const normalized=normalizeUpstoxInstrumentMaster(rows);
 assert.deepEqual(normalized.filter(x=>x.instrumentType==="INDEX").map(x=>x.instrumentId).sort(),["IDX:BSE:BSEAUTO","IDX:BSE:SENSEX","IDX:NSE:NIFTY50","IDX:NSE:NIFTYBANK"]);
 const derivatives=normalized.filter(x=>x.instrumentType==="FUTURE"||x.instrumentType==="OPTION");
 assert.ok(derivatives.every(x=>x.underlyingInstrumentId.startsWith("IDX:")));
 assert.equal(normalized.find(x=>x.symbol==="AUTO").instrumentId,"IDX:BSE:BSEAUTO");
 assert.ok(derivatives.some(x=>x.instrumentId.startsWith("OPT:NSE:NSE_FO:IDX:NSE:NIFTYBANK:")));
 assert.ok(derivatives.some(x=>x.instrumentId.startsWith("FUT:BSE:BSE_FO:IDX:BSE:SENSEX:")));
});

test("rejects unknown Upstox index aliases rather than manufacturing canonical identities",()=>{
 const [unknown]=parseUpstoxInstrumentMaster([{segment:"NSE_INDEX",name:"MYSTERY INDEX",exchange:"NSE",instrument_type:"INDEX",instrument_key:"NSE_INDEX|MYSTERY",trading_symbol:"MYSTERY INDEX"}]);
 assert.throws(()=>normalizeUpstoxInstrument(unknown),/recognized, exchange-scoped canonical index code/);
});

test("Angel One AMXIDX rows become exchange-scoped index references, never equities",()=>{
 const parsed=parseAngelOneInstrumentMaster([
  {token:"99926000",symbol:"NIFTY 50",name:"NIFTY",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"AMXIDX",exch_seg:"NSE",tick_size:"0.000000"},
  {token:"99919000",symbol:"SENSEX",name:"SENSEX",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"AMXIDX",exch_seg:"BSE",tick_size:"0.000000"}
 ]);
 assert.deepEqual(parsed.map(x=>x.segment),["NSE_INDEX","BSE_INDEX"]);
 const indices=parsed.map(x=>normalizeAngelOneInstrument(x));
 assert.deepEqual(indices.map(x=>x.instrumentId),["IDX:NSE:NIFTY50","IDX:BSE:SENSEX"]);
 assert.ok(indices.every(x=>x.instrumentType==="INDEX"&&x.isin===undefined));
});

test("Angel One index derivatives resolve aliases to index IDs and reject equity/index crossover",()=>{
 const refs=buildAngelOneReferenceIndexes(
  [{instrumentType:"EQUITY",exchange:"NSE",isin,instrumentId:"EQ:NSE:"+isin,symbol:"NIFTY",providerSymbol:"NSE:NIFTY-EQ"}],
  [{instrumentType:"INDEX",exchange:"NSE",indexCode:"NIFTY50",instrumentId:"IDX:NSE:NIFTY50",symbol:"NIFTY 50",providerSymbol:"NIFTY 50"}]
 );
 const row={providerId:"angel_one",segment:"NSE_FO",exchange:"NSE",instrumentType:"FUTIDX",providerSymbol:"NIFTY27JAN27FUT",providerInstrumentKey:"nifty-fut",name:"NIFTY",underlyingSymbol:"NIFTY",tickSize:0.05,lotSize:25,expiry:"27JAN2027",raw:{symbol:"NIFTY27JAN27FUT"}};
 const future=normalizeAngelOneInstrument(row,refs);
 assert.equal(future.underlyingInstrumentId,"IDX:NSE:NIFTY50");
 const stockFuture=normalizeAngelOneInstrument({...row,instrumentType:"FUTSTK"},refs);
 assert.equal(stockFuture.underlyingInstrumentId,"EQ:NSE:"+isin);
 assert.notEqual(stockFuture.underlyingInstrumentId,future.underlyingInstrumentId);
});


test("FYERS index master aliases cover major NSE and BSE indices without cross-exchange IDs",()=>{
 const parsed=parseFyersInstrumentMaster({
  "NSE:NIFTY50-INDEX":{fyToken:"nse-50",symTicker:"NSE:NIFTY50-INDEX",exchange:10,segment:10,exInstType:10,exchangeName:"NSE",minLotSize:0,tickSize:0},
  "NSE:NIFTYBANK-INDEX":{fyToken:"nse-bank",symTicker:"NSE:NIFTYBANK-INDEX",exchange:10,segment:10,exInstType:10,exchangeName:"NSE",minLotSize:0,tickSize:0},
  "NSE:NIFTYNEXT50-INDEX":{fyToken:"nse-next",symTicker:"NSE:NIFTYNEXT50-INDEX",exchange:10,segment:10,exInstType:10,exchangeName:"NSE",minLotSize:0,tickSize:0},
  "NSE:NIFTYMIDCAP50-INDEX":{fyToken:"nse-mid",symTicker:"NSE:NIFTYMIDCAP50-INDEX",exchange:10,segment:10,exInstType:10,exchangeName:"NSE",minLotSize:0,tickSize:0},
  "BSE:SENSEX-INDEX":{fyToken:"bse-sensex",symTicker:"BSE:SENSEX-INDEX",exchange:12,segment:10,exInstType:10,exchangeName:"BSE",minLotSize:0,tickSize:0},
  "BSE:BANKEX-INDEX":{fyToken:"bse-bankex",symTicker:"BSE:BANKEX-INDEX",exchange:12,segment:10,exInstType:10,exchangeName:"BSE",minLotSize:0,tickSize:0}
 });
 const normalized=parsed.map(row=>normalizeFyersInstrument(row));
 const ids=new Set(normalized.map(x=>x.instrumentId));
 assert.deepEqual(ids,new Set(["IDX:NSE:NIFTY50","IDX:NSE:NIFTYBANK","IDX:NSE:NIFTYNEXT50","IDX:NSE:NIFTYMIDCAP50","IDX:BSE:SENSEX","IDX:BSE:BANKEX"]));
 assert.equal(normalized.find(x=>x.providerInstrumentKey==="nse-50").exchange,"NSE");
 assert.equal(normalized.find(x=>x.providerInstrumentKey==="bse-sensex").exchange,"BSE");
});


test("Upstox declared INDEX underlying cannot be mapped onto a similarly named equity",()=>{
 const [index]=parseUpstoxInstrumentMaster([{segment:"NSE_INDEX",name:"NIFTY 50",exchange:"NSE",instrument_type:"INDEX",instrument_key:"NSE_INDEX|Nifty 50",trading_symbol:"NIFTY 50"}]);
 const [future]=parseUpstoxInstrumentMaster([{segment:"NSE_FO",name:"NIFTY",exchange:"NSE",instrument_type:"FUT",instrument_key:"NSE_FO|NIFTY-FUT",lot_size:25,tick_size:5,trading_symbol:"NIFTY FUT",expiry:expiryMs,underlying_key:"NSE_INDEX|Nifty 50",underlying_type:"INDEX"}]);
 const wrongEquity=new Map([["NSE_INDEX|Nifty 50","EQ:NSE:"+isin]]);
 assert.throws(()=>normalizeUpstoxInstrument(future,{underlyingByProviderKey:wrongEquity}),/declared INDEX underlying resolved to a non-index identity/);
 const rightIndex=new Map([[index.providerInstrumentKey,normalizeUpstoxInstrument(index).instrumentId]]);
 const normalized=normalizeUpstoxInstrument(future,{indexByProviderKey:rightIndex});
 assert.equal(normalized.underlyingInstrumentId,"IDX:NSE:NIFTY50");
});

test("cross-verifies shared NSE/BSE index aliases across Upstox, FYERS and Angel One normalizers",()=>{
 const cases=[
  {exchange:"NSE",name:"NIFTY 50",code:"NIFTY50"},
  {exchange:"NSE",name:"NIFTY BANK",code:"NIFTYBANK"},
  {exchange:"NSE",name:"NIFTY NEXT 50",code:"NIFTYNEXT50"},
  {exchange:"NSE",name:"NIFTY MIDCAP 50",code:"NIFTYMIDCAP50"},
  {exchange:"NSE",name:"NIFTY IT",code:"NIFTYIT"},
  {exchange:"BSE",name:"S&P BSE SENSEX",code:"SENSEX"},
  {exchange:"BSE",name:"S&P BSE BANKEX",code:"BANKEX"},
  {exchange:"BSE",name:"S&P BSE MIDCAP",code:"BSEMIDCAP"},
  {exchange:"BSE",name:"S&P BSE SMALLCAP",code:"BSESMALLCAP"},
  {exchange:"BSE",name:"S&P BSE 100 LARGE CAP",code:"BSE100LARGECAP"}
 ];
 for(const item of cases){
  const prefix=item.exchange;
  const [upstoxRow]=parseUpstoxInstrumentMaster([{
   segment:prefix+"_INDEX",name:item.name,exchange:prefix,instrument_type:"INDEX",
   instrument_key:prefix+"_INDEX|fixture-"+item.code,trading_symbol:item.name
  }]);
  const [fyersRow]=parseFyersInstrumentMaster({
   [prefix+":"+item.name]:{
    fyToken:"fixture-"+item.code,symTicker:prefix+":"+item.name,
    exchangeName:prefix,segment:10,exInstType:10,minLotSize:0,tickSize:0
   }
  });
  const [angelRow]=parseAngelOneInstrumentMaster([{
   token:"fixture-"+item.code,symbol:item.name,name:item.name,expiry:"",
   strike:"-1.000000",lotsize:"1",instrumenttype:"AMXIDX",
   exch_seg:prefix,tick_size:"0.000000"
  }]);
  const normalized=[
   normalizeUpstoxInstrument(upstoxRow),
   normalizeFyersInstrument(fyersRow),
   normalizeAngelOneInstrument(angelRow)
  ];
  assert.deepEqual(normalized.map(row=>row.instrumentId),
   Array(3).fill("IDX:"+prefix+":"+item.code),item.name);
 }
});
test("complete Upstox master skips unknown index aliases and derivatives without verified underlyings",()=>{
 const rows=parseUpstoxInstrumentMaster([
  {segment:"NSE_INDEX",name:"NIFTY 50",exchange:"NSE",instrument_type:"INDEX",instrument_key:"NSE_INDEX|Nifty 50",trading_symbol:"NIFTY 50"},
  {segment:"NSE_INDEX",name:"UNLISTED TEST INDEX",exchange:"NSE",instrument_type:"INDEX",instrument_key:"NSE_INDEX|UNLISTED",trading_symbol:"UNLISTED TEST INDEX"},
  {segment:"NSE_FO",name:"UNLISTED TEST INDEX",exchange:"NSE",instrument_type:"FUT",instrument_key:"NSE_FO|UNLISTED-FUT",lot_size:25,tick_size:5,trading_symbol:"UNLISTED FUT",expiry:expiryMs,underlying_key:"NSE_INDEX|UNLISTED"}
 ]);
 const normalized=normalizeUpstoxInstrumentMaster(rows);
 assert.deepEqual(normalized.map(item=>item.instrumentId),["IDX:NSE:NIFTY50"]);
});
