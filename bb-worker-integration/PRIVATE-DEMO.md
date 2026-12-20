# B&B private demo release checklist
- Deploy the B&B Worker integration modules only after full tests and review. Do not replace unrelated S-TRADE routes or existing secrets.
- Set BB_DEMO_OWNER_USER_ID to the verified immutable database ID of the single intended B&B owner; never use a guessed ID or unverified username. The Worker denies market requests without this binding, a valid session and an exact ID match.
- The separate S-TRADE provider/distribution and regulatory authorization checks remain in force. Do not falsify or remove them. Confirm documentary authorization for the actual private-demo scope before enabling real data.
- No public access to B&B market endpoints, including SSE and historical prices. No order execution is enabled by this patch.
- Use neutral Last updated timestamps; only fresh, source-verified quotes get a Live label. Stale values cannot be used as executable quotes.
- Run node --test bb-worker-integration/private-demo.test.mjs and the gateway regression tests. Verify the deployed exact commit and owner/non-owner responses, actual provider token, exchange session and real quote timestamps. Keep production unchanged until these checks pass.
