"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {searchUpstoxInstruments}=require("../lib/upstox-instrument-search");

function ok(data,meta={page:{page_number:1,total_pages:1,records:30,total_records:data.length}}){
  return {ok:true,status:200,payload:{status:"success",data,meta_data:meta}};
}
function bad(message){
  return {ok:false,status:400,payload:{errors:[{errorCode:"UDAPI1171",message}]}};
}
function harness(responses){
  const calls=[];
  return {
    calls,
    async fetchProvider(url,init){
      const parsed=new URL(url);calls.push({exchange:parsed.searchParams.get("exchanges"),query:parsed.searchParams.get("query"),segments:parsed.searchParams.get("segments"),headers:init.headers});
      const response=responses.shift();
      if(!response)throw new Error("Unexpected provider request");
      return {ok:response.ok,status:response.status,headers:{get(){return null;}},payload:response.payload};
    },
    async readProviderJson(response){return response.payload;}
  };
}

test("retries documented ALL search per exchange when provider rejects combined exchange filters",async()=>{
  const h=harness([
    bad("Please Enter Correct Segment And Exchange Values"),
    ok([{instrument_key:"NSE_EQ|INE002A01018",exchange:"NSE"}]),
    ok([{instrument_key:"BSE_EQ|INE002A01018",exchange:"BSE"}])
  ]);
  const result=await searchUpstoxInstruments({
    ...h,token:"user-token",params:new URLSearchParams({query:"RELIANCE",segments:"EQ",page_number:"1",records:"30"})
  });
  assert.deepEqual(h.calls.map(x=>x.exchange),["NSE,BSE","NSE","BSE"]);
  assert.deepEqual(result.data.map(x=>x.instrument_key),["NSE_EQ|INE002A01018","BSE_EQ|INE002A01018"]);
  assert.equal(result.meta_data.page.total_records,2);
  assert.equal(h.calls.every(x=>x.query==="RELIANCE"&&x.segments==="EQ"),true);
});

test("does not retry explicit single-exchange searches",async()=>{
  const h=harness([bad("Please Enter Correct Segment And Exchange Values")]);
  await assert.rejects(searchUpstoxInstruments({
    ...h,token:"user-token",exchange:"NSE",params:new URLSearchParams({query:"RELIANCE",segments:"EQ"})
  }),/Correct Segment And Exchange Values/);
  assert.equal(h.calls.length,1);
});

test("does not retry unrelated provider validation errors",async()=>{
  const h=harness([bad("Query parameter cannot be empty")]);
  await assert.rejects(searchUpstoxInstruments({
    ...h,token:"user-token",params:new URLSearchParams({query:"RELIANCE",segments:"EQ"})
  }),/Query parameter cannot be empty/);
  assert.equal(h.calls.length,1);
});

test("keeps a successful exchange result if the other exchange rejects the same filter",async()=>{
  const h=harness([
    bad("Please Enter Correct Segment And Exchange Values"),
    ok([{instrument_key:"NSE_INDEX|Nifty 50",exchange:"NSE"}]),
    bad("Please Enter Correct Segment And Exchange Values")
  ]);
  const result=await searchUpstoxInstruments({
    ...h,token:"user-token",params:new URLSearchParams({query:"NIFTY",segments:"INDEX"})
  });
  assert.deepEqual(result.data.map(x=>x.instrument_key),["NSE_INDEX|Nifty 50"]);
});
