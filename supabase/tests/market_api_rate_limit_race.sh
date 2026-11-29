#!/usr/bin/env bash
set -euo pipefail
user_id="a1150000-0000-4000-8000-000000000116"
psql -v ON_ERROR_STOP=1 -q <<SQL
INSERT INTO auth.users(id) VALUES ('$user_id') ON CONFLICT(id) DO NOTHING;
UPDATE public.market_api_rate_limit_policies SET capacity=5,window_seconds=60,enabled=true WHERE route_class='write';
DELETE FROM public.market_api_rate_limit_buckets WHERE user_id='$user_id';
SQL
tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"; psql -v ON_ERROR_STOP=1 -q -c "DELETE FROM public.market_api_rate_limit_buckets WHERE user_id='''$user_id'''; DELETE FROM auth.users WHERE id='''$user_id'''; UPDATE public.market_api_rate_limit_policies SET capacity=30,window_seconds=60 WHERE route_class='''write''';"' EXIT
for i in $(seq 1 20); do
  (psql -v ON_ERROR_STOP=1 -qAt -c "SELECT public.consume_market_api_rate_limit('$user_id','write')->>'allowed'" > "$tmp_dir/$i") &
done
wait
allowed="$(grep -h '^true$' "$tmp_dir"/* | wc -l | tr -d ' ')"
denied="$(grep -h '^false$' "$tmp_dir"/* | wc -l | tr -d ' ')"
if [[ "$allowed" != "5" || "$denied" != "15" ]]; then
  echo "Expected exactly 5 allowed and 15 denied concurrent requests; got $allowed allowed and $denied denied."
  exit 1
fi
echo "Atomic concurrent API quota check passed: $allowed allowed, $denied denied."
