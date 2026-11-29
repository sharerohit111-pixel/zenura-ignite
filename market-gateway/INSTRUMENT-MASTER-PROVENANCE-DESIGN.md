# Chat 117 — Instrument Master Provenance Trust-Chain Design

**Status:** DESIGN ONLY — NOT IMPLEMENTED  
**Review date:** 2026-11-29  
**Parent:** S-TRADE Chat 117, PR #366  
**Design branch:** `feature/s-trade-chat117-instrument-provenance-design-2026-11-29`

## 1. Executive disposition

Instrument-master authenticity remains **BLOCKED**.

The existing `createInstrumentMasterArtifactAttestor` is a fail-closed interface, not a trust implementation. The current provider adapter path can normalize a provider response and construct `sourceReference` / `generatedAtMs` metadata without an attestation. Existing mapping SHA/date fields are not proof of publisher authenticity.

This document defines the minimum evidence chain and a future integration sequence. It does not add runtime behavior, schema, migrations, credentials, fetchers, provider connections, live feeds, or approvals.

## 2. Repository audit findings

Reviewed at parent commit `c8b41eeddc58f23c0690546aef568669c436af89`:

- `market-gateway/lib/instrument-master-artifact-attestation.js`: computes SHA-256 from supplied bytes and requires an injected verifier to return `verified: true`, `authorityId`, and `publicationReference`. No concrete verifier or trust anchor is configured.
- `market-gateway/lib/instrument-master-download.js`: bounded streaming and gzip/JSON parsing exist. It returns parsed JSON; the downloader does not preserve an attested source envelope or bind the exact response URL/headers to an evidence record.
- `market-gateway/lib/instrument-identity.js`: validates and canonicalizes mappings. `buildInstrumentMaster` accepts caller-supplied `sourceReference` and `sourceSha256`; a valid digest format is not authenticity.
- `market-gateway/lib/provider-market-data-adapters.js`: `makeBase().getInstrumentMaster()` calls injected provider client methods and normalizers, then constructs `generatedAtMs: now()` and a provider-name `sourceReference`. It does not require an attestation ID or persist the original artifact.
- `market-gateway/lib/market-data-provider-router.js`: validates freshness, source reference, count and identity shape, but `validateInstrumentMasterResult` does not require an attestation or immutable evidence lookup.
- No instrument-master artifact/provenance/attestation migration or dedicated immutable artifact store was found in the audited branch tree.

### Consequence

A locally computed SHA-256 establishes byte identity relative to the bytes received. It does not establish who published those bytes, whether the source URL is genuine, or whether the artifact is authorized for S-TRADE use.

## 3. Evidence levels — never collapse these states

Use explicit, non-interchangeable statuses:

1. **RECEIVED** — exact response bytes captured; source URL, retrieval time and transport metadata recorded. No publisher authenticity claim.
2. **HASHED** — SHA-256 computed locally over the exact captured bytes. Proves later byte comparison only.
3. **CHAIN_OF_CUSTODY_VERIFIED** — controlled internal ingestion identity, signed ingestion event, access logs and immutable retention verified. Proves internal handling after capture, not publisher origin.
4. **PUBLISHER_AUTHENTICATED** — a signature or independently trusted publisher-controlled digest/manifest validates the exact bytes under a pinned, reviewed trust anchor, including key validity/revocation and publication scope.
5. **APPROVED_FOR_MAPPING** — a separately authorized reviewer confirms the authenticated artifact is permitted for the exact provider/exchange/segment/use and its mapping validation passes.
6. **REJECTED / REVOKED / EXPIRED** — cannot be selected by resolvers; preserve evidence and reason.

Only levels 4 and 5 can support an authenticated, approved mapping. Internal signatures, a public HTTPS URL, TLS, dated filenames, provider `lastUpdate`, a locally generated checksum, or a test fixture must never be promoted to publisher-authenticated status.

## 4. Trust-anchor requirements

A concrete verifier may be built only after independent evidence establishes all of the following:

- The legal publisher and exact authoritative publication channel for the provider/exchange/segment.
- A publisher-controlled signature, signed manifest, or independently published trusted digest for the exact artifact bytes. If none exists, publisher authenticity remains unavailable.
- Trust-anchor provenance, fingerprint, custody, approval owner, validity interval, rotation and revocation process.
- Signature algorithm and canonical signed payload rules documented by the publisher. Do not infer or invent these.
- Binding between the manifest and artifact: publisher, artifact name, segment, publication/version date, digest, and applicable scope.
- Safe URL policy: HTTPS, exact host allowlist, no credentials in URLs, redirect revalidation, bounded response sizes/timeouts, DNS/IP and private-network protections against SSRF.
- Independent review of verifier implementation and negative tests for altered bytes, wrong key, revoked/expired key, wrong publisher, wrong segment, replay, stale artifact, missing manifest, redirect to untrusted host and ambiguous version.

