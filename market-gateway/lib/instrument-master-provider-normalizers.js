"use strict";

const {normalizeInstrumentRecord}=require("./instrument-identity");
const {canonicalIndexCode}=require("./canonical-index-code");

function fail(provider,message){
 throw Object.assign(new Error(message),{code:"instrument_master_provider_normalization_rejected",provider,status:422});
}
function paise(value,label,provider,{alreadyPaise=false}={}){
 const amount=Number(value);
 const scaled=alreadyPaise?amount:amount*100;
 const rounded=Math.round(scaled);
 if(!Number.isFinite(scaled)||!Number.isSafeInteger(rounded)||rounded<=0||Math.abs(scaled-rounded)>1e-7)
  fail(provider,label+" cannot be represented as a positive integer-paise value.");
 return rounded;
}
function isoFromEpoch(value,unit,provider){
 const timestamp=Number(value);
 if(!Number.isSafeInteger(timestamp)||timestamp<=0) fail(provider,"Derivative expiry timestamp is invalid.");
 const milliseconds=unit==="seconds"?timestamp*1000:timestamp;
 if(!Number.isSafeInteger(milliseconds)) fail(provider,"Derivative expiry timestamp is outside the supported range.");
 const date=new Date(milliseconds);
 if(!Number.isFinite(date.getTime())) fail(provider,"Derivative expiry timestamp is outside the supported range.");
 return date.toISOString().slice(0,10);
}
function isoFromAngelExpiry(value,provider){
 const match=/^(\d{2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{4})$/.exec(String(value||"").trim().toUpperCase());
 if(!match) fail(provider,"Angel One derivative expiry must use DDMMMYYYY.");
 const months={JAN:"01",FEB:"02",MAR:"03",APR:"04",MAY:"05",JUN:"06",JUL:"07",AUG:"08",SEP:"09",OCT:"10",NOV:"11",DEC:"12"};
 const date=match[3]+"-"+months[match[2]]+"-"+match[1];
 const parsed=new Date(date+"T00:00:00Z");
 if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date) fail(provider,"Angel One derivative expiry is not a real calendar date.");
 return date;
}
function underlyingId(map,key,provider){
 const value=map instanceof Map?map.get(key):map?.[key];
 if(typeof value!=="string"||!value.trim()) fail(provider,"Derivative underlying has no verified canonical instrument mapping.");
 return value.trim();
}
function symbolOf(row){
 const raw=row.raw||{};
 return String(raw.trading_symbol||raw.exSymbol||raw.exSymName||row.providerSymbol||"").trim();
}
function buildCanonicalInput(row,providerId,{instrumentType,tickSizePaise,underlyingInstrumentId,expiryDate,strikePricePaise}={}){
 return {
  segment:row.segment,instrumentType,providerInstrumentKey:row.providerInstrumentKey,
  providerSymbol:row.providerSymbol,symbol:symbolOf(row),tickSizePaise,lotSize:row.lotSize,
  isin:row.isin||undefined,underlyingInstrumentId,expiryDate,strikePricePaise,optionType:row.optionType||undefined
 };
}

