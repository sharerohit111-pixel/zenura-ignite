# Instrument Master Official Source Evidence

**Status:** Documentation review only — no runtime allowlist or provider activation  
**Reviewed:** 2026-11-29  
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

## Angel One and FYERS — not verified in this review

No exact official instrument-master download URL, host/path contract, redirect policy or cryptographic publisher-verification mechanism is established by the inspected repository files or cited Upstox documentation.

Do not guess domains, infer hosts from marketing websites, or add wildcard host entries. Keep these providers blocked from trusted ingestion until their official developer documentation and permitted use terms are independently reviewed.

## Security disposition

- Keep the URL/SSRF audit findings open.
- Do not treat HTTPS, a successful download, ETag, Last-Modified or a locally computed SHA-256 as publisher authentication.
- Any future fetcher must use provider-specific exact host/path configuration, manual redirect validation and destination-IP protections described in `INSTRUMENT-MASTER-DOWNLOAD-URL-SECURITY-AUDIT.md`.
- This document makes no runtime change and authorizes no credentials, migration, production deployment, provider activation or real broker order.
