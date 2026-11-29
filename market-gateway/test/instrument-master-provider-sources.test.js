"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {
 UPSTOX_INSTRUMENT_MASTER_URLS,ANGEL_ONE_INSTRUMENT_MASTER_URLS,
 FYERS_INSTRUMENT_MASTER_URLS,PROVIDER_INSTRUMENT_MASTER_URLS
}=require("../lib/instrument-master-provider-sources");

test("pins only the official Upstox complete BOD JSON gzip URL",()=>{
 assert.deepEqual(UPSTOX_INSTRUMENT_MASTER_URLS,[
  "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz"
 ]);
});

test("pins the official Angel One OpenAPI scrip master endpoint",()=>{
 assert.deepEqual(ANGEL_ONE_INSTRUMENT_MASTER_URLS,[
  "https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json"
 ]);
});

test("pins all seven FYERS JSON symbol-master segment URLs",()=>{
 assert.equal(FYERS_INSTRUMENT_MASTER_URLS.length,7);
 for(const url of FYERS_INSTRUMENT_MASTER_URLS) {
  assert.match(url,/^https:\/\/public\.fyers\.in\/sym_details\/[A-Z_]+_sym_master\.json$/);
 }
});

test("exposes immutable provider-specific allowlists",()=>{
 assert.deepEqual(Object.keys(PROVIDER_INSTRUMENT_MASTER_URLS).sort(),["angel_one","fyers","upstox"]);
 assert.equal(Object.isFrozen(PROVIDER_INSTRUMENT_MASTER_URLS),true);
 for(const urls of Object.values(PROVIDER_INSTRUMENT_MASTER_URLS)) assert.equal(Object.isFrozen(urls),true);
});
