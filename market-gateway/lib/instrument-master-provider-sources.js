"use strict";

// Exact URLs copied from the providers' published instrument/symbol-master
// documentation. These are source allowlists, not publisher-authenticity proofs.
const UPSTOX_INSTRUMENT_MASTER_URLS=Object.freeze([
  "https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz"
]);

const ANGEL_ONE_INSTRUMENT_MASTER_URLS=Object.freeze([
  "https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json"
]);

const FYERS_INSTRUMENT_MASTER_URLS=Object.freeze([
  "https://public.fyers.in/sym_details/NSE_CD_sym_master.json",
  "https://public.fyers.in/sym_details/NSE_FO_sym_master.json",
  "https://public.fyers.in/sym_details/NSE_COM_sym_master.json",
  "https://public.fyers.in/sym_details/NSE_CM_sym_master.json",
  "https://public.fyers.in/sym_details/BSE_CM_sym_master.json",
  "https://public.fyers.in/sym_details/BSE_FO_sym_master.json",
  "https://public.fyers.in/sym_details/MCX_COM_sym_master.json"
]);

const PROVIDER_INSTRUMENT_MASTER_URLS=Object.freeze({
  upstox:UPSTOX_INSTRUMENT_MASTER_URLS,
  angel_one:ANGEL_ONE_INSTRUMENT_MASTER_URLS,
  fyers:FYERS_INSTRUMENT_MASTER_URLS
});

module.exports={
  UPSTOX_INSTRUMENT_MASTER_URLS,
  ANGEL_ONE_INSTRUMENT_MASTER_URLS,
  FYERS_INSTRUMENT_MASTER_URLS,
  PROVIDER_INSTRUMENT_MASTER_URLS
};
