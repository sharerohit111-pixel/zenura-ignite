"use strict";

const {upstoxHttpError,providerDiagnostic}=require("./upstox-http-policy");

function isExchangeFilterRejection(response,payload){
  if(Number(response?.status)!==400)return false;
  return /correct segment and exchange values/i.test(providerDiagnostic(payload).providerMessage||"");
}

async function requestInstrumentSearch({fetchProvider,readProviderJson,token,params,exchange}){
  const query=new URLSearchParams(params);
  query.set("exchanges",exchange);
  const response=await fetchProvider("https://api.upstox.com/v2/instruments/search?"+query.toString(),{
    headers:{Authorization:"Bearer "+token,Accept:"application/json","Content-Type":"application/json"}
  });
  const payload=await readProviderJson(response);
  if(!response.ok)throw Object.assign(upstoxHttpError(response,{payload}),{
    providerResponse:response,providerPayload:payload
  });
  return payload;
}

async function searchUpstoxInstruments({fetchProvider,readProviderJson,token,params,exchange="ALL"}){
  if(exchange!=="ALL"){
    return requestInstrumentSearch({fetchProvider,readProviderJson,token,params,exchange});
  }
  try{
    return await requestInstrumentSearch({fetchProvider,readProviderJson,token,params,exchange:"NSE,BSE"});
  }catch(error){
    if(!isExchangeFilterRejection(error.providerResponse,error.providerPayload))throw error;
    // Some provider edge responses reject a multi-exchange filter despite the
    // documented comma-separated form. Retry the same exact query once per
    // exchange; never broaden the segment/type filters or invent instruments.
    const successful=[];
    const failures=[];
    for(const singleExchange of ["NSE","BSE"]){
      try{
        successful.push(await requestInstrumentSearch({
          fetchProvider,readProviderJson,token,params,exchange:singleExchange
        }));
      }catch(fallbackError){
        failures.push(fallbackError);
        if(!isExchangeFilterRejection(fallbackError.providerResponse,fallbackError.providerPayload))throw fallbackError;
      }
    }
    if(!successful.length)throw failures.at(-1)||error;
    if(successful.length===1)return successful[0];
    const rows=new Map();
    for(const payload of successful)for(const item of Array.isArray(payload?.data)?payload.data:[]){
      if(typeof item?.instrument_key==="string")rows.set(item.instrument_key,item);
    }
    const pages=successful.map(payload=>payload?.meta_data?.page||{});
    return {
      ...successful[0],
      data:[...rows.values()],
      meta_data:{page:{
        page_number:Math.max(1,...pages.map(page=>Number(page.page_number)||1)),
        total_pages:Math.max(1,...pages.map(page=>Number(page.total_pages)||1)),
        records:pages.reduce((sum,page)=>sum+(Number(page.records)||0),0),
        total_records:pages.reduce((sum,page)=>sum+(Number(page.total_records)||0),0)
      }}
    };
  }
}

module.exports={searchUpstoxInstruments,isExchangeFilterRejection};