If the publisher only offers an unsigned file over HTTPS, the result can be RECEIVED/HASHED and possibly CHAIN_OF_CUSTODY_VERIFIED. It must not be called PUBLISHER_AUTHENTICATED.

### Internal dual-control fallback

A dual-control internal ingestion workflow may approve a specific artifact for controlled internal mapping only if product/legal owners explicitly accept that it is **internally reviewed, not publisher-authenticated**. It must not silently satisfy the publisher-authentication gate or imply exchange/provider endorsement. Public S-TRADE use remains blocked absent applicable data rights and regulatory approval.

## 5. Proposed evidence storage (design; no migration created)

Use two logically separate stores:

### A. Immutable artifact object

Private object storage, not a public bucket or CDN:

- Original raw bytes exactly as received (before decompression or parsing).
- Content-addressed object key derived from the locally computed SHA-256; do not use user/provider strings as a path.
- Object versioning and retention/object-lock controls where supported.
- Encryption at rest, least-privilege service identity, no client read/list access.
- No overwrite: same digest is idempotent; different bytes create a new object.
- Verify the stored object hash after upload and on retrieval.
- Retention and deletion rules approved by legal/compliance; do not assume indefinite retention is lawful.

### B. Append-only relational evidence metadata

A future migration may define a private service-role-only evidence registry with fields equivalent to:

- `attestation_id` — generated immutable identifier.
- `provider_id`, `publisher_id`, `exchange`, `segment`, `artifact_kind`.
- `source_url`, `final_url`, retrieval timestamp, HTTP status, content type/length, ETag and Last-Modified as untrusted transport metadata.
- `source_version`, `source_date`, `ingestion_id`.
- `sha256`, byte length, object key/version, storage verification timestamp.
- `verification_status`, `verification_method`, `authority_id`, trust-anchor fingerprint/version, signature/manifest reference and verification timestamp where applicable.
- `mapping_validation_status`, normalized record count, rejected count, canonical mapping version.
- `approved_by`, `approved_at`, scope and approval reference, where approval is applicable.
- `supersedes_attestation_id`, revocation/expiry reason, and lifecycle timestamps.

The registry must be append-only to application roles. Corrections/revocations are new events or status transitions under a tightly controlled service path; do not erase the evidence trail. Store no credentials, OAuth tokens, personal data, or confidential contract contents in this registry.

### Integrity and access controls

- RLS enabled; deny `anon` and `authenticated` access and direct client writes.
- Service-role grants only for the narrow ingestion/verifier/resolver functions that need them.
- No general-purpose SECURITY DEFINER writer. Any required function must pin `search_path`, qualify object names, validate caller/service identity and have explicit grants.
- Unique/idempotency constraints should prevent duplicate attestation identities and accidental object replacement.
- Audit metadata changes and privileged reads; monitor failed verification, revocation, stale selection and object-hash mismatch.
- Evidence object and relational record must be committed with a recoverable two-phase workflow: staged object, hash verification, metadata insert, finalization; orphan cleanup must be safe and auditable.
- Backups and restore tests must preserve object versions and metadata references.

## 6. Required ingestion sequence

1. Resolve an approved publisher/channel configuration from a reviewed, versioned allowlist. Never accept arbitrary caller URLs.
2. Fetch bounded original bytes with strict redirect, timeout, content-length and SSRF controls. Preserve final URL and relevant response metadata.
3. Compute SHA-256 locally over the exact original bytes. Do not trust a caller-provided digest.
4. Capture publisher manifest/signature/digest evidence, if the official channel provides one.
5. Verify exact bytes using the approved publisher trust anchor. Missing/untrusted evidence fails closed.
6. Store original bytes in private immutable object storage and read back/hash-verify them.
7. Append the evidence record. Mark status precisely; never promote RECEIVED/HASHED to PUBLISHER_AUTHENTICATED.
8. Parse/decompress only within resource bounds; normalize records and validate provider/exchange/segment, duplicates, dates, lot/tick/expiry/strike/ISIN and mapping consistency.
9. A separate approval step binds the exact attestation ID + digest + scope to the validated mapping set. Revalidation is required if any byte or mapping changes.
10. Resolver can select only a current, non-revoked, non-expired APPROVED_FOR_MAPPING record whose attestation is PUBLISHER_AUTHENTICATED (or an explicitly separate internally-reviewed mode that is not used for public/live approval).
11. Every quote/depth/candle/stream resolution must bind to the exact approved mapping version/attestation, not merely a matching symbol or SHA string.
12. On stale, missing, revoked, untrusted, mismatched or unavailable evidence, reject and do not fall back to an unauthenticated cached mapping.

