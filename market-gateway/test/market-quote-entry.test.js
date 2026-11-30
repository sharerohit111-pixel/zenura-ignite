"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {findMarketQuoteEntry}=require("../lib/market-quote-entry");
const key="NSE_FO|47893";
const entry={instrument_token:key,last_price:111.5,last_trade_time:1800000000000};

test("finds a quote keyed directly by the canonical instrument key",()=>{
 assert.equal(findMarketQuoteEntry({data:{[key]:entry}},key),entry);
});
test("finds a quote by its canonical instrument token when provider map key differs",()=>{
 assert.equal(findMarketQuoteEntry({data:{opaque:entry}},key),entry);
});
test("does not return a quote for a different instrument token",()=>{
 assert.equal(findMarketQuoteEntry({data:{[key]:{...entry,instrument_token:"NSE_FO|OTHER"}}},key),null);
});
test("returns null for malformed payloads or instrument keys",()=>{
 assert.equal(findMarketQuoteEntry(null,key),null);
 assert.equal(findMarketQuoteEntry({data:[]},key),null);
 assert.equal(findMarketQuoteEntry({data:{[key]:entry}},""),null);
});
