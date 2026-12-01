"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {canonicalIndexCode}=require("../lib/canonical-index-code");

test("canonicalizes major NSE index aliases within NSE only",()=>{
 const cases=[
  ["NIFTY 50","NIFTY50"],
  ["NIFTY","NIFTY50"],
  ["NSE:NIFTY50-INDEX","NIFTY50"],
  ["NIFTY BANK","NIFTYBANK"],
  ["BANKNIFTY","NIFTYBANK"],
  ["NIFTY NEXT 50","NIFTYNEXT50"],
  ["NIFTY MIDCAP 50","NIFTYMIDCAP50"],
  ["NIFTY MIDCAP SELECT","NIFTYMIDCAPSELECT"],
  ["NIFTY IT","NIFTYIT"],
  ["INDIA VIX","INDIAVIX"]
 ];
 for(const [alias,expected] of cases)assert.equal(canonicalIndexCode("NSE",alias),expected,alias);
});

test("canonicalizes major BSE index aliases within BSE only",()=>{
 for(const [alias,expected] of [
  ["SENSEX","SENSEX"],["BSE:SENSEX-INDEX","SENSEX"],
  ["BANKEX","BANKEX"],["BSE:BANKEX-INDEX","BANKEX"],
  ["BSE MIDCAP","BSEMIDCAP"],["BSE SMALLCAP","BSESMALLCAP"],
  ["AUTO","BSEAUTO"],["CAPITAL GOODS","BSECAPITALGOODS"],
  ["CONSUMER DURABLES","BSECONSUMERDURABLES"],["OIL & GAS","BSEOILGAS"],
  ["TECK","BSETECK"],["150 MIDCAP","BSE150MIDCAP"],["250 SMALLCAP","BSE250SMALLCAP"]
 ])assert.equal(canonicalIndexCode("BSE",alias),expected,alias);
});

test("never crosses NSE and BSE namespaces for same or similar index names",()=>{
 assert.equal(canonicalIndexCode("NSE","SENSEX"),null);
 assert.equal(canonicalIndexCode("NSE","BANKEX"),null);
 assert.equal(canonicalIndexCode("BSE","NIFTY 50"),null);
 assert.equal(canonicalIndexCode("BSE","NIFTY BANK"),null);
});

test("unknown, ambiguous and unsupported exchange aliases fail closed",()=>{
 assert.equal(canonicalIndexCode("NSE","MYSTERY INDEX"),null);
 assert.equal(canonicalIndexCode("BSE","MYSTERY INDEX"),null);
 assert.equal(canonicalIndexCode("MCX","NIFTY 50"),null);
 assert.equal(canonicalIndexCode("NSE",null),null);
 assert.equal(canonicalIndexCode("NSE",42),null);
});
