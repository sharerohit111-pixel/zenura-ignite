-- Disposable PostgreSQL conservation test for Futures daily MTM, margin refresh and square-off.
-- All data is rolled back. No broker order or hosted database is involved.
BEGIN;
INSERT INTO auth.users(id) VALUES ('f1f1f1f1-f1f1-41f1-81f1-f1f1f1f1f1f1f1')
ON CONFLICT (id) DO NOTHING;
SELECT public.initialize_paper_trading_account('f1f1f1f1-f1f1-41f1-81f1-f1f1f1f1f1f1');

INSERT INTO public.paper_exchange_sessions(
  exchange,session_date,is_trading_day,open_minute,close_minute,
  session_kind,source_reference,verified_at,source_sha256
) VALUES
  ('NSE',current_date-2,true,0,1440,'SPECIAL',
   'https://www.nseindia.com/market-data/holidays',clock_timestamp(),repeat('a',64)),
  ('NSE',current_date-1,true,0,1440,'SPECIAL',
   'https://www.nseindia.com/market-data/holidays',clock_timestamp(),repeat('b',64))
ON CONFLICT(exchange,session_date) DO UPDATE SET
  is_trading_day=true,open_minute=0,close_minute=1440,session_kind='SPECIAL',
  source_reference=excluded.source_reference,verified_at=excluded.verified_at,
  source_sha256=excluded.source_sha256;

DO $futures_risk_event_conservation$
DECLARE
  v_user uuid:='f1f1f1f1-f1f1-41f1-81f1-f1f1f1f1f1f1f1';
  v_key text:='NSE_FO|RISK_EVENT_CONSERVATION';
  v_now bigint;
  v_result jsonb;
  v_cash bigint;
  v_reserved_margin bigint;
  v_realized bigint;
  v_position_qty integer;
  v_position_basis bigint;
  v_position_margin bigint;
  v_event_count integer;
  v_cash_events bigint;
  v_margin_events bigint;
  v_realized_events bigint;
  v_charges_events bigint;
  v_rejected boolean;
