# Instrument Master Replay Protection and Trust-Anchor Rotation — Acceptance Specification

**Status:** DESIGN / ACCEPTANCE CRITERIA ONLY — NOT IMPLEMENTED  
**Parent workstream:** S-TRADE PR #373, Instrument Master ingestion and attestation  
**Branch:** `feature/s-trade-instrument-master-ingestion-attestation-2026-11-29`  
**Scope:** Replay/idempotency semantics, persistent evidence identity, trust-anchor lifecycle, and security tests.

This document supplements `INSTRUMENT-MASTER-PROVENANCE-DESIGN.md`. It does not authorize a migration, storage-provider selection, key provisioning, provider activation, or publisher-authenticity claim. All runtime behavior remains blocked until the independent publisher evidence and storage/security decisions in the parent design are satisfied.

## 1. Threat model and invariants

Protect against:
- Re-submission of the same publication under a new ingestion attempt.
- Reuse of an ingestion identifier with different bytes or metadata.
- Reuse of a publication reference for different bytes.
- Concurrent duplicate submissions across gateway replicas.
- A verifier returning a stale, revoked, out-of-scope, or unknown trust-anchor identity.
- Key rotation that silently invalidates legitimate historical evidence or keeps a compromised key trusted.
- Replay of an otherwise valid signed manifest outside its publisher, artifact, exchange, segment, or validity scope.

Required invariants:
1. SHA-256 is calculated over the exact captured original bytes; caller-provided digests are never authoritative.
2. Persistent uniqueness is enforced by the database transaction, not process memory, a local cache, or a pre-insert read.
3. The exact same already-accepted event is idempotent; conflicting reuse is rejected and audited.
4. A verifier must return the identity and version/fingerprint of the trust anchor actually used. The host must resolve that identity against an independently controlled trust registry.
5. Trust-anchor records are versioned and append-only. Rotation never overwrites historical key material or historical verification evidence.
6. Revocation blocks new verification immediately according to the approved revocation policy. Historical records remain immutable and are re-evaluated for current resolver eligibility.
7. No test fixture, self-asserted verifier result, HTTPS transport, or local digest is publisher-authentication evidence.

## 2. Replay identity and conflict rules

The eventual evidence registry must enforce uniqueness transactionally. The minimum logical identities are:

- **Ingestion identity:** `(provider_id, ingestion_id)`.
- **Publication identity:** `(publisher_id, exchange, segment, artifact_kind, publication_reference)`, where each scope value is derived from reviewed configuration or verified publisher evidence, not arbitrary client input.
- **Artifact identity:** `(sha256, byte_length)`, with the object store independently verifying the bytes on write and readback.

Acceptance behavior:

| Incoming event | Required behavior |
|---|---|
| Same ingestion identity, same digest and same immutable metadata | Return the existing attestation/result as an idempotent replay; do not create a second evidence event |
| Same ingestion identity, different digest | Reject as an identity conflict; append a security audit event |
| Same publication identity, same digest and compatible immutable scope | Treat as duplicate publication; return existing evidence or a linked duplicate-attempt audit event |
| Same publication identity, different digest | Reject and quarantine for review; never silently replace the existing artifact |
| Same digest, different ingestion attempt | Permit a separately recorded retrieval attempt only if policy requires it; reference the same immutable artifact object and preserve distinct retrieval metadata |
| Same digest, different provider/publisher/scope | Do not infer equivalence; require explicit scope verification and independent evidence |

A retry must not extend a publisher signature's validity, refresh the source publication date, or change the original capture time. Capture/retrieval time and publisher publication time are separate facts.

If the publisher protocol includes a nonce, sequence number, manifest ID, signed timestamp, or expiry, the concrete verifier must validate it according to official publisher documentation. Do not invent nonce or signature semantics where the publisher publishes none.

## 3. Transaction and concurrency contract

When persistence is approved, the ingestion service must use a transaction-safe reservation/finalization flow:

1. Validate the reviewed provider/publisher/exchange/segment configuration.
2. Capture bounded original bytes and compute the digest.
3. Verify publisher evidence using a currently trusted, in-scope key.
4. Stage the content-addressed object without overwrite; verify stored bytes by reading them back and hashing again.
5. Begin a database transaction and insert the evidence identity using unique constraints.
6. On uniqueness conflict, load the existing row under the same transaction and compare every immutable identity field. Return idempotent success only for an exact compatible match; otherwise reject.
7. Finalize the evidence row and mapping-validation result atomically, or leave a recoverable staged/orphan state with an auditable recovery path.
8. A resolver may select only an evidence row whose full lifecycle, authenticity, approval, freshness, scope, and revocation checks pass.

The implementation must prove behavior with two or more concurrent independent database sessions. A check-then-insert sequence without a unique constraint is insufficient. A process-local mutex is insufficient. Do not add a generic SECURITY DEFINER function; any required RPC must have a narrowly scoped contract, pinned empty/controlled search_path, fully qualified objects, explicit service-role grants, and adversarial SQL tests.

## 4. Trust-anchor registry and rotation contract