## 7. Resolver and router contract changes required later

The current resolver/adapter contract needs a future explicit evidence reference:

- `attestationId`, `artifactSha256`, `mappingVersion`, `providerId`, `exchange`, `segment`, `sourceDate`, and approval status.
- A resolver must load the authoritative evidence record and confirm its status/scope at selection time (or use a bounded, revocation-aware verified cache).
- `getInstrumentMaster` must not synthesize provenance from `providerId + "-instrument-master"` or `now()`. Retrieval time and publisher publication time are distinct.
- Router validation must require evidence linkage and reject unknown, stale, revoked, scope-mismatched or non-authenticated records.
- The quote/stream adapter must prove its native provider key came from the same approved mapping version as the canonical instrument request.
- Cache keys include provider, exchange, segment, mapping version and attestation ID. Revocation invalidates all dependent cache entries and stream sessions.
- Legacy mappings lacking verified evidence remain quarantined/disabled for any path requiring authenticated instrument masters.

## 8. Test plan before any runtime integration

### Verifier
- Correct signed fixture; altered artifact; altered manifest; wrong authority; wrong segment; unknown/expired/revoked key; key rotation; malformed signature; duplicate/replayed publication; missing signature.
- HTTPS allowlist, redirect escape, DNS rebinding/private IP, oversized/chunked response, timeout and decompression bomb.
- Publisher date vs retrieval date, stale/future publication and clock skew.

### Persistence
- Object hash after upload/readback; immutable overwrite rejection; duplicate digest idempotency; conflicting metadata; object upload succeeds/DB insert fails; DB insert succeeds/finalization fails; orphan recovery.
- RLS User A/User B denial; anon/authenticated denial; service-role narrow grants; audit event append-only; backup/restore and revocation propagation.

### Resolver / router
- No attestation; RECEIVED only; HASHED only; chain-of-custody only; wrong provider/exchange/segment; changed mapping digest; stale/revoked/expired record; object unavailable; DB unavailable; cache revocation.
- Verify no fallback to legacy unauthenticated mapping and no provider network call after evidence gate rejection.

### Release gate
- All tests pass on exact PR head; disposable PostgreSQL only; no hosted DB writes/migrations.
- Separate legal/data-rights approval remains mandatory. Technical authenticity does not confer redistribution or paper-trading rights.

## 9. Explicit blockers and decisions

| Item | State | Required evidence / decision |
|---|---|---|
| Provider/exchange publisher signature or trusted digest channel | BLOCKED | Official documented channel and independently verified trust anchor |
| Concrete verifier | NOT IMPLEMENTED | Reviewed publisher-specific protocol; no invented scheme |
| Immutable object storage | NOT IMPLEMENTED | Approved provider, retention, encryption, object-lock and cost/security review |
| Evidence registry migration | NOT IMPLEMENTED | Schema review, RLS/grants/append-only controls and disposable DB tests |
| Ingestion fetcher and URL policy | NOT IMPLEMENTED | Allowlisted endpoints, SSRF controls and official publication method |
| Resolver/router attestation enforcement | NOT IMPLEMENTED | Contract changes and fail-closed integration tests |
| Public paper-trading market-data rights | BLOCKED | Executed provider/exchange permissions and Indian legal/regulatory clearance |
| Runtime approvals | FALSE / UNSET | Must remain so |

## 10. Safety boundaries

- This branch is documentation-only.
- Do not alter the Crypto folder.
- Do not create or apply hosted Supabase migrations.
- Do not enable provider credentials, OAuth, network feeds, production routers, quota policies or live market data.
- Do not use paid data, Dhan or Zerodha.
- Demo remains synthetic-only.
- Do not enable `MARKET_DATA_RIGHTS_APPROVED` or `MARKET_DATA_REGULATORY_APPROVED`.
- No real broker orders, merge, deployment or production activation.

**Final disposition: DESIGN COMPLETE; IMPLEMENTATION BLOCKED pending authoritative trust evidence, storage/security decisions, and separate legal/data-rights approval.**
