"use strict";

function fail(provider,message){
 throw Object.assign(new Error(message),{code:"instrument_master_provider_payload_invalid",provider,status:422});
}
function text(value){return typeof value==="string"?value.trim():"";}
function positiveNumber(value){const number=Number(value);return Number.isFinite(number)&&number>0?number:null;}
function nonNegativeNumber(value){const number=Number(value);return Number.isFinite(number)&&number>=0?number:null;}
function commonRecord(providerId,providerInstrumentKey,providerSymbol,exchange,segment,providerSegment,instrumentType,raw){
 const segmentBelongsToExchange={NSE:/^(?:NSE_|NCD_)/,BSE:/^(?:BSE_|BCD_)/,MCX:/^MCX_/};
 if(!providerInstrumentKey||!providerSymbol||!["NSE","BSE","MCX"].includes(exchange)||!segment||!instrumentType){
  fail(providerId,"Provider instrument row is missing a stable key, symbol, exchange, segment or instrument type.");
 }
 if(!segmentBelongsToExchange[exchange].test(segment)) fail(providerId,"Provider instrument segment does not belong to its declared exchange.");
 return Object.freeze({
  providerId,providerInstrumentKey,providerSymbol,exchange,segment,providerSegment,instrumentType,
  raw:Object.freeze({...raw})
 });
}

/**
 * Upstox BOD complete.json.gz is an array of typed instruments. Preserve the
 * provider's stable instrument_key; exchange_token is not a substitute.
 */
function parseUpstoxInstrumentMaster(payload){
 if(!Array.isArray(payload)||payload.length===0||payload.length>500000)
  fail("upstox","Upstox master must be a non-empty JSON array within the row limit.");
 // Upstox's official Complete BOD file also publishes GLOBAL_INDEX and
 // GLOBAL_INDICATOR records. They are not exchange instruments supported by
 // this canonical model; omit those documented rows before parsing supported
 // provider records.
 const supportedPayload=payload.filter(row=>!(
  row&&row.exchange==="GLOBAL"&&["GLOBAL_INDEX","GLOBAL_INDICATOR"].includes(row.segment)
 ));
 return Object.freeze(supportedPayload.map(row=>{
  if(!row||typeof row!=="object"||Array.isArray(row)) fail("upstox","Upstox master contains a malformed row.");
  const record=commonRecord("upstox",text(row.instrument_key),text(row.trading_symbol),text(row.exchange),text(row.segment),text(row.segment),text(row.instrument_type),row);
  const lotSize=positiveNumber(row.lot_size);
  const tickSize=positiveNumber(row.tick_size);
  if(record.instrumentType!=="INDEX"&&(lotSize===null||tickSize===null)) fail("upstox","Upstox tradable instrument has invalid lot_size or tick_size.");
  return Object.freeze({...record,isin:text(row.isin)||null,name:text(row.name)||null,
   lotSize,tickSize,expiryMs:nonNegativeNumber(row.expiry),strikePrice:nonNegativeNumber(row.strike_price),
   underlyingSymbol:text(row.underlying_symbol)||null,underlyingKey:text(row.underlying_key)||null,
   underlyingType:text(row.underlying_type).toUpperCase()||null});
 }));
}

/**
 * Angel One OpenAPIScripMaster.json is a JSON array. Its exchange/segment codes
 * are lower-case provider enums; price fields are scaled by 100 in the source.
 */
