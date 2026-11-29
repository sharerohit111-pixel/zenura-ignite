#!/usr/bin/env bash
set -euo pipefail

# Use a day-long quota window so the concurrent calls cannot accidentally straddle
# a 60-second boundary and consume capacity from two distinct, valid buckets.
# This test exercises row-lock serialization, not wall-clock window rollover.
psql -v ON_ERROR_STOP=1 <<'SQL'
DELETE FROM public.market_data_provider_quota_policies
 WHERE provider_id='quota-race' AND operation='quote';
INSERT INTO public.market_data_provider_quota_policies(
  provider_id,operation,provider_account_key,provider_capacity,provider_window_ms,
  user_capacity,user_window_ms,enabled
) VALUES ('quota-race','quote','quota-race-account',1,86400000,100,86400000,true);
SQL

tmp_dir="$(mktemp -d)"
cleanup() {
  psql -v ON_ERROR_STOP=1 -c "DELETE FROM public.market_data_provider_quota_policies WHERE provider_id='quota-race' AND operation='quote'" >/dev/null
  rm -rf "$tmp_dir"
}
trap cleanup EXIT

for i in $(seq 1 12); do
  (
    psql -v ON_ERROR_STOP=1 -Atqc "select public.consume_market_data_provider_quota('quota-race','quote','33333333-3333-4333-8333-333333333333',1)->>'allowed'" > "$tmp_dir/$i"
  ) &
done
wait

allowed="$(grep -hxc 'true' "$tmp_dir"/* | awk '{s+=$1} END {print s+0}')"
denied="$(grep -hxc 'false' "$tmp_dir"/* | awk '{s+=$1} END {print s+0}')"
if [[ "$allowed" -ne 1 || "$denied" -ne 11 ]]; then
  echo "Expected exactly one quota grant and eleven denials; got allowed=$allowed denied=$denied"
  exit 1
fi

echo "Distributed quota race passed: one request allowed, eleven denied."
