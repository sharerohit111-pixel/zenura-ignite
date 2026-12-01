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

The repository now contains a **code-level exact-source allowlist** for the documented provider URLs in `instrument-master-provider-sources.js`. This is an outbound-fetch safety control only; it is not a production data-rights allowlist, provider entitlement, or publisher-authenticity proof. The configured entries are exact HTTPS URLs (not wildcard domains).

### Current transport controls (code review; not live-network certification)

- `instrument-master-url-policy.js` requires an exact URL match, HTTPS, no URL credentials, no fragment, and the default HTTPS port.
- `instrument-master-pinned-https.js` resolves the hostname, rejects non-public/special-use DNS answers, pins the HTTPS socket lookup to the validated address, preserves TLS hostname verification, and requires redirects to remain disabled.
- `fetchApprovedInstrumentMaster()` requires the pinned transport implementation and an injected `validateTarget` outbound-network policy callback before making the request. Redirects are not followed.
- The existing bounded downloader handles response-size/decompression limits separately.

The earlier statement that the downloader had no exact-source allowlist or DNS-pinned transport is superseded by these implementation changes. The SSRF review nevertheless remains open until the active runtime wiring, injected egress policy, deployment network controls, and negative cases are independently reviewed and verified. Do not infer production safety solely from unit tests.

A real publisher verifier and independently sourced trust anchor remain release blockers. The reviewed provider documentation still does not establish signed manifests, detached signatures, public-key trust anchors, or cryptographic publisher verification for these files. HTTPS, a locally computed SHA-256, exact URL allowlisting, and DNS pinning do not authenticate the publisher.

No live artifact download or provider activation was performed or authorized by this source review. No schema migration, credential use, production deployment, or real broker order was performed.

## 4. Cross-provider index token handling — implementation evidence

The official FYERS Symbol Master JSON documentation confirms that:
- the JSON object key is the exact symTicker;
- fyToken is the unique security token;
- exchangeName, segment and exInstType are separate fields;
- exInstType=10 identifies an index within the capital-market segment (not segment 10 itself);
- tradeStatus=1 is active and 0 is inactive.

Official reference: https://fyers.in/api-docs/v3/api/market-information/symbol-master/symbol-master-json/

FYERS' official symbol-format guidance also gives NSE:NIFTY50-INDEX as an index symbol example:
https://fyers.in/api-docs/ai/skills/symbols/

The repository's cross-provider regression now feeds the same 10 exchange-scoped index names through Upstox, FYERS and Angel One parser/normalizer fixtures and asserts identical canonical IDs. Provider-native identifiers remain separate: Upstox instrument_key, FYERS fyToken plus exact symTicker, and Angel One token.

**Evidence boundary:** this is a cross-provider normalization and identifier-shape test, not a live token-to-token equivalence claim. Provider token values are provider-specific and are not expected to be numerically equal. A production parity audit still requires contemporaneous downloaded artifacts from each broker, artifact hashes, timestamps, and a canonical index crosswalk. No tokens have been fabricated or copied between providers.
