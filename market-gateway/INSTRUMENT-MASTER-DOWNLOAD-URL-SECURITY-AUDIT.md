# Instrument Master Download URL and Transport Security Audit

**Status:** AUDIT FINDINGS / ACCEPTANCE CRITERIA — NO RUNTIME CHANGE  
**Parent:** S-TRADE PR #373, instrument-master ingestion and attestation  
**Reviewed:** 2026-11-29  
**Scope:** Download capture, generic provider fetch helper, URL/redirect/SSRF controls and exact-source binding.

## 1. Executive result

The current download capture code has useful byte-integrity and resource controls, but the inspected files do **not** establish a complete trusted-origin or SSRF-safe fetch boundary.

Confirmed:
- `downloadInstrumentMasterArtifact` captures response bytes, computes SHA-256 locally, snapshots final response URL and transport metadata, and parses only within configured compressed/decompressed limits.
- The capture code rejects a missing/non-HTTPS final URL.
- `attestDownloadedInstrumentMasterArtifact` snapshots the artifact fields once, re-hashes the exact byte snapshot, passes a defensive byte copy to the attestor, and checks that returned attestation fields bind to the snapshot.
- `fetchProviderWithTimeout` adds a timeout signal and sanitizes upstream network errors.

Not established by inspected code:
- An exact approved hostname/port/path allowlist for instrument-master downloads.
- A manual redirect policy that validates every hop and rejects unapproved redirect destinations.
- DNS resolution/IP-range checks that block loopback, private, link-local, metadata-service and other non-public destinations, including DNS rebinding.
- A guarantee that the original requested URL and every redirect remain within the configured publisher origin.
- Rejection of URL username/password credentials and unexpected ports.
- A concrete publisher fetcher implementation and its network policy. The adapter receives an injected `downloadInstrumentMasterArtifact` client method; the inspected generic helper does not implement the instrument-master fetch policy.

These are gaps in the inspected implementation/evidence, not proof that a particular deployed endpoint is exploitable. No live endpoint or deployed environment was tested.

## 2. File-level observations

### `market-gateway/lib/instrument-master-download.js`
- `responseMetadata` validates that `response.url` parses as HTTPS with a hostname.
- It does not compare the hostname, port, path or origin to an approved publisher configuration.
- It does not reject URL user-info credentials.
- It records only the final response URL. It has no redirect-chain evidence.
- `downloadInstrumentMasterArtifact` accepts an already-created response object. It does not control how the request was made or which redirects were followed.
- It bounds compressed streaming bytes and gzip decompressed output, and hashes the captured original response bytes.
- It parses gzip content regardless of the recorded content-type/content-encoding headers; explicit accepted media/encoding policy is not enforced here.

### `market-gateway/lib/provider-fetch.js`
- `fetchProviderWithTimeout` wraps an injected fetch implementation with a timeout.
- It does not validate URL scheme/host/port/path, does not set `redirect: "manual"`, and does not validate redirect targets or resolved IP addresses.
- The helper is generic and should not be treated as an instrument-master publisher allowlist.

### Provider adapter boundary
- `getAttestedInstrumentMaster` calls the injected `client.downloadInstrumentMasterArtifact(args)`, then attests the captured bytes.
- The attestation binds the exact final `sourceUrl` supplied by the capture object, but it cannot independently prove that the request was initiated at an approved URL or that intermediate redirects were safe.
- An injected attestor must verify publisher evidence independently. A successful HTTPS request or local SHA-256 is not publisher authentication.

## 3. Required fetch-policy contract before runtime use

