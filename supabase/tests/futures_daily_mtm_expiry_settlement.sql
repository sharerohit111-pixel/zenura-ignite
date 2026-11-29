-- Disposable PostgreSQL regression for Futures daily MTM and final settlement.
-- All money is integer paise. Fixtures are rolled back; no broker/exchange orders.
BEGIN;
INSERT INTO auth.users(id) VALUES ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd')
ON CONFLICT (id) DO NOTHING;
SELECT public.initialize_paper_trading_account('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd');

INSERT INTO public.paper_exchange_sessions(
  exchange,session_date,is_trading_day,open_minute,close_minute,session_kind,
  source_reference,verified_at,source_sha256
) VALUES
  ('NSE',current_date-1,true,555,930,'REGULAR',
   'https://www.nseindia.com/market-data/holidays',now(),repeat('a',64)),
  ('NSE',current_date,true,555,930,'REGULAR',
   'https://www.nseindia.com/market-data/holidays',now(),repeat('b',64))
ON CONFLICT(exchange,session_date) DO UPDATE SET
  is_trading_day=excluded.is_trading_day,
  open_minute=excluded.open_minute,
  close_minute=excluded.close_minute,
  session_kind=excluded.session_kind,
  source_reference=excluded.source_reference,
  verified_at=excluded.verified_at,
  source_sha256=excluded.source_sha256;

INSERT INTO public.paper_futures_positions(
  user_id,instrument_key,trading_symbol,exchange,segment,expiry,product,
  lot_size,tick_size_paise,net_quantity,average_price_paise,
  reserved_margin_paise,realized_pnl_paise
) VALUES
  ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','NSE_FO|FUT_MTM_AUDIT',
   'FUT_MTM_AUDIT','NSE','NSE_FO',current_date+5,'DELIVERY',
   25,5,25,10000,200000,0),
  ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','NSE_FO|FUT_EXPIRY_AUDIT',
   'FUT_EXPIRY_AUDIT','NSE','NSE_FO',current_date,'DELIVERY',
   25,5,-25,10000,200000,0);

UPDATE public.paper_accounts
   SET reserved_margin_paise=400000
 WHERE user_id='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';

INSERT INTO public.paper_futures_risk_state(
  user_id,instrument_key,initial_margin_paise,maintenance_margin_paise,
  risk_status,provider,source_reference,source_sha256,source_timestamp_ms
) VALUES
  ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','NSE_FO|FUT_MTM_AUDIT',
   200000,100000,'HEALTHY','AUTHORIZED_VENDOR',
   'https://www.nseindia.com/market-data/margins',repeat('c',64),
   floor(extract(epoch from clock_timestamp())*1000)::bigint),
  ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd','NSE_FO|FUT_EXPIRY_AUDIT',
   200000,100000,'HEALTHY','AUTHORIZED_VENDOR',
   'https://www.nseindia.com/market-data/margins',repeat('d',64),
   floor(extract(epoch from clock_timestamp())*1000)::bigint);

DO $futures_settlement$
DECLARE
  v_now bigint;
  v_result jsonb;
  v_rejected boolean;
  v_cash bigint;
  v_realized bigint;
  v_margin bigint;
  v_basis bigint;
  v_qty integer;
  v_event_count integer;
