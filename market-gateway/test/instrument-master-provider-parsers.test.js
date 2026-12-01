"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {
 parseUpstoxInstrumentMaster,parseAngelOneInstrumentMaster,parseFyersInstrumentMaster
}=require("../lib/instrument-master-provider-parsers");

test("parses Upstox BOD array rows and preserves stable instrument keys",()=>{
 const result=parseUpstoxInstrumentMaster([
  {segment:"NSE_EQ",name:"STATE BANK OF INDIA",exchange:"NSE",isin:"INE062A01020",instrument_type:"EQ",instrument_key:"NSE_EQ|INE062A01020",lot_size:1,tick_size:0.05,exchange_token:"3045",trading_symbol:"SBIN"},
  {segment:"MCX_FO",name:"GOLD",exchange:"MCX",instrument_type:"FUT",instrument_key:"MCX_FO|12345",lot_size:1,tick_size:1,exchange_token:"12345",trading_symbol:"GOLD FUT"}
 ]);
 assert.equal(result.length,2);
 assert.equal(result[0].providerInstrumentKey,"NSE_EQ|INE062A01020");
 assert.equal(result[0].exchange,"NSE");
 assert.equal(result[0].lotSize,1);
 assert.equal(result[0].tickSize,0.05);
 assert.equal(result[1].exchange,"MCX");
});

test("skips documented Upstox global index and indicator rows from the Complete BOD file",()=>{
 const result=parseUpstoxInstrumentMaster([
  {segment:"GLOBAL_INDEX",name:"GIFT NIFTY",exchange:"GLOBAL",instrument_type:"",instrument_key:"GLOBAL_INDEX|SGX NIFTY",trading_symbol:"GIFT NIFTY"},
  {segment:"GLOBAL_INDICATOR",name:"Oil (Brent)",exchange:"GLOBAL",instrument_type:"",instrument_key:"GLOBAL_INDICATOR|BZUSD",trading_symbol:"BZUSD"},
  {segment:"NSE_EQ",name:"RELIANCE INDUSTRIES LTD",exchange:"NSE",isin:"INE002A01018",instrument_type:"EQ",instrument_key:"NSE_EQ|INE002A01018",lot_size:1,tick_size:5,trading_symbol:"RELIANCE"}
 ]);
 assert.equal(result.length,1);
 assert.equal(result[0].providerInstrumentKey,"NSE_EQ|INE002A01018");
});

test("allows Upstox index records whose official schema omits lot and tick metadata",()=>{
 const [index]=parseUpstoxInstrumentMaster([
  {segment:"NSE_INDEX",name:"NIFTY 50",exchange:"NSE",instrument_type:"INDEX",instrument_key:"NSE_INDEX|Nifty 50",exchange_token:"99926000",trading_symbol:"Nifty 50"}
 ]);
 assert.equal(index.lotSize,null);
 assert.equal(index.tickSize,null);
});

test("rejects malformed Upstox records and duplicate-free row bounds",()=>{
 assert.throws(()=>parseUpstoxInstrumentMaster({data:[]}),/non-empty JSON array/);
 assert.throws(()=>parseUpstoxInstrumentMaster([{segment:"NSE_EQ"}]),/stable key/);
 assert.throws(()=>parseUpstoxInstrumentMaster([{segment:"NSE_EQ",name:"X",exchange:"NSE",instrument_type:"EQ",instrument_key:"NSE_EQ|1",trading_symbol:"X",lot_size:0,tick_size:0.05}]),/invalid lot_size/);
});

test("parses Angel One JSON scrip rows and converts paise-scaled prices",()=>{
 const [stock,option]=parseAngelOneInstrumentMaster([
  {token:"2885",symbol:"RELIANCE-EQ",name:"RELIANCE",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"",exch_seg:"nse_cm",tick_size:"5.000000"},
  {token:"99999",symbol:"NIFTY01DEC2620850CE",name:"NIFTY",expiry:"01DEC2026",strike:"2085000.000000",lotsize:"65",instrumenttype:"OPTIDX",exch_seg:"nfo",tick_size:"5.000000"}
 ]);
 assert.equal(stock.exchange,"NSE");
 assert.equal(stock.segment,"NSE_EQ");
 assert.equal(stock.providerSegment,"NSE_CM");
 assert.equal(stock.providerInstrumentKey,"2885");
 assert.equal(stock.tickSize,0.05);
 assert.equal(stock.strikePrice,null);
 assert.equal(option.exchange,"NSE");
 assert.equal(option.segment,"NSE_FO");
 assert.equal(option.providerSegment,"NFO");
 assert.equal(option.strikePrice,20850);
 assert.equal(option.tickSize,0.05);
 assert.equal(option.lotSize,65);
});


test("maps Angel One BSE cash and F&O segments without coercing currency or commodity rows",()=>{
 const parsed=parseAngelOneInstrumentMaster([
  {token:"500325",symbol:"RELIANCE",name:"RELIANCE INDUSTRIES",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"",exch_seg:"bse_cm",tick_size:"5.000000"},
  {token:"BFO123",symbol:"RELIANCE31DEC26FUT",name:"RELIANCE",expiry:"31DEC2026",strike:"-1.000000",lotsize:"250",instrumenttype:"FUTSTK",exch_seg:"bfo",tick_size:"5.000000"}
 ]);
 assert.equal(parsed[0].exchange,"BSE");
 assert.equal(parsed[0].segment,"BSE_EQ");
 assert.equal(parsed[1].exchange,"BSE");
 assert.equal(parsed[1].segment,"BSE_FO");
 assert.equal(parsed[1].instrumentType,"FUTSTK");
 const [currency]=parseAngelOneInstrumentMaster([
  {token:"CDS1",symbol:"USDINR",name:"USDINR",expiry:"31DEC2026",strike:"-1.000000",lotsize:"1",instrumenttype:"FUTCUR",exch_seg:"cds",tick_size:"5.000000"}
 ]);
 assert.equal(currency.exchange,"NSE");
 assert.equal(currency.segment,"NCD_FO");
});

