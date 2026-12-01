"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const {normalizeUnderlyingKey,normalizeExpiryDate,normalizeOptionContracts}=require("../lib/upstox-option-contracts");

function contract(overrides={}){
  return {
    segment:"NSE_FO",exchange:"NSE",instrument_type:"CE",
    instrument_key:"NSE_FO|12345",trading_symbol:"BANKNIFTY 65000 CE 29 DEC 26",
    underlying_key:"NSE_INDEX|Nifty Bank",underlying_symbol:"BANKNIFTY",
    expiry:"2026-12-29",lot_size:30,tick_size:0.05,strike_price:65000,
    ...overrides
  };
}

test("normalizes BANKNIFTY display aliases without matching another underlying",()=>{
  assert.equal(normalizeUnderlyingKey("NSE_INDEX|Nifty Bank"),"NSE_INDEX|BANKNIFTY");
  assert.equal(normalizeUnderlyingKey("NSE_INDEX|BANKNIFTY"),"NSE_INDEX|BANKNIFTY");
  assert.notEqual(normalizeUnderlyingKey("NSE_INDEX|Nifty 50"),"NSE_INDEX|BANKNIFTY");
});

test("normalizes provider expiry timestamps to exchange-local calendar date",()=>{
  assert.equal(normalizeExpiryDate("2026-12-29"),"2026-12-29");
  assert.equal(normalizeExpiryDate(Date.UTC(2026,11,29)),"2026-12-29");\n  assert.equal(normalizeExpiryDate(Date.parse("2026-12-28T18:30:00Z")),"2026-12-29");
  assert.equal(normalizeExpiryDate("not-a-date"),"");
});

test("accepts valid BANKNIFTY CE/PE contracts and preserves both sides",()=>{
  const rows=normalizeOptionContracts({data:[
    contract(),contract({instrument_type:"PE",instrument_key:"NSE_FO|12346",trading_symbol:"BANKNIFTY 65000 PE 29 DEC 26"}),
    contract({underlying_key:"NSE_INDEX|Nifty 50",instrument_key:"NSE_FO|99999"})
  ]},"NSE_INDEX|Nifty Bank");
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(row=>row.instrument_type),["CE","PE"]);
});

test("rejects wrong exchange, segment, malformed lot size and mismatched underlying",()=>{
  const rows=normalizeOptionContracts({data:[
    contract({exchange:"BSE"}),
    contract({segment:"BSE_FO"}),
    contract({lot_size:0}),
    contract({underlying_key:"NSE_INDEX|Nifty 50"})
  ]},"NSE_INDEX|Nifty Bank");
  assert.equal(rows.length,0);
});
