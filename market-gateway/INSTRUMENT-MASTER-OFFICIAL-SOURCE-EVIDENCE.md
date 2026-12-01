# Instrument Master Official Source Evidence

**Status:** Documentation evidence updated; exact-source runtime candidate is implemented behind attestation and fail-closed controls. This is not publisher-signature verification or production activation.  
**Reviewed:** 2026-12-01  
**PR:** #373 (Draft)

## Upstox — official documentation verified

Official documentation:
- Instruments page: https://upstox.com/developer/api-documentation/instruments/
- It explicitly links the BOD JSON instrument files under the `assets.upstox.com` host.
- The Complete BOD link resolves to:
  `https://assets.upstox.com/market-quote/instruments/exchange/complete.json.gz`
- NSE:
  `https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz`
- BSE:
  `https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz`
- MCX:
  `https://assets.upstox.com/market-quote/instruments/exchange/MCX.json.gz`

The official page recommends JSON over CSV, describes the BOD file contents and fields, and says files refresh daily at around 6 AM with occasional intraday refreshes. The page does not document a detached digital signature, signed manifest, public-key trust anchor, or cryptographic publisher verification procedure for these files.

### What this evidence authorizes

It is sufficient to record the exact documented Upstox download host and path family as a **candidate source configuration for review**. It is not by itself approval to implement a production allowlist or to claim publisher authenticity. Before runtime configuration, separately confirm:
- whether the path family is stable/contractual or can change;
- whether redirects are documented and, if so, the exact permitted redirect scope;
- whether the source is authorized for S-TRADE's intended storage, transformation, redistribution and display;
- whether a signed manifest or other independently verifiable authenticity mechanism exists.

No network retrieval of the gzip artifacts was performed in this audit. The documentation links were inspected; the browser could not parse the gzip content type. No content hash, publisher signature, current artifact content or redirect behavior is asserted here.

## Angel One SmartAPI — official source and schema evidence located

Official SmartAPI documentation:
- Instruments / master dump: https://smartapi.angelone.in/docs/WebSocket2
- Portfolio documentation: https://smartapi.angelone.in/docs/portfolio
- The documented current download endpoint is:
  `https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json`
- The documentation describes a JSON array with fields including `token`, `symbol`, `name`, `expiry`, `strike`, `lotsize`, `instrumenttype`, `exch_seg` and `tick_size`.
- Published examples include `exch_seg: "nse_cm"`; the official SmartAPI forum administrator also published a cash example with `exch_seg: "NSE"`. Historical forum discussion records that segment labels have changed between `NSE` and `nse_cm`. Parser compatibility tests cover both spellings, plus BSE cash aliases.
- Prices such as tick size and strike are represented in hundredths in the documented sample (for example `5.000000` = ₹0.05).

The repository now has an exact Angel One source URL entry, provider-specific payload parsing, captured-artifact attestation and optional gateway ingestion using separately attested Upstox/FYERS equity references. This implementation does not imply a signed publisher manifest, cryptographic signature, or legal redistribution permission. HTTPS and a locally computed digest are not publisher authentication.

The live JSON endpoint could not be retrieved by the web review in this pass. The compatibility tests are based on the official documented sample and the documented segment variants; they are not a substitute for a captured current production artifact review.

## NSE/BSE index canonicalization — implemented, artifact parity still pending

The current PR implementation now defines exchange-scoped canonical index identities:
- NSE: `IDX:NSE:<stable-index-code>`
- BSE: `IDX:BSE:<stable-index-code>`

The provider parsers/normalizers now handle:
- Upstox `NSE_INDEX` / `BSE_INDEX` rows with `instrument_type=INDEX`, keyed by the provider's stable `instrument_key`.
- FYERS index rows identified by the NSE/BSE cash segment plus `exInstType=10`, retaining `fyToken`.
- Angel One `AMXIDX` rows, separated from cash-equity rows and canonicalized only when the exchange-scoped alias is recognized.

Index futures/options are admitted only when their provider-native underlying key/token/symbol resolves to a separately attested canonical index identity on the same exchange. Equity derivatives must resolve to an equity identity. Unknown aliases, missing references, conflicting provider keys and cross-exchange underlyings fail closed. No ISIN is synthesized for an index and no index is mapped to a similarly named equity.

Regression coverage includes NIFTY 50, NIFTY BANK, NIFTY NEXT 50, NIFTY MIDCAP 50, SENSEX and BANKEX; Upstox index futures/options; FYERS index option token resolution; Angel One AMXIDX parsing and index/equity derivative separation; and unknown-alias rejection.

**Important qualification:** These are parser/normalizer fixtures, not captured current-day provider artifacts. No current Upstox gzip, Angel One JSON or complete FYERS segment files have been retrieved and independently compared in this pass. Therefore this implementation does not yet prove exhaustive coverage of every currently published NSE/BSE index or live provider-token parity. Provider artifact retrieval, independent index-master crosswalk and current contract-by-contract validation remain open. Do not enable production ingestion or live feeds on the strength of these fixture tests alone.

## FYERS

Official API v3 symbol-master documentation and the exact segment URLs are recorded in `INSTRUMENT-MASTER-PROVIDER-SOURCE-VERIFICATION-2026-11-29.md`. FYERS ingestion remains independently attested and its source terms/rights must be reviewed before any production distribution.

## Security disposition

- Keep the URL/SSRF audit findings open.
- Do not treat HTTPS, a successful download, ETag, Last-Modified or a locally computed SHA-256 as publisher authentication.
- Any future fetcher must use provider-specific exact host/path configuration, manual redirect validation and destination-IP protections described in `INSTRUMENT-MASTER-DOWNLOAD-URL-SECURITY-AUDIT.md`.
- This document records source/schema evidence only. It does not authorize credentials, data redistribution, production deployment, live provider-feed activation, scheduled workers, production migrations or real broker orders.


## 2026-12-01 implementation correction — source checks are not publisher authentication

The runtime helper `official-origin-and-payload-verifier.js` now reports only:
- `sourceValidated: true` after exact-source URL, HTTP status, local SHA-256 consistency, payload parsing and schema/record-count checks;
- `publisherAuthenticated: false` and `verified: false` because no independently trusted publisher signature or signed digest was verified.

It no longer returns an `authorityId` or publisher `publicationReference`. The helper's result is intentionally rejected by `createInstrumentMasterArtifactAttestor`, whose trusted-verifier contract requires an independently authenticated publisher result. This prevents an unsigned public HTTPS file from being promoted to a publisher-authenticated instrument master merely because its URL and JSON shape are expected.

Consequently, the default runtime registry must remain unavailable until a real publisher verifier is supplied. This is deliberate fail-closed behavior, not a missing bypass. The origin/payload test suite now includes a regression proving that the source inspector cannot satisfy the publisher attestor. No production data path is activated by this change.