BEGIN
  -- Initial long: 50 contracts, ₹2,000 virtual margin, ₹10 fee.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.execute_paper_futures_market_order(
    v_user,repeat('1',64),
    'f1f1f1f1-0000-4000-8000-000000000001',repeat('2',64),
    v_key,'RISK_EVENT_CONSERVATION','NSE','NSE_FO',current_date+10,
    25,5,'BUY','DELIVERY',50,10000,200000,1000,v_now,v_now
  );
  IF v_result->>'status'<>'FILLED'
     OR (v_result->>'cash_paise')::bigint<>99999000
     OR (v_result->>'reserved_margin_paise')::bigint<>200000 THEN
    RAISE EXCEPTION 'Futures risk test opening trade mismatch: %',v_result;
  END IF;

  -- Margin refresh changes only reserved margin; it is not a cash debit/credit.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.refresh_paper_futures_margin(
    v_user,v_key,250000,150000,'AUTHORIZED_VENDOR',
    'https://risk.example.test/margin/snapshot-1',repeat('c',64),v_now,
    'risk-margin-1',repeat('d',64),v_now
  );
  SELECT cash_paise,reserved_margin_paise,realized_pnl_paise
    INTO v_cash,v_reserved_margin,v_realized
    FROM public.paper_accounts WHERE user_id=v_user;
  IF (v_result->>'margin_delta_paise')::bigint<>50000
     OR v_cash<>99999000 OR v_reserved_margin<>250000 OR v_realized<>0 THEN
    RAISE EXCEPTION 'Margin increase changed cash/P&L or failed reservation delta: %',v_result;
  END IF;

  -- Exact replay cannot apply the margin delta twice.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.refresh_paper_futures_margin(
    v_user,v_key,250000,150000,'AUTHORIZED_VENDOR',
    'https://risk.example.test/margin/snapshot-1',repeat('c',64),
    (SELECT source_timestamp_ms FROM public.paper_futures_risk_events
      WHERE user_id=v_user AND event_key='risk-margin-1'),
    'risk-margin-1',repeat('d',64),v_now
  );
  IF (v_result->>'idempotent_replay')::boolean IS NOT TRUE
     OR (SELECT reserved_margin_paise FROM public.paper_accounts WHERE user_id=v_user)<>250000 THEN
    RAISE EXCEPTION 'Margin refresh replay changed account reservation';
  END IF;

  -- A lower provider margin snapshot releases exactly 70,000 paise.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.refresh_paper_futures_margin(
    v_user,v_key,180000,150000,'AUTHORIZED_VENDOR',
    'https://risk.example.test/margin/snapshot-2',repeat('e',64),v_now,
    'risk-margin-2',repeat('f',64),v_now
  );
  SELECT cash_paise,reserved_margin_paise,realized_pnl_paise
    INTO v_cash,v_reserved_margin,v_realized
    FROM public.paper_accounts WHERE user_id=v_user;
  IF (v_result->>'margin_delta_paise')::bigint<>-70000
     OR v_cash<>99999000 OR v_reserved_margin<>180000 OR v_realized<>0 THEN
    RAISE EXCEPTION 'Margin release changed cash/P&L or failed reservation delta: %',v_result;
  END IF;

  -- Day 1 MTM: 50 x (11,000 - 10,000) = +50,000 paise.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.post_paper_futures_daily_mtm(
    v_user,v_key,current_date-2,11000,'risk-mtm-day-1',repeat('1',64),
    'https://www.nseindia.com/reports/settlement-day-1',repeat('2',64),v_now,v_now
  );
  IF (v_result->>'cash_delta_paise')::bigint<>50000
     OR (v_result->>'prior_basis_price_paise')::bigint<>10000 THEN
    RAISE EXCEPTION 'First Futures MTM variation/basis mismatch: %',v_result;
  END IF;
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.post_paper_futures_daily_mtm(
    v_user,v_key,current_date-2,11000,'risk-mtm-day-1',repeat('1',64),
    'https://www.nseindia.com/reports/settlement-day-1',repeat('2',64),
    (SELECT source_timestamp_ms FROM public.paper_futures_risk_events
      WHERE user_id=v_user AND event_key='risk-mtm-day-1'),v_now
  );
  IF (v_result->>'idempotent_replay')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Daily MTM exact replay was not idempotent';
  END IF;

  -- Day 2 MTM: 50 x (10,500 - 11,000) = -25,000 paise.
  -- Basis roll-forward means the next close realizes only movement since day 2.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.post_paper_futures_daily_mtm(
    v_user,v_key,current_date-1,10500,'risk-mtm-day-2',repeat('3',64),
    'https://www.nseindia.com/reports/settlement-day-2',repeat('4',64),v_now,v_now
  );
  IF (v_result->>'cash_delta_paise')::bigint<>-25000
     OR (v_result->>'prior_basis_price_paise')::bigint<>11000 THEN
    RAISE EXCEPTION 'Second Futures MTM variation/basis roll-forward mismatch: %',v_result;
  END IF;

  -- Simulated square-off: 50 x (10,600 - 10,500) = +5,000 P&L;
  -- cash delta is P&L less ₹10 charges = +4,000; release remaining margin once.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.close_paper_futures_position(
    v_user,v_key,'SIMULATED_SQUARE_OFF',current_date-1,10600,1000,
    'risk-square-off',repeat('5',64),'AUTHORIZED_VENDOR_QUOTE',
    'https://quote.example.test/square-off',repeat('6',64),v_now,v_now
  );
  IF (v_result->>'realized_pnl_paise')::bigint<>5000
     OR (v_result->>'cash_delta_paise')::bigint<>4000
     OR (v_result->>'released_margin_paise')::bigint<>180000 THEN
    RAISE EXCEPTION 'Futures square-off cash/charges/P&L/margin mismatch: %',v_result;
  END IF;

  -- Replay after position deletion must return the original receipt without mutation.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.close_paper_futures_position(
    v_user,v_key,'SIMULATED_SQUARE_OFF',current_date-1,10600,1000,
    'risk-square-off',repeat('5',64),'AUTHORIZED_VENDOR_QUOTE',
    'https://quote.example.test/square-off',repeat('6',64),v_now,v_now
  );
  IF (v_result->>'idempotent_replay')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Futures square-off replay was not idempotent';
  END IF;

  SELECT cash_paise,reserved_margin_paise,realized_pnl_paise
    INTO v_cash,v_reserved_margin,v_realized
    FROM public.paper_accounts WHERE user_id=v_user;
  SELECT count(*),coalesce(sum(cash_delta_paise),0),
         coalesce(sum(margin_delta_paise),0),
         coalesce(sum(realized_pnl_delta_paise),0),
         coalesce(sum(charges_paise),0)
    INTO v_event_count,v_cash_events,v_margin_events,v_realized_events,v_charges_events
    FROM public.paper_futures_risk_events WHERE user_id=v_user;
  IF v_cash<>100028000 OR v_reserved_margin<>0 OR v_realized<>30000
     OR v_event_count<>5 OR v_cash_events<>29000
     OR v_margin_events<>-200000 OR v_realized_events<>30000
     OR v_charges_events<>1000
     OR EXISTS(SELECT 1 FROM public.paper_futures_positions
       WHERE user_id=v_user AND instrument_key=v_key) THEN
    RAISE EXCEPTION 'Futures risk event/account conservation failed: cash %, margin %, realized %, events %, event cash %, event margin %, event realized %, event charges %',
      v_cash,v_reserved_margin,v_realized,v_event_count,v_cash_events,
      v_margin_events,v_realized_events,v_charges_events;
  END IF;

  -- Changed payload under an existing event key is a hard conflict.
  v_rejected:=false;
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  BEGIN
    PERFORM public.close_paper_futures_position(
      v_user,v_key,'SIMULATED_SQUARE_OFF',current_date-1,10600,1001,
      'risk-square-off',repeat('5',64),'AUTHORIZED_VENDOR_QUOTE',
      'https://quote.example.test/square-off',repeat('6',64),v_now,v_now
    );
  EXCEPTION WHEN SQLSTATE '23505' THEN v_rejected:=true;
  END;
  IF NOT v_rejected OR (SELECT cash_paise FROM public.paper_accounts WHERE user_id=v_user)<>100028000 THEN
    RAISE EXCEPTION 'Changed Futures square-off replay was accepted or changed cash';
  END IF;
END
$futures_risk_event_conservation$;
ROLLBACK;
