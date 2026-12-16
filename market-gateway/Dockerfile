FROM node:22-slim
WORKDIR /app
COPY market-gateway/package*.json ./market-gateway/
WORKDIR /app/market-gateway
RUN npm install --omit=dev --no-audit --no-fund
COPY market-gateway/ ./
COPY functions/lib/ /app/functions/lib/
RUN node --check supabase-server.js \
 && node --check lib/instrument-master-artifact-attestation.js \
 && node --check lib/official-origin-and-payload-verifier.js \
 && node --check lib/instrument-master-download.js \
 && node --check lib/instrument-master-ingestion.js \
 && node --check lib/instrument-master-runtime-registry.js \
 && node --check lib/instrument-master-provider-parsers.js \
 && node --check lib/instrument-master-provider-normalizers.js \
 && node --check lib/unified-instrument-runtime-resolver.js \
 && node --check lib/user-broker-authenticated-socket-clients.js \
 && node --check lib/broker-rest-market-data-clients.js \
 && node --check lib/upstox-option-contracts.js \
 && node --check lib/canonical-index-code.js \
 && node --check lib/instrument-master-url-policy.js \
 && node --check lib/bb-licensed-market-routes.js \
 && node --test test/bb-shared-feed.test.js test/bb-session-readiness.test.js
ENV NODE_ENV=production
EXPOSE 8080
USER node
# Bound the V8 old-generation heap below the 1 GB staging container limit.
CMD ["node","--max-old-space-size=448","supabase-server.js"]
