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

test("covers official NSE broad-market, sectoral, thematic and strategy index names",()=>{
 const cases=[
  ["NIFTY Next 100","NIFTYNEXT100"],
  ["NIFTY Smallcap 500","NIFTYSMALLCAP500"],
  ["NIFTY 1000","NIFTY1000"],
  ["NIFTY500 Multicap 50:25:25","NIFTY500MULTICAP502525"],
  ["NIFTY500 LargeMidSmall Equal-Cap Weighted","NIFTY500LARGEMIDSMALLEQUALCAPWEIGHTED"],
  ["NIFTY MidSmallcap400 50:50","NIFTYMIDSMALLCAP4005050"],
  ["NIFTY India FPI 150","NIFTYINDIAFPI150"],
  ["NIFTY Capital Goods","NIFTYCAPITALGOODS"],
  ["NIFTY Consumer Durables","NIFTYCONSUMERDURABLES"],
  ["NIFTY Financial Services 25/50","NIFTYFINANCIALSERVICES2550"],
  ["NIFTY Financial Services Ex-Bank","NIFTYFINANCIALSERVICESEXBANK"],
  ["NIFTY Midcap Liquid 15","NIFTYMIDCAPLIQUID15"],
  ["NIFTY India Digital","NIFTYINDIADIGITAL"],
  ["NIFTY India Infrastructure & Logistics","NIFTYINDIAINFRASTRUCTURELOGISTICS"],
  ["NIFTY Transportation & Logistics","NIFTYTRANSPORTATIONLOGISTICS"],
  ["NIFTY REITs & InvITs 90:10","NIFTYREITSINVITS9010"],
  ["NIFTY Small Finance Banks & Microfinance Institutions","NIFTYSMALLFINANCEBANKSMICROFINANCEINSTITUTIONS"],
  ["NIFTY AI Catalysts","NIFTYAICATALYSTS"],
  ["NIFTY100 Enhanced ESG","NIFTY100ENHANCEDESG"]
 ];
 for(const [alias,expected] of cases)assert.equal(canonicalIndexCode("NSE",alias),expected,alias);
});

test("covers official BSE headline and sector index aliases",()=>{
 const cases=[
  ["BSE India 150","BSEINDIA150"],
  ["BSE SENSEX 50","SENSEX50"],
  ["BSE SENSEX Next 50","SENSEXNEXT50"],
  ["BSE SENSEX Next 30","SENSEXNEXT30"],
  ["BSE SENSEX 60","SENSEX60"],
  ["BSE 100 LargeCap TMC","BSE100LARGECAP"],
  ["BSE SENSEX Next 50 TMC","SENSEXNEXT50TMC"],
  ["BSE 200 Equal Weight","BSE200EQUALWEIGHT"],
  ["BSE Focused IT","BSEFOCUSEDIT"]
 ];
 for(const [alias,expected] of cases)assert.equal(canonicalIndexCode("BSE",alias),expected,alias);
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


test("normalizes S&P BSE branded index names without crossing exchange namespaces",()=>{
 for(const [alias,expected] of [
  ["S&P BSE SENSEX","SENSEX"],
  ["S&P BSE BANKEX","BANKEX"],
  ["S&P BSE MIDCAP","BSEMIDCAP"],
  ["S&P BSE SMALLCAP","BSESMALLCAP"],
  ["S&P BSE 100 LARGE CAP","BSE100LARGECAP"],
  ["S&P BSE 200 EQUAL WEIGHT","BSE200EQUALWEIGHT"]
 ])assert.equal(canonicalIndexCode("BSE",alias),expected,alias);
 assert.equal(canonicalIndexCode("NSE","S&P BSE SENSEX"),null);
});
