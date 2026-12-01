# Provider Instrument Master Source Verification — 2026-11-29

**PR:** #373 (Draft)  
**Scope:** Officially documented source URLs and file metadata only. This is not publisher-signature verification and does not authorize production ingestion.

## 1. Angel One SmartAPI

### Evidence located
- Official SmartAPI developer documentation: https://smartapi.angelone.in/docs
- The current documentation lists the instrument master endpoint:
  `https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json`
- The endpoint is described as a consolidated import-ready JSON instrument master. Relevant fields include `token`, `symbol`, `name`, `expiry`, `strike`, `lotsize`, `instrumenttype`, `exch_seg` and `tick_size`.

### Qualification
The current documentation establishes the endpoint and schema, but the reviewed source does not document a signed manifest, detached signature, public key, key-rotation procedure, or signed digest for the master file. Treat the URL as documented source evidence, not cryptographic publisher attestation. Confirm current support, legal/data rights, redirect policy and operational stability before runtime use.

## 2. FYERS API v3

### Evidence located
- Official FYERS API v3 Symbol Master JSON documentation:
  https://fyers.in/api-docs/v3/api/market-information/symbol-master/symbol-master-json/
- The documentation lists these exact segment URLs:
  - NSE CD: `https://public.fyers.in/sym_details/NSE_CD_sym_master.json`
  - NSE FO: `https://public.fyers.in/sym_details/NSE_FO_sym_master.json`
  - NSE COM: `https://public.fyers.in/sym_details/NSE_COM_sym_master.json`
  - NSE CM: `https://public.fyers.in/sym_details/NSE_CM_sym_master.json`
  - BSE CM: `https://public.fyers.in/sym_details/BSE_CM_sym_master.json`
  - BSE FO: `https://public.fyers.in/sym_details/BSE_FO_sym_master.json`
  - MCX COM: `https://public.fyers.in/sym_details/MCX_COM_sym_master.json`

### Documented fields and numeric identity codes
The official documentation describes `fyToken`, `isin`, `exSymbol`, `symTicker`, exchange and segment mappings, `optType`, underlying identifiers, lot size, tick size, trading session, `lastUpdate`, expiry timestamp, strike price, `tradeStatus` (1 active / 0 inactive), price bands and additional metadata.

The official appendix separates the numeric **segment** code from the **exchange instrument type** code:
- Segment: `10` Capital Market, `11` Equity Derivatives, `12` Currency Derivatives, `20` Commodity Derivatives.
- CM instrument types: `0` Equity and `10` Index.
- FO instrument types: `11` FUTIDX, `13` FUTSTK, `14` OPTIDX, `15` OPTSTK.
- Exchange IDs: `10` NSE, `12` BSE (and `11` MCX).

The parser must not confuse `segment=10` (Capital Market) with `exInstType=10` (Index). The current parser maps CM index rows to exchange-scoped NSE/BSE index segments and keeps index futures/options distinct from stock futures/options using the documented FO instrument-type codes.

### Qualification
The official pages establish download locations and schema details, but do not document a signed manifest, detached signature, public-key trust anchor, or cryptographic publisher-verification procedure. Do not treat HTTPS or a local SHA-256 as publisher authentication.

## 3. Security and implementation disposition

| Provider | Official URL evidence | Signature / trust anchor documented in reviewed source |
|---|---|---|
| Upstox | Verified in the companion official-source evidence record | Not documented |
| Angel One | Official SmartAPI documentation | Not documented |
| FYERS | Official API v3 docs and numeric enum appendix | Not documented |

The exact documented URLs are candidates for a provider-specific source configuration review. They are not yet a production allowlist. Before implementation, verify the current endpoint support, redirect behavior, DNS/egress constraints, data licensing and redistribution permissions. Use exact host/path entries; no wildcard domains.

The generic downloader still does not implement an approved-source allowlist, manual redirect validation, or connection-pinned DNS/IP controls. Keep the SSRF audit open. A real publisher verifier and trust anchor remain release blockers. No live artifact download, runtime code change, schema migration, credential use, provider activation, production deployment or real broker order was performed or authorized.