A reviewed provider-specific fetcher must:
1. Resolve a versioned publisher configuration selected by trusted provider/exchange/segment identifiers. Do not accept arbitrary caller-supplied URLs.
2. Require HTTPS and an exact allowlisted hostname, approved port (normally 443), and allowed path pattern. Reject URL user-info, fragments, unexpected ports and unapproved query parameters.
3. Disable automatic redirects. Process each redirect manually with a strict small hop limit; re-parse and revalidate scheme, host, port, path and publisher scope on every hop. Reject downgrade, cross-origin and unapproved redirects unless the publisher's independently documented channel explicitly requires an allowlisted cross-host hop.
4. Resolve DNS immediately before connection and block loopback, private, link-local, multicast, reserved and cloud metadata destinations for IPv4 and IPv6. Bind the validated resolution to the actual connection or use a vetted egress proxy; a preflight DNS lookup alone does not defeat rebinding.
5. Revalidate destination IP and TLS hostname/certificate at each connection/hop. Do not disable TLS verification.
6. Enforce connection/read timeouts, redirect limits, compressed and decompressed size limits, accepted status codes, content types, encodings, and bounded header sizes.
7. Preserve requested URL, final URL, each redirect hop, response status, retrieval time and relevant headers as untrusted transport evidence. Never treat ETag or Last-Modified as publisher signatures.
8. Hash the exact original bytes before decompression/parsing. The publisher verifier must bind its signed manifest/digest to these exact bytes and to provider, publisher, exchange, segment, artifact kind and version.
9. Fail closed on any URL, DNS, TLS, redirect, content-type, size, timeout, signature, scope or metadata uncertainty.

## 4. Required adversarial tests

### URL parsing and allowlist
- Exact approved host/path succeeds.
- Wrong host, suffix-confusion host (e.g. `trusted.example.attacker.test`), lookalike Unicode/punycode host, wrong port, unexpected path and unapproved query fail.
- Reject `http:`, `file:`, `ftp:`, protocol-relative and malformed URLs.
- Reject URL user-info (username/password), fragments and encoded host/path ambiguity.
- Caller cannot override the approved publisher URL or host configuration.

### Redirects
- Same-origin allowed redirect succeeds only if documented and in policy.
- Cross-origin redirect fails unless the exact destination is independently allowlisted.
- Redirect to HTTP, localhost, private IP, link-local, metadata service or unapproved hostname fails.
- Redirect loops and hop-limit overflow fail.
- Every hop is revalidated; no automatic fetch redirect bypasses validation.
- Final URL and full redirect chain are recorded and bound to the evidence.

### DNS and network destination
- Block IPv4 and IPv6 loopback, RFC1918/private, link-local, multicast, unspecified, reserved and metadata-service ranges.
- Test mixed DNS answers where one address is public and another is forbidden.
- Test DNS answer changes between validation and connection (rebinding); the connection must remain pinned to a validated address or use an approved egress proxy.
- Reject IPv4-mapped IPv6 and alternate textual encodings that bypass IP classification.
- Verify TLS certificate/hostname validation for the actual connected host.

### Response handling and provenance
- Reject non-success status, unsupported content type/encoding, malformed gzip, decompression bomb, oversized stream, truncated response and invalid UTF-8/JSON.
- Test missing/contradictory content-length against streamed byte count.
- Verify digest is over original compressed bytes, while parsing occurs only after attestation of that exact snapshot.
- Mutating response metadata or artifact getters during async verification cannot change the verified snapshot.
- An attestor result for another source URL, digest, provider, version, date or ingestion ID is rejected.

## 5. Current release disposition

- The raw-byte capture and digest binding tests are useful and remain in place.
- The inspected generic fetch helper is not an SSRF defense.
- No concrete publisher host allowlist, redirect chain policy, DNS/IP pinning or deployed egress control was verified in this audit.
- Do not claim that URL/SSRF protection is complete.
- Do not add a generic allowlist or guessed provider domains. Exact hosts and paths must come from independently verified official publisher documentation and legal/data-rights approval.
- Keep publisher authenticity blocked until a concrete, independently reviewed verifier/trust anchor exists.
- No runtime change, migration, credential, provider activation, production deployment or real broker order is authorized by this audit.