function normalizeUpstoxInstrument(row,{underlyingByProviderKey=new Map(),indexByProviderKey=new Map()}={}){
 const provider="upstox";
 if(!row||row.providerId!==provider) fail(provider,"Parsed Upstox instrument row is required.");
 const equity=["NSE_EQ","BSE_EQ"].includes(row.segment);
 const index=row.segment===(row.exchange==="NSE"?"NSE_INDEX":"BSE_INDEX")&&row.instrumentType==="INDEX";
 const derivative=["NSE_FO","BSE_FO"].includes(row.segment);
 let instrumentType;
 if(index) instrumentType="INDEX";
 else if(equity&&row.instrumentType!=="INDEX") instrumentType="EQUITY";
 else if(derivative&&["CE","PE"].includes(row.instrumentType)) instrumentType="OPTION";
 else if(derivative&&["FUT","FUTSTK","FUTIDX"].includes(row.instrumentType)) instrumentType="FUTURE";
 else fail(provider,"Upstox instrument type or segment is outside the supported NSE/BSE equity and F&O identity model.");
 const tickSizePaise=instrumentType==="INDEX"?null:paise(row.tickSize,"Upstox tick_size",provider,{alreadyPaise:true});
 if(instrumentType==="INDEX") {
  const indexCode=canonicalIndexCode(row.exchange,row.providerSymbol||row.name||symbolOf(row));
  if(!indexCode) fail(provider,"Upstox index row has no recognized, exchange-scoped canonical index code.");
  const input=buildCanonicalInput(row,provider,{instrumentType,tickSizePaise});
  input.indexCode=indexCode;
  input.lotSize=null;
  return normalizeInstrumentRecord(input,{providerId:provider,exchange:row.exchange});
 }
 let underlyingInstrumentId,expiryDate,strikePricePaise;
 if(instrumentType!=="EQUITY"){
  const equityUnderlying=underlyingByProviderKey instanceof Map?underlyingByProviderKey.get(row.underlyingKey):underlyingByProviderKey?.[row.underlyingKey];
  const indexUnderlying=indexByProviderKey instanceof Map?indexByProviderKey.get(row.underlyingKey):indexByProviderKey?.[row.underlyingKey];
  if(equityUnderlying&&indexUnderlying&&equityUnderlying!==indexUnderlying) fail(provider,"Upstox derivative underlying key is ambiguous across equity and index masters.");
  underlyingInstrumentId=indexUnderlying||equityUnderlying;
  if(!underlyingInstrumentId) fail(provider,"Derivative underlying has no verified canonical instrument mapping.");
  if(row.instrumentType==="FUTIDX"&&!underlyingInstrumentId.startsWith("IDX:")) fail(provider,"Index futures require a separately validated canonical index identity; an equity identity is not accepted.");
  if(row.instrumentType==="FUTSTK"&&!underlyingInstrumentId.startsWith("EQ:")) fail(provider,"Upstox stock future must resolve to a canonical equity identity.");
  const declaredUnderlyingType=String(row.underlyingType||"").toUpperCase();
  if(declaredUnderlyingType==="INDEX"&&!underlyingInstrumentId.startsWith("IDX:")) fail(provider,"Upstox declared INDEX underlying resolved to a non-index identity.");
  if(declaredUnderlyingType==="EQUITY"&&!underlyingInstrumentId.startsWith("EQ:")) fail(provider,"Upstox declared EQUITY underlying resolved to a non-equity identity.");
  if(declaredUnderlyingType&& !["INDEX","EQUITY","COM","CUR","IRD"].includes(declaredUnderlyingType)) fail(provider,"Upstox derivative has an unsupported declared underlying_type.");
  if(declaredUnderlyingType==="COM"||declaredUnderlyingType==="CUR"||declaredUnderlyingType==="IRD") fail(provider,"Upstox non-equity/index derivative underlying is outside this NSE/BSE identity model.");
  expiryDate=isoFromEpoch(row.expiryMs,"milliseconds",provider);
  if(instrumentType==="OPTION") strikePricePaise=paise(row.strikePrice,"Upstox strike_price",provider);
 }
 const input=buildCanonicalInput(row,provider,{
  instrumentType,tickSizePaise,underlyingInstrumentId,expiryDate,strikePricePaise
 });
 if(instrumentType==="OPTION") input.optionType=row.instrumentType;
 return normalizeInstrumentRecord(input,{providerId:provider,exchange:row.exchange});
}

