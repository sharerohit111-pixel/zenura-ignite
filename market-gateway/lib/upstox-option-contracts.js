"use strict";

function normalizeSymbol(value){
  const symbol=String(value??"").toUpperCase().replace(/[^A-Z0-9]/g,"");
  if(symbol==="NIFTYBANK"||symbol==="BANKNIFTY")return "BANKNIFTY";
  if(symbol==="NIFTY50"||symbol==="NIFTY")return "NIFTY";
  return symbol;
}

function normalizeUnderlyingKey(value){
  const raw=String(value??"").trim();
  const separator=raw.indexOf("|");
  if(separator<1)return "";
  const segment=raw.slice(0,separator).toUpperCase();
  const symbol=normalizeSymbol(raw.slice(separator+1));
  return segment+"|"+symbol;
}

function normalizeExpiryDate(value){
  if(typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value))return value;
  if(typeof value==="number"&&Number.isFinite(value)){
    const date=new Date(value);
    if(!Number.isNaN(date.getTime())){\n      const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date);\n      const values=Object.fromEntries(parts.map(part=>[part.type,part.value]));\n      return values.year+"-"+values.month+"-"+values.day;\n    }
  }
  return "";
}

function normalizeOptionContracts(payload,underlyingKey){
  const expected=normalizeUnderlyingKey(underlyingKey);
  if(!expected)return [];
  const expectedSegment=expected.startsWith("BSE_INDEX|")||expected.startsWith("BSE_EQ|")?"BSE":"NSE";
  const expectedFoSegment=expectedSegment+"_FO";
  const rows=Array.isArray(payload?.data)?payload.data:[];
  const accepted=[];
  for(const item of rows){
    if(!item||typeof item!=="object")continue;
    const returnedUnderlying=normalizeUnderlyingKey(item.underlying_key);
    if(returnedUnderlying!==expected)continue;
    if(item.segment!==expectedFoSegment||item.exchange!==expectedSegment)continue;
    if(!["CE","PE"].includes(item.instrument_type))continue;
    if(typeof item.instrument_key!=="string"||!/^NSE_FO\|[A-Za-z0-9 ._-]{1,80}$|^BSE_FO\|[A-Za-z0-9 ._-]{1,80}$/.test(item.instrument_key))continue;
    if(typeof item.trading_symbol!=="string"||!item.trading_symbol.trim())continue;
    const expiry=normalizeExpiryDate(item.expiry);
    if(!expiry)continue;
    const lotSize=Number(item.lot_size),tickSize=Number(item.tick_size);
    if(!Number.isSafeInteger(lotSize)||lotSize<=0||!Number.isFinite(tickSize)||tickSize<=0)continue;
    accepted.push({...item,expiry,lot_size:lotSize,tick_size:tickSize});
  }
  return accepted.sort((a,b)=>a.expiry.localeCompare(b.expiry)||Number(a.strike_price)-Number(b.strike_price));
}

module.exports={normalizeSymbol,normalizeUnderlyingKey,normalizeExpiryDate,normalizeOptionContracts};
