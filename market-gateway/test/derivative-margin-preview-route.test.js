"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");

test("derivative margin preview accepts only verified Futures and CE/PE contracts",()=>{
  const gateway=fs.readFileSync(path.join(__dirname,"../supabase-server.js"),"utf8");
  const contract=fs.readFileSync(path.join(__dirname,"../lib/derivative-contract.js"),"utf8");
  assert.match(gateway,/app\.post\("\/paper\/derivative\/margin-preview"/);
  assert.match(gateway,/\["FUT","CE","PE"\]\.includes\(x\.instrument_type\)/);
  assert.match(gateway,/\["NSE_FO","BSE_FO"\]\.includes\(x\.segment\)/);
  assert.match(gateway,/transaction_type:side/);
  assert.match(gateway,/previewOnly:true,executionEnabled:false,persisted:false,marginReserved:false/);
  assert.match(contract,/DERIVATIVE_TYPES=new Set\(\["FUT","CE","PE"\]\)/);
});