function parseAngelOneInstrumentMaster(payload){
 if(!Array.isArray(payload)||payload.length===0||payload.length>500000)
  fail("angel_one","Angel One scrip master must be a non-empty JSON array within the row limit.");
 return Object.freeze(payload.map(row=>{
  if(!row||typeof row!=="object"||Array.isArray(row)) fail("angel_one","Angel One master contains a malformed row.");
  const segment=text(row.exch_seg).toUpperCase();
  const exchange=segment.startsWith("NSE")||segment.startsWith("NCD")||["NFO","CDS"].includes(segment)?"NSE":segment.startsWith("BSE")||["BFO","BCD"].includes(segment)?"BSE":segment.startsWith("MCX")?"MCX":null;
  const canonicalSegments={
   NSE_CM:"NSE_EQ",NSE:"NSE_EQ",NFO:"NSE_FO",CDS:"NCD_FO",NCD_FO:"NCD_FO",
   BSE_CM:"BSE_EQ",BSE:"BSE_EQ",BFO:"BSE_FO",BCD:"BCD_FO",MCX_FO:"MCX_COM"
  };
  const providerType=text(row.instrumenttype).toUpperCase();
  const indexRow=providerType==="AMXIDX"||segment==="NSE_INDEX"||segment==="BSE_INDEX";
  const canonicalSegment=indexRow?(exchange==="NSE"?"NSE_INDEX":exchange==="BSE"?"BSE_INDEX":""):canonicalSegments[segment]||"";
  const record=commonRecord("angel_one",text(row.token),text(row.symbol),exchange,canonicalSegment,segment,providerType||"UNKNOWN",row);
  const lotSize=positiveNumber(row.lotsize);
  const rawTick=positiveNumber(row.tick_size);
  const rawStrike=text(row.strike);
  const noStrike=row.strike===-1||rawStrike==="-1.000000"||rawStrike==="-1";
  const strike=noStrike?null:nonNegativeNumber(row.strike);
  if((!indexRow&&lotSize===null)||(!indexRow&&rawTick===null)||(!indexRow&&!noStrike&&strike===null)) fail("angel_one","Angel One instrument has invalid lotsize, tick_size or strike.");
  return Object.freeze({...record,name:text(row.name)||null,underlyingSymbol:text(row.name)||null,expiry:text(row.expiry)||null,
   lotSize:indexRow?null:lotSize,tickSize:indexRow?(rawTick===null?null:rawTick/100):rawTick/100,strikePrice:strike===null?null:strike/100,
   optionType:/((?:CE|PE))$/.exec(text(row.symbol))?.[1]||null});
 }));
}

/**
 * FYERS JSON masters are objects keyed by symbol ticker, not arrays. The key
 * and symTicker must agree so a corrupted/mismatched map cannot be accepted.
 */
function visitFyersInstrumentMaster(payload,visit){
 if(typeof visit!=="function")throw new TypeError("FYERS row visitor is required.");
 if(!payload||typeof payload!=="object"||Array.isArray(payload))
  fail("fyers","FYERS symbol master must be a keyed JSON object.");
 const keys=Object.keys(payload);
 if(keys.length===0||keys.length>500000)
  fail("fyers","FYERS symbol master must contain rows within the allowed limit.");
 for(const key of keys){
  const row=payload[key];
  if(!row||typeof row!=="object"||Array.isArray(row)) fail("fyers","FYERS master contains a malformed row.");
  const ticker=text(row.symTicker);
  if(!ticker||ticker!==key) fail("fyers","FYERS symbol-master key does not match symTicker.");
  const exchange=text(row.exchangeName).toUpperCase();
  const providerSegment=String(row.segment??"").trim();
  const segmentMaps={
   NSE:{"10":"NSE_EQ","11":"NSE_FO","12":"NCD_FO","20":"NSE_COM"},
   BSE:{"10":"BSE_EQ","11":"BSE_FO"},
   MCX:{"20":"MCX_COM"}
  };
  const baseSegment=segmentMaps[exchange]?.[providerSegment]||"";
  const typeCode=String(row.exInstType??"");
  const segment=baseSegment.endsWith("_EQ")&&typeCode==="10"?(exchange==="NSE"?"NSE_INDEX":"BSE_INDEX"):baseSegment;
  const instrumentType=String(row.exInstType??"UNKNOWN");
  const record=commonRecord("fyers",text(row.fyToken),ticker,exchange,segment,providerSegment,instrumentType,row);
  const lotSize=positiveNumber(row.minLotSize);
  const tickSize=positiveNumber(row.tickSize);
  const tradeStatus=row.tradeStatus===undefined||row.tradeStatus===""?null:Number(row.tradeStatus);
  if(typeCode!=="10"&&(lotSize===null||tickSize===null)) fail("fyers","FYERS tradable instrument has invalid minLotSize or tickSize.");
  if(tradeStatus!==null&&![0,1].includes(tradeStatus)) fail("fyers","FYERS tradeStatus must be 0, 1 or absent.");
  visit(Object.freeze({...record,isin:text(row.isin)||null,name:text(row.symDetails)||text(row.exSymName)||null,
   lotSize,tickSize,expiryTimestamp:nonNegativeNumber(row.expiryDate),strikePrice:nonNegativeNumber(row.strikePrice),
   tradeStatus,optionType:text(row.optType)||null,underlyingSymbol:text(row.underSym)||null,underlyingProviderKey:text(row.underFyTok)||null}));
 }
 return keys.length;
}

function parseFyersInstrumentMaster(payload){
 const records=[];
 visitFyersInstrumentMaster(payload, record=>records.push(record));
 return Object.freeze(records);
}

module.exports={parseUpstoxInstrumentMaster,parseAngelOneInstrumentMaster,parseFyersInstrumentMaster,visitFyersInstrumentMaster};