function normalizeFyersInstrument(row,{underlyingByProviderKey=new Map(),indexByProviderKey=new Map()}={}){
 const provider="fyers";
 if(!row||row.providerId!==provider) fail(provider,"Parsed FYERS instrument row is required.");
 const indexRow=["NSE_INDEX","BSE_INDEX"].includes(row.segment)&&row.instrumentType==="10";
 const derivative=["NSE_FO","BSE_FO"].includes(row.segment);
 let instrumentType;
 if(indexRow) instrumentType="INDEX";
 else if(["NSE_EQ","BSE_EQ"].includes(row.segment)&&row.instrumentType==="0") instrumentType="EQUITY";
 else if(derivative&&["11","14"].includes(row.instrumentType)&&["CE","PE","XX"].includes(row.optionType)) instrumentType=row.optionType==="XX"?"FUTURE":"OPTION";
 else if(derivative&&["13","15"].includes(row.instrumentType)&&["CE","PE","XX"].includes(row.optionType)) instrumentType=row.optionType==="XX"?"FUTURE":"OPTION";
 else fail(provider,"FYERS instrument type or segment is outside the supported NSE/BSE equity, index and F&O identity model.");
 if(row.tradeStatus===0) fail(provider,"Inactive FYERS instrument cannot enter the active canonical master.");
 if(instrumentType==="INDEX"){
  const indexCode=canonicalIndexCode(row.exchange,row.providerSymbol||row.name);
  if(!indexCode) fail(provider,"FYERS index ticker has no recognized, exchange-scoped canonical index code.");
  const input=buildCanonicalInput(row,provider,{instrumentType,tickSizePaise:null});
  input.indexCode=indexCode;input.lotSize=null;
  return normalizeInstrumentRecord(input,{providerId:provider,exchange:row.exchange});
 }
 const tickSizePaise=paise(row.tickSize,"FYERS tickSize",provider);
 let underlyingInstrumentId,expiryDate,strikePricePaise;
 if(instrumentType!=="EQUITY"){
  const indexDerivative=["11","14"].includes(row.instrumentType);
  underlyingInstrumentId=underlyingId(indexDerivative?indexByProviderKey:underlyingByProviderKey,row.underlyingProviderKey,provider);
  expiryDate=isoFromEpoch(row.expiryTimestamp,"seconds",provider);
  if(instrumentType==="OPTION") strikePricePaise=paise(row.strikePrice,"FYERS strikePrice",provider);
 }
 return normalizeInstrumentRecord(buildCanonicalInput(row,provider,{
  instrumentType,tickSizePaise,underlyingInstrumentId,expiryDate,strikePricePaise
 }),{providerId:provider,exchange:row.exchange});
}

function normalizeSymbolAlias(value){
 const raw=String(value||"").trim().toUpperCase();
 if(!raw)return "";
 return raw.replace(/^(?:NSE|BSE):/,"").replace(/-EQ$/,"").replace(/[^A-Z0-9]/g,"");
}

/**
 * Build strict Angel One joins only from separately attested canonical cash
 * equities. Conflicting aliases are removed rather than guessed.
 */
function buildAngelOneReferenceIndexes(canonicalEquities,canonicalIndices=[]){
 if(!Array.isArray(canonicalEquities)||!Array.isArray(canonicalIndices))throw new TypeError("Attested canonical equity and index references are required.");
 const candidates=new Map();
 for(const item of canonicalEquities){
  if(!item||item.instrumentType!=="EQUITY"||!["NSE","BSE"].includes(item.exchange)||
     typeof item.isin!=="string"||typeof item.instrumentId!=="string"||
     item.instrumentId!=="EQ:"+item.exchange+":"+item.isin)continue;
  for(const value of [item.symbol,item.providerSymbol]){
   const alias=normalizeSymbolAlias(value);
   if(!alias)continue;
   const key=item.exchange+":"+alias;
   if(!candidates.has(key))candidates.set(key,new Set());
   candidates.get(key).add(item.instrumentId);
  }
 }
 const isinBySymbol=new Map(),underlyingBySymbol=new Map(),ambiguousAliases=[];
 for(const [key,ids] of candidates){
  if(ids.size!==1){ambiguousAliases.push(key);continue;}
  const id=[...ids][0],isin=id.split(":").at(-1);
  isinBySymbol.set(key,isin);
  underlyingBySymbol.set(key,id);
 }
 const indexCandidates=new Map();
 for(const item of canonicalIndices){
  if(!item||item.instrumentType!=="INDEX"||!["NSE","BSE"].includes(item.exchange)||
     typeof item.instrumentId!=="string"||item.instrumentId!=="IDX:"+item.exchange+":"+item.indexCode)continue;
  for(const value of [item.symbol,item.providerSymbol,item.indexCode]){
   const alias=normalizeSymbolAlias(value);if(!alias)continue;
   const key=item.exchange+":"+alias;
   if(!indexCandidates.has(key))indexCandidates.set(key,new Set());
   indexCandidates.get(key).add(item.instrumentId);
   const canonical=canonicalIndexCode(item.exchange,value);
   if(canonical){const canonicalKey=item.exchange+":"+canonical;if(!indexCandidates.has(canonicalKey))indexCandidates.set(canonicalKey,new Set());indexCandidates.get(canonicalKey).add(item.instrumentId);}
  }
 }
 const indexBySymbol=new Map();
 for(const [key,ids] of indexCandidates)if(ids.size===1)indexBySymbol.set(key,[...ids][0]);
 return Object.freeze({isinBySymbol,underlyingBySymbol,indexBySymbol,ambiguousAliases:Object.freeze(ambiguousAliases)});
}

