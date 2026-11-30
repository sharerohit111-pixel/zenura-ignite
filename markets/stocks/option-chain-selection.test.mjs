import test from "node:test";
import assert from "node:assert/strict";
import selection from "./option-chain-selection.js";

test("normalizes symbol aliases without punctuation or spaces",()=>{
  assert.equal(selection.normalize("Nifty 50"),"NIFTY50");
  assert.equal(selection.normalize("BANK-NIFTY"),"BANKNIFTY");
});

test("auto-selects the best exact NSE index match",()=>{
  const bank={segment:"NSE_INDEX",trading_symbol:"BANKNIFTY",instrument_key:"NSE_INDEX|Nifty Bank"};
  const sector={segment:"NSE_INDEX",trading_symbol:"NIFTY IT",instrument_key:"NSE_INDEX|Nifty IT"};
  assert.equal(selection.findBestUnderlying([sector,bank],"BANKNIFTY"),bank);
});

test("prefers the shortest NSE index prefix when the provider uses a display suffix",()=>{
  const nifty={segment:"NSE_INDEX",trading_symbol:"NIFTY 50",instrument_key:"NSE_INDEX|Nifty 50"};
  const it={segment:"NSE_INDEX",trading_symbol:"NIFTY IT",instrument_key:"NSE_INDEX|Nifty IT"};
  assert.equal(selection.findBestUnderlying([it,nifty],"NIFTY"),nifty);
});

test("never auto-selects a derivative contract or an unrelated instrument",()=>{
  const option={segment:"NSE_FO",trading_symbol:"NIFTY 26000 CE"};
  const unrelated={segment:"NSE_EQ",trading_symbol:"RELIANCE"};
  assert.equal(selection.findBestUnderlying([option,unrelated],"NIFTY"),null);
});

test("manual option-chain refresh rediscovers contracts and expiries before refreshing quotes",async()=>{
  const {readFile}=await import("node:fs/promises");
  const source=await readFile(new URL("./option-chain-terminal.js",import.meta.url),"utf8");
  assert.match(source,/refresh\.addEventListener\("click",\(\)=>\{if\(selectedUnderlying\)loadContracts\(\);\}\)/);
  assert.match(source,/if\(!data\.expiries\?\.length\)\{\s*\/\/ Keep retry available[\s\S]*?refresh\.disabled=false;/);
  assert.match(source,/catch\(error\)\{if\(request===contractSeq&&selectedUnderlying\?\.instrument_key===key\)\{refresh\.disabled=false;/);
  assert.match(source,/expiry\.value=data\.expiries\.includes\(preferredExpiry\)\?preferredExpiry:data\.expiries\[0\];/);
  assert.match(source,/await loadChain\(\);/);
});

test("Short Options pending retries are account-scoped and migrate only the matching legacy account key",async()=>{
  const {readFile}=await import("node:fs/promises");
  const source=await readFile(new URL("./option-chain-terminal.js",import.meta.url),"utf8");
  assert.match(source,/const shortPendingKey=pendingStorageKey\+":short:"\+uid;/);
  assert.match(source,/legacyPending\?\.fingerprint\?\.startsWith\(uid\+"\\\|"\)/);
  assert.match(source,/sessionStorage\.setItem\(shortPendingKey,JSON\.stringify\(pending\)\)/);
  assert.match(source,/sessionStorage\.removeItem\(legacyShortPendingKey\)/);
});
