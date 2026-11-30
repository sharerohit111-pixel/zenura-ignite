"use strict";
function findMarketQuoteEntry(payload,instrumentKey){
  if(typeof instrumentKey!=="string"||!instrumentKey)return null;
  const data=payload&&payload.data;
  if(!data||typeof data!=="object"||Array.isArray(data))return null;
  const direct=data[instrumentKey];
  if(direct&&direct.instrument_token===instrumentKey)return direct;
  return Object.values(data).find(entry=>entry&&entry.instrument_token===instrumentKey)||null;
}
module.exports={findMarketQuoteEntry};