function normalizeAngelOneInstrument(row,{underlyingBySymbol=new Map(),isinBySymbol=new Map(),indexBySymbol=new Map()}={}){
 const provider="angel_one";
 if(!row||row.providerId!==provider) fail(provider,"Parsed Angel One instrument row is required.");
 const equity=["NSE_EQ","BSE_EQ"].includes(row.segment);
 const derivative=["NSE_FO","BSE_FO"].includes(row.segment);
 let instrumentType;
 if(["NSE_INDEX","BSE_INDEX"].includes(row.segment)&&row.instrumentType==="AMXIDX") instrumentType="INDEX";
 else if(equity) instrumentType="EQUITY";
 else if(derivative&&/^OPT/.test(row.instrumentType)) instrumentType="OPTION";
 else if(derivative&&/^FUT/.test(row.instrumentType)) instrumentType="FUTURE";
 else fail(provider,"Angel One instrument type or segment is outside the supported NSE/BSE equity and F&O identity model.");
 const symbol=symbolOf(row);
 const alias=row.exchange+":"+normalizeSymbolAlias(symbol);
 const isin=isinBySymbol instanceof Map?isinBySymbol.get(alias):isinBySymbol?.[alias];
 if(instrumentType==="EQUITY"&&(!isin||typeof isin!=="string"))
  fail(provider,"Angel One scrip master does not supply ISIN; a separately verified exchange ISIN mapping is required.");
 const tickSizePaise=instrumentType==="INDEX"?null:paise(row.tickSize,"Angel One tick_size",provider);
 if(instrumentType==="INDEX"){
  const indexCode=canonicalIndexCode(row.exchange,row.providerSymbol||row.name||symbol);
  if(!indexCode)fail(provider,"Angel One index row has no recognized, exchange-scoped canonical index code.");
  const input=buildCanonicalInput(row,provider,{instrumentType,tickSizePaise});input.indexCode=indexCode;input.lotSize=null;
  return normalizeInstrumentRecord(input,{providerId:provider,exchange:row.exchange});
 }
 let underlyingInstrumentId,expiryDate,strikePricePaise;
 if(instrumentType!=="EQUITY"){
  const key=row.underlyingSymbol||row.name||symbol;
  const indexDerivative=/^(?:OPTIDX|FUTIDX)$/.test(row.instrumentType||"");
  const canonicalUnderlying=indexDerivative?canonicalIndexCode(row.exchange,key):null;
  const underlyingAlias=row.exchange+":"+(canonicalUnderlying||normalizeSymbolAlias(key));
  underlyingInstrumentId=indexDerivative
   ?underlyingId(indexBySymbol,underlyingAlias,provider)
   :underlyingId(underlyingBySymbol,underlyingAlias,provider);
  if(indexDerivative&&!underlyingInstrumentId.startsWith("IDX:"))fail(provider,"Angel One index derivative cannot resolve to an equity identity.");
  if(!indexDerivative&&underlyingInstrumentId.startsWith("IDX:"))fail(provider,"Angel One stock derivative cannot resolve to an index identity.");
  expiryDate=isoFromAngelExpiry(row.expiry,provider);
  if(instrumentType==="OPTION") strikePricePaise=paise(row.strikePrice,"Angel One strike",provider);
 }
 const input=buildCanonicalInput(row,provider,{instrumentType,tickSizePaise,underlyingInstrumentId,expiryDate,strikePricePaise});
 if(instrumentType==="EQUITY") input.isin=isin;
 return normalizeInstrumentRecord(input,{providerId:provider,exchange:row.exchange});
}

/**
 * Canonicalizes supported NSE/BSE instruments from one complete Upstox BOD
 * master. Equity records are normalized first; only then can derivative rows
 * resolve their underlying key. Unsupported index/commodity segments are
 * deliberately excluded rather than coerced into equity identities.
 */
