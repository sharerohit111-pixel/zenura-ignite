#!/usr/bin/env bash
set -euo pipefail

USER_ID="dededede-dede-4ede-8ede-dededededede"
MTM_KEY="NSE_FO|FUT_MTM_RACE"
EXPIRY_KEY="NSE_FO|FUT_EXPIRY_RACE"
MTM_EVENT="FUT-MTM-CONCURRENT-REPLAY"
EXPIRY_EVENT="FUT-EXPIRY-CONCURRENT-REPLAY"
MTM_HASH="$(printf '1%.0s' {1..64})"
EXPIRY_HASH="$(printf '2%.0s' {1..64})"
SOURCE_HASH="$(printf 'a%.0s' {1..64})"
SOURCE="https://www.nseindia.com/market-data/settlement-prices"

wait_for_risk_event_sleep() {
  local pattern="$1"
  for _ in {1..100}; do
    local active
    active="$(psql -Atqc "SELECT count(*) FROM pg_stat_activity WHERE query LIKE '%${pattern}%' AND wait_event='PgSleep';")"
    if [[ "$active" -ge 1 ]]; then return 0; fi
    sleep 0.05
  done
  echo "Timed out waiting for Futures settlement replay race: $pattern" >&2
  exit 1
}

NOW="$(psql -Atqc "SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint")"
psql -v ON_ERROR_STOP=1 <<SQL
INSERT INTO auth.users(id) VALUES ('$USER_ID') ON CONFLICT(id) DO NOTHING;
SELECT public.initialize_paper_trading_account('$USER_ID');
INSERT INTO public.paper_exchange_sessions(
  exchange,session_date,is_trading_day,open_minute,close_minute,session_kind,
  source_reference,verified_at,source_sha256
) VALUES (
  'NSE',current_date,true,555,930,'REGULAR',
  'https://www.nseindia.com/market-data/holidays',now(),'$SOURCE_HASH'
)
ON CONFLICT(exchange,session_date) DO UPDATE SET
  is_trading_day=true,open_minute=555,close_minute=930,session_kind='REGULAR',
  source_reference='https://www.nseindia.com/market-data/holidays',
  verified_at=now(),source_sha256='$SOURCE_HASH';
INSERT INTO public.paper_futures_positions(
  user_id,instrument_key,trading_symbol,exchange,segment,expiry,product,
  lot_size,tick_size_paise,net_quantity,average_price_paise,reserved_margin_paise
) VALUES
  ('$USER_ID','$MTM_KEY','FUT_MTM_RACE','NSE','NSE_FO',current_date+5,'DELIVERY',
   25,5,25,10000,200000),
  ('$USER_ID','$EXPIRY_KEY','FUT_EXPIRY_RACE','NSE','NSE_FO',current_date,'DELIVERY',
   25,5,-25,10000,200000);
UPDATE public.paper_accounts SET reserved_margin_paise=400000
 WHERE user_id='$USER_ID';
INSERT INTO public.paper_futures_risk_state(
  user_id,instrument_key,initial_margin_paise,maintenance_margin_paise,risk_status,
  provider,source_reference,source_sha256,source_timestamp_ms
) VALUES
  ('$USER_ID','$MTM_KEY',200000,100000,'HEALTHY','AUTHORIZED_VENDOR',
   '$SOURCE','$SOURCE_HASH',$NOW),
  ('$USER_ID','$EXPIRY_KEY',200000,100000,'HEALTHY','AUTHORIZED_VENDOR',
   '$SOURCE','$SOURCE_HASH',$NOW);
CREATE OR REPLACE FUNCTION public.test_delay_futures_risk_event_insert()
RETURNS trigger LANGUAGE plpgsql AS \$\$
BEGIN
  IF NEW.event_type IN ('DAILY_MTM','EXPIRY_SETTLEMENT') THEN
    PERFORM pg_sleep(1);
  END IF;
  RETURN NEW;
END;
\$\$;
DROP TRIGGER IF EXISTS test_delay_futures_risk_event_insert ON public.paper_futures_risk_events;
CREATE TRIGGER test_delay_futures_risk_event_insert
BEFORE INSERT ON public.paper_futures_risk_events
FOR EACH ROW EXECUTE FUNCTION public.test_delay_futures_risk_event_insert();
SQL