BEGIN
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;

  -- Daily variation is cash-settled once, and the position basis rolls to
  -- the official settlement price so a later close cannot double-count MTM.
  v_result:=public.post_paper_futures_daily_mtm(
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
    'NSE_FO|FUT_MTM_AUDIT',current_date,11000,
    'FUT-MTM-2026-11-29-01',repeat('1',64),
    'https://www.nseindia.com/market-data/settlement-prices',
    repeat('e',64),v_now,v_now
  );
  IF (v_result->>'cash_delta_paise')::bigint<>25000
     OR (v_result->>'idempotent_replay')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Daily Futures MTM did not post the expected first variation';
  END IF;

  SELECT cash_paise,realized_pnl_paise,reserved_margin_paise
    INTO v_cash,v_realized,v_margin
    FROM public.paper_accounts
   WHERE user_id='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
  SELECT average_price_paise,net_quantity INTO v_basis,v_qty
    FROM public.paper_futures_positions
   WHERE user_id='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd'
     AND instrument_key='NSE_FO|FUT_MTM_AUDIT';
  IF v_cash<>100025000 OR v_realized<>25000 OR v_margin<>400000
     OR v_basis<>11000 OR v_qty<>25 THEN
    RAISE EXCEPTION 'Daily MTM cash, realized P&L, margin or rolled basis did not reconcile';
  END IF;

  -- Exact event replay must be a no-op; changed payload under the same key
  -- must conflict rather than duplicate a cash movement.
  v_result:=public.post_paper_futures_daily_mtm(
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
    'NSE_FO|FUT_MTM_AUDIT',current_date,11000,
    'FUT-MTM-2026-11-29-01',repeat('1',64),
    'https://www.nseindia.com/market-data/settlement-prices',
    repeat('e',64),v_now,v_now
  );
  IF (v_result->>'idempotent_replay')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Daily Futures MTM exact replay was not idempotent';
  END IF;
  v_rejected:=false;
  BEGIN
    PERFORM public.post_paper_futures_daily_mtm(
      'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
      'NSE_FO|FUT_MTM_AUDIT',current_date,11000,
      'FUT-MTM-2026-11-29-01',repeat('2',64),
      'https://www.nseindia.com/market-data/settlement-prices',
      repeat('e',64),v_now,v_now
    );
  EXCEPTION WHEN unique_violation THEN
    v_rejected:=true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Daily Futures MTM accepted changed payload under a reused event key';
  END IF;

  -- A valid but older exchange session cannot roll the basis backwards.
  v_rejected:=false;
  BEGIN
    PERFORM public.post_paper_futures_daily_mtm(
      'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
      'NSE_FO|FUT_MTM_AUDIT',current_date-1,10500,
      'FUT-MTM-OLDER-DATE',repeat('3',64),
      'https://www.nseindia.com/market-data/settlement-prices',
      repeat('f',64),v_now,v_now
    );
  EXCEPTION WHEN check_violation THEN
    v_rejected:=true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Futures MTM accepted a non-monotonic settlement date';
  END IF;

  -- Official final settlement closes the short, releases all margin and
  -- records one append-only event. The session and source must be verified.
  v_result:=public.close_paper_futures_position(
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
    'NSE_FO|FUT_EXPIRY_AUDIT','EXPIRY_SETTLEMENT',current_date,
    9000,1000,'FUT-EXPIRY-2026-11-29-01',repeat('4',64),
    'NSE_OFFICIAL_FINAL_SETTLEMENT',
    'https://www.nseindia.com/market-data/settlement-prices',
    repeat('9',64),v_now,v_now
  );
  IF (v_result->>'realized_pnl_paise')::bigint<>25000
     OR (v_result->>'cash_delta_paise')::bigint<>24000
     OR (v_result->>'released_margin_paise')::bigint<>200000
     OR (v_result->>'idempotent_replay')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Futures expiry settlement did not reconcile short-side P&L and released margin';
  END IF;

  SELECT cash_paise,realized_pnl_paise,reserved_margin_paise
    INTO v_cash,v_realized,v_margin
    FROM public.paper_accounts
   WHERE user_id='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
  IF v_cash<>100049000 OR v_realized<>50000 OR v_margin<>200000
     OR EXISTS(SELECT 1 FROM public.paper_futures_positions
       WHERE user_id='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd'
         AND instrument_key='NSE_FO|FUT_EXPIRY_AUDIT')
     OR (SELECT risk_status FROM public.paper_futures_risk_state
       WHERE user_id='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd'
         AND instrument_key='NSE_FO|FUT_EXPIRY_AUDIT')<>'CLOSED' THEN
    RAISE EXCEPTION 'Futures expiry settlement did not flatten the position or reconcile account balances';
  END IF;

  -- Exact expiry replay remains safe even though the position has been deleted.
  v_result:=public.close_paper_futures_position(
    'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
    'NSE_FO|FUT_EXPIRY_AUDIT','EXPIRY_SETTLEMENT',current_date,
    9000,1000,'FUT-EXPIRY-2026-11-29-01',repeat('4',64),
    'NSE_OFFICIAL_FINAL_SETTLEMENT',
    'https://www.nseindia.com/market-data/settlement-prices',
    repeat('9',64),v_now,v_now
  );
  IF (v_result->>'idempotent_replay')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Futures expiry settlement exact replay was not idempotent';
  END IF;
  v_rejected:=false;
  BEGIN
    PERFORM public.close_paper_futures_position(
      'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd',
      'NSE_FO|FUT_EXPIRY_AUDIT','EXPIRY_SETTLEMENT',current_date,
      9000,1000,'FUT-EXPIRY-2026-11-29-01',repeat('5',64),
      'NSE_OFFICIAL_FINAL_SETTLEMENT',
      'https://www.nseindia.com/market-data/settlement-prices',
      repeat('9',64),v_now,v_now
    );
  EXCEPTION WHEN unique_violation THEN
    v_rejected:=true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Futures expiry settlement accepted changed payload under a reused event key';
  END IF;

  SELECT count(*) INTO v_event_count
    FROM public.paper_futures_risk_events
   WHERE user_id='cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
  IF v_event_count<>2 THEN
    RAISE EXCEPTION 'Expected exactly one MTM and one expiry settlement event, found %',v_event_count;
  END IF;
END
$futures_settlement$;
ROLLBACK;