test("rejects malformed Angel One rows and unknown exchange segments",()=>{
 assert.throws(()=>parseAngelOneInstrumentMaster({}),/non-empty JSON array/);
 assert.throws(()=>parseAngelOneInstrumentMaster([{token:"1",symbol:"X",exch_seg:"unknown",lotsize:"1",tick_size:"5",strike:"-1"}]),/stable key/);
 assert.throws(()=>parseAngelOneInstrumentMaster([{token:"1",symbol:"X",exch_seg:"nse_cm",lotsize:"0",tick_size:"5",strike:"-1"}]),/invalid lotsize/);
});

test("parses FYERS keyed JSON and retains token, status, expiry and option type",()=>{
 const [stock,option]=parseFyersInstrumentMaster({
  "NSE:SBIN-EQ":{fyToken:"1010000001",isin:"INE062A01020",exSymbol:"SBIN",symDetails:"STATE BANK OF INDIA",symTicker:"NSE:SBIN-EQ",exchange:10,segment:10,exSymName:"SBIN",exToken:3045,exSeries:"EQ",optType:"XX",underSym:"",underFyTok:"",exInstType:0,minLotSize:1,tickSize:0.05,expiryDate:"",strikePrice:-1,tradeStatus:1,exchangeName:"NSE"},
  "NSE:NIFTY26DEC25000CE":{fyToken:"1010000002",symTicker:"NSE:NIFTY26DEC25000CE",exchange:10,segment:11,exInstType:2,minLotSize:65,tickSize:0.05,expiryDate:1798243200,strikePrice:25000,optType:"CE",tradeStatus:1,exchangeName:"NSE",symDetails:"NIFTY 25000 CE"}
 });
 assert.equal(stock.providerInstrumentKey,"1010000001");
 assert.equal(stock.providerSymbol,"NSE:SBIN-EQ");
 assert.equal(stock.instrumentType,"0");
 assert.equal(stock.segment,"NSE_EQ");
 assert.equal(stock.providerSegment,"10");
 assert.equal(stock.tradeStatus,1);
 assert.equal(option.optionType,"CE");
 assert.equal(option.segment,"NSE_FO");
 assert.equal(option.providerSegment,"11");
 assert.equal(option.strikePrice,25000);
 assert.equal(option.expiryTimestamp,1798243200);
});

test("rejects FYERS symbol-key mismatch, missing token and malformed metadata",()=>{
 assert.throws(()=>parseFyersInstrumentMaster([]),/keyed JSON object/);
 assert.throws(()=>parseFyersInstrumentMaster({"NSE:SBIN-EQ":{symTicker:"NSE:OTHER-EQ"}}),/key does not match/);
 assert.throws(()=>parseFyersInstrumentMaster({"NSE:SBIN-EQ":{symTicker:"NSE:SBIN-EQ",exchangeName:"NSE",segment:10,exInstType:1,optType:"XX",minLotSize:1,tickSize:0.05}}),/stable key/);
 assert.throws(()=>parseFyersInstrumentMaster({"NSE:SBIN-EQ":{fyToken:"1",symTicker:"NSE:SBIN-EQ",exchangeName:"NSE",segment:10,exInstType:1,optType:"XX",minLotSize:0,tickSize:0.05}}),/invalid minLotSize/);
});

test("rejects FYERS tradeStatus values outside the documented 0/1 enum",()=>{
 assert.throws(()=>parseFyersInstrumentMaster({
  "NSE:SBIN-EQ":{fyToken:"1",symTicker:"NSE:SBIN-EQ",exchangeName:"NSE",segment:10,exInstType:1,optType:"XX",minLotSize:1,tickSize:0.05,tradeStatus:2}
 }),/tradeStatus must be 0, 1 or absent/);
});


test("accepts Angel One documented NSE and BSE cash segment aliases",()=>{
 const rows=parseAngelOneInstrumentMaster([
  {token:"3045",symbol:"SBIN-EQ",name:"SBIN",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"",exch_seg:"NSE",tick_size:"5.000000"},
  {token:"500112",symbol:"SBIN",name:"STATE BANK OF INDIA",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"",exch_seg:"BSE",tick_size:"5.000000"}
 ]);
 assert.equal(rows[0].exchange,"NSE");
 assert.equal(rows[0].segment,"NSE_EQ");
 assert.equal(rows[1].exchange,"BSE");
 assert.equal(rows[1].segment,"BSE_EQ");
});


test("parses Angel One AMXIDX NSE and BSE records as index segments",()=>{
 const rows=parseAngelOneInstrumentMaster([
  {token:"99926000",symbol:"NIFTY 50",name:"NIFTY",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"AMXIDX",exch_seg:"NSE",tick_size:"0.000000"},
  {token:"99919000",symbol:"SENSEX",name:"SENSEX",expiry:"",strike:"-1.000000",lotsize:"1",instrumenttype:"AMXIDX",exch_seg:"BSE",tick_size:"0.000000"}
 ]);
 assert.deepEqual(rows.map(x=>x.segment),["NSE_INDEX","BSE_INDEX"]);
 assert.deepEqual(rows.map(x=>x.instrumentType),["AMXIDX","AMXIDX"]);
 assert.ok(rows.every(x=>x.tickSize===null));
});