A future trust registry must represent, at minimum:

- Stable `authority_id` and `key_id`.
- Cryptographic fingerprint of the exact public key/certificate.
- Algorithm and key type, but only those documented and approved for the publisher protocol.
- Publisher/provider, exchange, segment, artifact-kind and signature-purpose scope.
- `valid_from`, `valid_until`, registration/approval references and independent approver identity.
- Lifecycle state: `PENDING`, `ACTIVE`, `RETIRED`, `REVOKED`.
- Revocation effective time, reason, incident/reference and approver.
- Predecessor/successor key references and rotation event identity.
- Registry version and immutable creation metadata.

Rules:
- A key becomes ACTIVE only after out-of-band fingerprint verification and documented approval by the designated trust owner(s).
- Rotation is an append-only event: register and approve the new key, define the exact overlap policy, then retire the old key. Never replace a key in place.
- During overlap, accept signatures only when the signing time and artifact publication scope fall inside that key's approved validity interval. The verifier must establish signing-time authenticity according to the publisher's documented format; an untrusted manifest timestamp alone is not sufficient.
- A retired key may validate historical evidence only under an explicitly approved historical-validation policy. It must not authorize new publications after retirement.
- A revoked/compromised key cannot authorize new evidence. Resolver policy for artifacts previously signed by that key must be explicit; default is quarantine/reject until security review.
- Unknown key IDs, fingerprint mismatch, unsupported algorithm, out-of-scope key, expired key, not-yet-valid key, and revoked key all fail closed.
- Rotation, retirement and revocation must invalidate verified caches and dependent stream/mapping selections within a documented maximum propagation time.
- Trust registry reads must be authoritative or use a bounded, revocation-aware cache. A cache outage/stale revocation state must not silently permit a revoked key.

No actual public key, fingerprint, algorithm, authority, publisher manifest format, or overlap duration is specified here. Those values must come from independently verified publisher documentation and an approved security owner; do not fabricate them.

## 5. Minimum acceptance test matrix

### Replay and idempotency
- Exact same request submitted twice returns one stable attestation identity and one immutable artifact object.
- Same ingestion ID with changed bytes is rejected.
- Same ingestion ID with changed provider, publisher, exchange, segment, artifact kind, source version, source date, or publication reference is rejected.
- Same publication reference with changed bytes is rejected.
- Parallel submissions from separate DB sessions create exactly one accepted evidence identity.
- Crash after object staging but before metadata insert is recoverable without overwriting objects.
- Crash after metadata reservation but before finalization cannot expose the row as resolver-eligible.
- Retry after a completed ingestion is idempotent and does not refresh capture/publication timestamps.
- A digest collision is treated as a cryptographic incident; byte length and readback bytes are still compared where the object is available.

### Trust-anchor lifecycle
- Correct signature from an ACTIVE, in-scope key succeeds.
- Unknown key ID, wrong fingerprint, wrong publisher, wrong exchange/segment/artifact scope, and unsupported algorithm fail.
- Not-yet-valid, expired, retired-for-new-publications, and revoked keys fail for new publications.
- Rotation overlap accepts only artifacts whose independently verified signing/publication time is within the approved overlap and key validity.
- Historical verification after retirement follows the explicit policy and never grants current resolver eligibility by itself.
- Revocation immediately blocks new attestations and invalidates dependent resolver/stream caches within the documented propagation bound.
- A stale/unavailable trust registry cannot cause fallback to a previously cached ACTIVE status beyond the approved bound.
- Verifier output cannot choose an arbitrary authority/key identity without registry resolution.

### Resolver and audit trail
- Resolver rejects RECEIVED/HASHED/CHAIN_OF_CUSTODY_VERIFIED evidence for publisher-authenticated use.
- Resolver rejects unapproved, stale, expired, revoked, scope-mismatched, or unavailable evidence.
- Quote, depth, candle and stream native keys bind to the same approved mapping version and attestation identity.
- Every rejection, duplicate, conflict, rotation, retirement, revocation, and recovery has a non-secret audit event.
- RLS and grants deny `anon` and `authenticated`; service-role access is narrowly tested.
- Audit/evidence rows cannot be updated or deleted by ordinary runtime roles.

## 6. Release gates

Runtime implementation may begin only after all are true:
- Official publisher evidence format and authoritative channel are independently verified for each provider/exchange/segment.
- Trust-anchor fingerprints, custody, approval owner, validity, rotation and revocation procedures are documented.
- Private immutable object storage, retention, encryption, backup/restore and orphan-recovery decisions are approved.
- Evidence-registry schema, RLS, grants, append-only controls and transaction design pass review.
- Provider data-use rights and applicable legal/regulatory approvals are independently confirmed.
- Disposable PostgreSQL tests cover uniqueness, concurrency, RLS, recovery, rotation and revocation.
- All changes remain on the existing PR #373 branch and all CI checks pass on the exact head.

Until then, retain the existing fail-closed verifier boundary. Do not add a fake trust anchor, in-memory replay cache, speculative migration, provider credential, live feed, production activation, or real broker order.