# First MTM request holds the account lock during the event insert. A concurrent
# duplicate must wait, then replay the committed event without a second cash delta.
MTM_NOW1="$(psql -Atqc "SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint")"
psql -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SELECT public.post_paper_futures_daily_mtm(
 '$USER_ID','$MTM_KEY',current_date,11000,'$MTM_EVENT','$MTM_HASH',
 '$SOURCE','$SOURCE_HASH',$MTM_NOW1,$MTM_NOW1
);" >/tmp/zenura-futures-mtm-race-1.log 2>&1 &
MTM1_PID=$!
wait_for_risk_event_sleep "post_paper_futures_daily_mtm"
MTM_NOW2="$(psql -Atqc "SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint")"
psql -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SELECT public.post_paper_futures_daily_mtm(
 '$USER_ID','$MTM_KEY',current_date,11000,'$MTM_EVENT','$MTM_HASH',
 '$SOURCE','$SOURCE_HASH',$MTM_NOW2,$MTM_NOW2
);" >/tmp/zenura-futures-mtm-race-2.log 2>&1
wait "$MTM1_PID"

# Repeat the same concurrency proof for final expiry settlement. The second
# request must observe the immutable event and must not close/credit twice.
EXPIRY_NOW1="$(psql -Atqc "SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint")"
psql -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SELECT public.close_paper_futures_position(
 '$USER_ID','$EXPIRY_KEY','EXPIRY_SETTLEMENT',current_date,9000,1000,
 '$EXPIRY_EVENT','$EXPIRY_HASH','NSE_OFFICIAL_FINAL_SETTLEMENT',
 '$SOURCE','$SOURCE_HASH',$EXPIRY_NOW1,$EXPIRY_NOW1
);" >/tmp/zenura-futures-expiry-race-1.log 2>&1 &
EXPIRY1_PID=$!
wait_for_risk_event_sleep "close_paper_futures_position"
EXPIRY_NOW2="$(psql -Atqc "SELECT floor(extract(epoch from clock_timestamp())*1000)::bigint")"
psql -v ON_ERROR_STOP=1 -c "SET ROLE service_role; SELECT public.close_paper_futures_position(
 '$USER_ID','$EXPIRY_KEY','EXPIRY_SETTLEMENT',current_date,9000,1000,
 '$EXPIRY_EVENT','$EXPIRY_HASH','NSE_OFFICIAL_FINAL_SETTLEMENT',
 '$SOURCE','$SOURCE_HASH',$EXPIRY_NOW2,$EXPIRY_NOW2
);" >/tmp/zenura-futures-expiry-race-2.log 2>&1
wait "$EXPIRY1_PID"

psql -v ON_ERROR_STOP=1 <<SQL
DO \$settlement_race_assertions\$
DECLARE
  v_cash bigint;
  v_realized bigint;
  v_margin bigint;
  v_mtm_count integer;
  v_expiry_count integer;
  v_mtm_basis bigint;
BEGIN
  SELECT cash_paise,realized_pnl_paise,reserved_margin_paise
    INTO v_cash,v_realized,v_margin FROM public.paper_accounts WHERE user_id='$USER_ID';
  SELECT count(*) INTO v_mtm_count FROM public.paper_futures_risk_events
   WHERE user_id='$USER_ID' AND event_key='$MTM_EVENT' AND event_type='DAILY_MTM';
  SELECT count(*) INTO v_expiry_count FROM public.paper_futures_risk_events
   WHERE user_id='$USER_ID' AND event_key='$EXPIRY_EVENT' AND event_type='EXPIRY_SETTLEMENT';
  SELECT average_price_paise INTO v_mtm_basis FROM public.paper_futures_positions
   WHERE user_id='$USER_ID' AND instrument_key='$MTM_KEY';
  IF v_cash<>100049000 OR v_realized<>50000 OR v_margin<>200000
     OR v_mtm_count<>1 OR v_expiry_count<>1 OR v_mtm_basis<>11000
     OR EXISTS(SELECT 1 FROM public.paper_futures_positions
       WHERE user_id='$USER_ID' AND instrument_key='$EXPIRY_KEY') THEN
    RAISE EXCEPTION 'Concurrent Futures MTM/expiry replay double-posted or failed reconciliation: cash %, realized %, margin %, MTM events %, expiry events %, basis %',
      v_cash,v_realized,v_margin,v_mtm_count,v_expiry_count,v_mtm_basis;
  END IF;
END
\$settlement_race_assertions\$;
DROP TRIGGER IF EXISTS test_delay_futures_risk_event_insert ON public.paper_futures_risk_events;
DROP FUNCTION IF EXISTS public.test_delay_futures_risk_event_insert();
-- Immutable event rows intentionally remain in this disposable CI database.
SQL