function normalizeUpstoxInstrumentMaster(rows){
 if(!Array.isArray(rows)||rows.length===0) fail("upstox","Parsed Upstox instrument master rows are required.");
 const equityRows=rows.filter(row=>["NSE_EQ","BSE_EQ"].includes(row.segment)&&row.instrumentType!=="INDEX");
 const indexRows=rows.filter(row=>["NSE_INDEX","BSE_INDEX"].includes(row.segment)&&row.instrumentType==="INDEX"&&
  !!canonicalIndexCode(row.exchange,row.providerSymbol||row.name||symbolOf(row)));
 const derivativeRows=rows.filter(row=>["NSE_FO","BSE_FO"].includes(row.segment));
 const equities=equityRows.map(row=>normalizeUpstoxInstrument(row));
 const indices=indexRows.map(row=>normalizeUpstoxInstrument(row));
 if(equities.length===0&&indices.length===0) fail("upstox","Upstox master contains no supported NSE/BSE equity or index references.");
 // Provider instrument keys are exchange-scoped. Trading symbols can repeat
 // across NSE/BSE (and occasionally within an exchange). Never let a bare
 // symbol collision abort the entire master or select a guessed underlying.
 function scopedLookup(sourceRows,canonicalRows,exchange){
  const native=new Map(),aliases=new Map(),ambiguous=new Set();
  for(let i=0;i<sourceRows.length;i++){
   const row=sourceRows[i],id=canonicalRows[i].instrumentId;
   if(row.exchange!==exchange)continue;
   const key=row.providerInstrumentKey,prior=native.get(key);
   if(prior&&prior!==id)fail("upstox","Conflicting native instrument key in "+exchange+".");
   native.set(key,id);
   const alias=row.providerSymbol;
   if(!alias||ambiguous.has(alias))continue;
   const previous=aliases.get(alias);
   if(previous&&previous!==id){aliases.delete(alias);ambiguous.add(alias);}
   else aliases.set(alias,id);
  }
  for(const [alias,id] of aliases)if(!native.has(alias))native.set(alias,id);
  return native;
 }
 const byExchange=new Map(["NSE","BSE"].map(exchange=>[exchange,{
  underlyingByProviderKey:scopedLookup(equityRows,equities,exchange),
  indexByProviderKey:scopedLookup(indexRows,indices,exchange)
 }]));
 const derivatives=derivativeRows.flatMap(row=>{
  const maps=byExchange.get(row.exchange);
  if(!maps)return [];
  const equity=maps.underlyingByProviderKey.get(row.underlyingKey);
  const index=maps.indexByProviderKey.get(row.underlyingKey);
  if(!equity&&!index||equity&&index&&equity!==index)return [];
  return [normalizeUpstoxInstrument(row,maps)];
 });
 const result=[...equities,...indices,...derivatives];
 const ids=new Set();
 for(const item of result){
  if(ids.has(item.instrumentId)) fail("upstox","Upstox master contains duplicate canonical identities.");
  ids.add(item.instrumentId);
 }
 return Object.freeze(result);
}

function buildProviderIndexIndex(canonicalIndices){
 if(!Array.isArray(canonicalIndices))throw new TypeError("Canonical index records must be an array.");
 const result=new Map();
 for(const item of canonicalIndices){
  if(!item||item.instrumentType!=="INDEX"||typeof item.instrumentId!=="string"||
     typeof item.providerInstrumentKey!=="string"||!item.providerInstrumentKey.trim())continue;
  const prior=result.get(item.providerInstrumentKey);
  if(prior&&prior!==item.instrumentId)throw new Error("Provider index underlying key collision detected.");
  result.set(item.providerInstrumentKey,item.instrumentId);
 }
 return result;
}

function buildProviderUnderlyingIndex(canonicalEquities){
 if(!Array.isArray(canonicalEquities)) throw new TypeError("Canonical equity records must be an array.");
 const result=new Map();
 for(const item of canonicalEquities){
  if(!item||item.instrumentType!=="EQUITY"||typeof item.instrumentId!=="string"||
     typeof item.providerInstrumentKey!=="string"||!item.providerInstrumentKey.trim()||
     typeof item.providerSymbol!=="string"||!item.providerSymbol.trim()){
   throw new TypeError("Underlying index accepts only validated canonical equity records.");
  }
  for(const key of [item.providerInstrumentKey,item.providerSymbol]){
   const existing=result.get(key);
   if(existing&&existing!==item.instrumentId) throw new Error("Provider underlying key collision detected.");
   result.set(key,item.instrumentId);
  }
 }
 return result;
}

module.exports={
 normalizeUpstoxInstrument,normalizeAngelOneInstrument,normalizeFyersInstrument,
 normalizeUpstoxInstrumentMaster,buildProviderUnderlyingIndex,buildProviderIndexIndex,buildAngelOneReferenceIndexes,normalizeSymbolAlias
};
