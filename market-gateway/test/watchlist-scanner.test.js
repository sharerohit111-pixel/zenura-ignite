"use strict";
const test=require("node:test");const assert=require("node:assert/strict");
const {normalizeName,normalizeKeys,normalizeScannerFilters,scanRows}=require("../lib/watchlist-scanner");
test("watchlist names are trimmed and bounded",()=>{assert.equal(normalizeName("  My   Tech  "),"My Tech");assert.throws(()=>normalizeName(""),/name/);assert.throws(()=>normalizeName("x".repeat(41)),/name/);});
test("instrument keys deduplicate and enforce 100 item limit",()=>{assert.deepEqual(normalizeKeys(["A","A","B"]),["A","B"]);assert.throws(()=>normalizeKeys(Array.from({length:101},(_,i)=>"K"+i)),/100/);});
test("scanner filters validate exchange and numeric bounds",()=>{assert.equal(normalizeScannerFilters({exchange:"nse",minChangePct:1}).exchange,"NSE");assert.throws(()=>normalizeScannerFilters({exchange:"MCX"}),/NSE/);assert.throws(()=>normalizeScannerFilters({minVolume:-1}),/range/);});
test("scanner filters, gainers/losers ordering and volume are deterministic",()=>{const rows=[{symbol:"A",exchange:"NSE",changePercent:4,volume:200},{symbol:"B",exchange:"BSE",changePercent:-2,volume:500},{symbol:"C",exchange:"NSE",changePercent:1,volume:50}];assert.deepEqual(scanRows(rows,{exchange:"NSE",minVolume:100}).map(x=>x.symbol),["A"]);assert.deepEqual(scanRows(rows,{sort:"changePercent",direction:"asc"}).map(x=>x.symbol),["B","C","A"]);});
test("scanner never returns malformed quote rows",()=>{assert.deepEqual(scanRows([{symbol:"BAD",changePercent:null},{changePercent:5},{symbol:"OK",changePercent:2,volume:1}]).map(x=>x.symbol),["OK"]);});
