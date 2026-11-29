# Instrument Master Replay Registry — Schema Review

**Status:** REVIEW / DECISION RECORD — NO MIGRATION OR RUNTIME IMPLEMENTATION  
**Date:** 2026-11-29  
**Parent:** PR #373 (Draft)

## 1. Repository findings

- No instrument-master evidence, replay registry, trust-anchor or attestation migration exists on this branch.
- Existing instrument-master capture and attestation are process-level functions. They verify the supplied byte snapshot against an injected verifier but do not persist accepted publication identities across replicas.
- The existing acceptance specification correctly requires database-enforced uniqueness and concurrency testing. A process-local Set, mutex, cache, or check-then-insert flow would not meet that requirement.
- Existing Supabase migrations demonstrate service-role-only tables, RLS enabled, explicit revocation from `public`, `anon`, and `authenticated`, and narrowly granted RPCs with an empty search_path. These are useful repository conventions, not a substitute for a registry-specific threat review.
- No private object-storage provider, retention/object-lock configuration, backup/restore process, or artifact object lifecycle has been approved in this workstream.

## 2. Proposed logical model (not SQL and not approved for deployment)

The minimum registry should separate immutable artifact identity, ingestion attempts, publication identity, trust-anchor history and audit events. Combining all of these into one mutable row would make retries, rotation and revocation ambiguous.

### A. Artifact object metadata
- `artifact_sha256` — lowercase SHA-256 of original compressed bytes.
- `byte_length` — positive exact byte count.
- `object_key` and `object_version` — opaque private object-store references, not caller paths.
- `storage_verified_at` — set only after read-back digest verification.
- Unique identity: `(artifact_sha256, byte_length)`; object overwrite prohibited by storage policy.

### B. Ingestion attempt
- Generated immutable attempt UUID.
- Provider, publisher, exchange, segment, artifact kind.
- Ingestion ID, requested source config ID, requested URL, final URL and redirect evidence.
- Retrieval/capture timestamps and untrusted transport metadata.
- Artifact digest/length and outcome.
- Unique `(provider_id, ingestion_id)`.
- Same key + exact same immutable facts is idempotent; same key + any immutable conflict is rejected and audited.

### C. Publication identity
- Publisher identity, exchange, segment, artifact kind and publication reference.
- Source version/date, exact artifact digest and attestation ID.
- Unique `(publisher_id, exchange, segment, artifact_kind, publication_reference)`.
- A publication identity reused with a different digest must be rejected, not updated in place.

### D. Trust-anchor history
- Stable authority ID, key ID, exact public-key fingerprint, algorithm, publisher scope, exchange/segment/artifact scope, validity interval and lifecycle state.
- Append-only rotation/retirement/revocation events; key material never replaced in place.
- Key identity returned by verifier must be resolved against this registry by trusted host code, never accepted solely because the verifier returned an arbitrary authority string.

### E. Audit events
- Append-only event ID, event type, object identity, actor/service identity, event time, reason/reference and safe metadata.
- No secrets, OAuth tokens, private keys or personal data.
- Record duplicate, conflict, rejection, verification, approval, rotation, revocation and recovery outcomes.

## 3. Transaction contract

The database must enforce the unique constraints; do not rely on application-side prechecks.

1. Validate provider/source config from a versioned trusted configuration.
2. Fetch bounded bytes and compute SHA-256.
3. Verify publisher evidence against an active, in-scope trust anchor. Until a real verifier is configured, stop before accepted publication registration.
4. Store raw bytes in private immutable object storage, with no-overwrite semantics.
5. Read back and hash the object; require digest and length equality.
6. In one DB transaction, insert the ingestion attempt, publication identity and evidence metadata, using the relevant unique constraints.
7. On a uniqueness conflict, lock/load the existing row and compare every immutable field. Return idempotent replay only for an exact match; otherwise reject and append a conflict event.
8. Resolver visibility is granted only after the complete evidence lifecycle and mapping approval gates pass.

Object storage and PostgreSQL cannot share a normal atomic transaction. The design must explicitly support staged objects and auditable orphan recovery. Do not claim a two-system atomic commit.

## 4. RLS and function security requirements

- RLS enabled on every registry table.
- Revoke all table privileges from `public`, `anon`, and `authenticated`.
- Grant no client reads or writes. Only a dedicated backend service identity should access the registry.
- Do not grant broad service-role table UPDATE/DELETE if append-only enforcement can be achieved with INSERT/SELECT plus narrowly scoped lifecycle RPCs.
- Append-only triggers/policies must prevent ordinary service paths from mutating historical evidence or audit events.
- Any SECURITY DEFINER RPC must pin `search_path = ''`, schema-qualify every relation/function, validate every parameter, revoke default execution, and grant only to the intended service role.
- RPC must be idempotent and transactionally enforce conflicts; no caller-supplied authority status or approval flag may be trusted.
- Include tests for anon/authenticated denial, service role allowed paths, direct update/delete rejection, duplicate races across independent DB sessions and cross-tenant/provider scope confusion.

## 5. Decisions still required before migration

| Decision | Current state | Why it blocks schema finalization |
|---|---|---|
| Private object storage provider | Not selected | Object reference, versioning, immutability, read-back and recovery contract |
| Retention/deletion and legal rights | Not approved | Cannot safely assume permanent retention or redistribution rights |
| Publisher signature / trusted digest protocol | Not documented for reviewed sources | Cannot create genuine publisher-authenticated rows or meaningful trust-anchor constraints |
| Trust owner and dual-control approval | Not assigned | Key registration, rotation and revocation require accountable authority |
| Service identity and RPC boundary | Not finalized for this registry | Least-privilege grants and caller authentication must be specific |
| Resolver lifecycle states | Existing design only | Must distinguish received, hashed, custody-verified, publisher-authenticated, approved, revoked and expired |

## 6. Safe next step

Continue with a disposable PostgreSQL proof-of-concept only after the object-store and trust-owner decisions are recorded. The proof must test unique constraints, exact idempotent replay, conflicting identity reuse, concurrent insert races, RLS, append-only enforcement, crash/recovery states and revocation visibility. It must not be applied to hosted Supabase or production.

Until the decisions above are approved, no migration is added. This is deliberate: a speculative registry could encode the wrong publisher identity, object lifecycle, privileges or retention model and become a dangerous compatibility burden.

## 7. Release boundary

PR #373 stays Draft. No merge, deployment, provider activation, API key use, production migration, live market feed, scheduled LIMIT worker activation, crypto-folder change or real broker order is authorized.
