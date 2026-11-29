# Provider Instrument Master Source Verification — 2026-11-29

**PR:** #373 (Draft)  
**Scope:** Officially documented source URLs and file metadata only. This is not publisher-signature verification and does not authorize production ingestion.

## 1. Angel One SmartAPI

### Evidence located
- Official SmartAPI developer documentation: https://smartapi.angelone.in/docs
- Official SmartAPI forum administrator response identifies the tradable-instrument dump:
  `https://margincalculator.angelbroking.com/OpenAPI_File/files/OpenAPIScripMaster.json`
- Forum page: https://smartapi.angelbroking.com/smartapi/forum/user/admin/best

### Qualification
The forum response is an official SmartAPI administrator post, but it is not a cryptographic publisher attestation. The current developer documentation page inspected during this review did not describe a signed manifest, detached signature, public key, key-rotation procedure, or signed digest for the master file. The URL should be treated as a documented candidate source requiring confirmation of current support, legal/data rights, redirect policy and operational stability before a runtime allowlist is implemented.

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

### Documented fields relevant to ingestion
The official page describes `fyToken`, `isin`, `exSymbol`, `symTicker`, exchange and segment mappings, `optType`, underlying identifiers, lot size, tick size, trading session, `lastUpdate`, expiry timestamp, strike price, quantity freeze, `tradeStatus` (1 active / 0 inactive), price bands and additional metadata.

### Qualification
The page establishes official download locations and schema details, but the reviewed page does not document a signed manifest, detached signature, public-key trust anchor, or cryptographic publisher-verification procedure. Do not treat HTTPS or a local SHA-256 as publisher authentication.

## 3. Security and implementation disposition

| Provider | Official URL evidence | Signature / trust anchor documented in reviewed source |
|---|---|---|
| Upstox | Verified in prior evidence record | Not documented |
| Angel One | Official SmartAPI administrator forum post | Not documented |
| FYERS | Official API v3 docs | Not documented |

The exact documented URLs are candidates for a provider-specific source configuration review. They are not yet a production allowlist. Before implementation, verify the current endpoint support, redirect behavior, DNS/egress constraints, data licensing and redistribution permissions. Use exact host/path entries; no wildcard domains.

The generic downloader still does not implement an approved-source allowlist, manual redirect validation, or connection-pinned DNS/IP controls. Keep the SSRF audit open. A real publisher verifier and trust anchor remain release blockers. No live artifact download, runtime code change, schema migration, credential use, provider activation, production deployment or real broker order was performed or authorized.
