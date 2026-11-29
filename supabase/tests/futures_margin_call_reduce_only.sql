-- Disposable PostgreSQL regression for Futures MARGIN_CALL reduce-only behavior.
-- Verifies risk-increasing additions/reversals are rejected while partial and
-- full position-reducing exits remain possible. Paper-only; transaction rolls back.
BEGIN;
INSERT INTO auth.users(id) VALUES ('abababab-abab-4bab-8bab-abababababab')
ON CONFLICT (id) DO NOTHING;
SELECT public.initialize_paper_trading_account('abababab-abab-4bab-8bab-abababababab');

DO $futures_margin_call$
DECLARE
  v_now bigint;
  v_result jsonb;
  v_rejected boolean;
  v_qty integer;
  v_margin bigint;
  v_cash bigint;
  v_realized bigint;
BEGIN
  -- Establish a 50-unit long position with a fully reserved provider margin.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  PERFORM public.execute_paper_futures_market_order(
    'abababab-abab-4bab-8bab-abababababab',repeat('a',64),
    'abababab-0000-4000-8000-000000000001',repeat('b',64),
    'NSE_FO|FUT_MARGIN_CALL_GUARD','FUT_MARGIN_CALL_GUARD','NSE','NSE_FO',current_date+5,
    25,5,'BUY','DELIVERY',50,10000,200000,1000,v_now,v_now
  );

  -- Simulate a provider-confirmed margin call. The guard must stay latched
  -- until a fresh margin refresh, but must not prevent reducing the position.
  UPDATE public.paper_futures_risk_state
     SET risk_status='MARGIN_CALL',maintenance_margin_paise=150000,
         source_timestamp_ms=null,updated_at=now()
   WHERE user_id='abababab-abab-4bab-8bab-abababababab'
     AND instrument_key='NSE_FO|FUT_MARGIN_CALL_GUARD';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Opening a Futures position did not seed risk state';
  END IF;

  -- Same-direction exposure increase must fail with SQLSTATE 55000 and roll back.
  v_rejected:=false;
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  BEGIN
    PERFORM public.execute_paper_futures_market_order(
      'abababab-abab-4bab-8bab-abababababab',repeat('c',64),
      'abababab-0000-4000-8000-000000000002',repeat('d',64),
      'NSE_FO|FUT_MARGIN_CALL_GUARD','FUT_MARGIN_CALL_GUARD','NSE','NSE_FO',current_date+5,
      25,5,'BUY','DELIVERY',25,10000,100000,1000,v_now,v_now
    );
  EXCEPTION WHEN SQLSTATE '55000' THEN
    v_rejected:=true;
  END;
  SELECT net_quantity,reserved_margin_paise INTO v_qty,v_margin
    FROM public.paper_futures_positions
   WHERE user_id='abababab-abab-4bab-8bab-abababababab'
     AND instrument_key='NSE_FO|FUT_MARGIN_CALL_GUARD';
  IF NOT v_rejected OR v_qty<>50 OR v_margin<>200000
     OR EXISTS(SELECT 1 FROM public.paper_futures_orders
       WHERE order_id='abababab-0000-4000-8000-000000000002') THEN
    RAISE EXCEPTION 'MARGIN_CALL allowed or partially persisted a same-direction increase';
  END IF;

  -- A one-lot partial exit is permitted and releases exactly half the margin.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  PERFORM public.execute_paper_futures_market_order(
    'abababab-abab-4bab-8bab-abababababab',repeat('e',64),
    'abababab-0000-4000-8000-000000000003',repeat('f',64),
    'NSE_FO|FUT_MARGIN_CALL_GUARD','FUT_MARGIN_CALL_GUARD','NSE','NSE_FO',current_date+5,
    25,5,'SELL','DELIVERY',25,11000,0,1000,v_now,v_now
  );
  SELECT net_quantity,reserved_margin_paise INTO v_qty,v_margin
    FROM public.paper_futures_positions
   WHERE user_id='abababab-abab-4bab-8bab-abababababab'
     AND instrument_key='NSE_FO|FUT_MARGIN_CALL_GUARD';
  IF v_qty<>25 OR v_margin<>100000 THEN
    RAISE EXCEPTION 'MARGIN_CALL blocked a partial reducing exit or released incorrect margin';
  END IF;

  -- A SELL that crosses the long through zero is a reversal, not reduce-only.
  -- Even with a supplied opening-margin amount, MARGIN_CALL must reject it.
  v_rejected:=false;
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  BEGIN
    PERFORM public.execute_paper_futures_market_order(
      'abababab-abab-4bab-8bab-abababababab',repeat('1',64),
      'abababab-0000-4000-8000-000000000004',repeat('2',64),
      'NSE_FO|FUT_MARGIN_CALL_GUARD','FUT_MARGIN_CALL_GUARD','NSE','NSE_FO',current_date+5,
      25,5,'SELL','DELIVERY',50,9000,100000,1000,v_now,v_now
    );
  EXCEPTION WHEN SQLSTATE '55000' THEN
    v_rejected:=true;
  END;
  SELECT net_quantity,reserved_margin_paise INTO v_qty,v_margin
    FROM public.paper_futures_positions
   WHERE user_id='abababab-abab-4bab-8bab-abababababab'
     AND instrument_key='NSE_FO|FUT_MARGIN_CALL_GUARD';
  IF NOT v_rejected OR v_qty<>25 OR v_margin<>100000
     OR EXISTS(SELECT 1 FROM public.paper_futures_orders
       WHERE order_id='abababab-0000-4000-8000-000000000004') THEN
    RAISE EXCEPTION 'MARGIN_CALL allowed an exposure-reversing Futures order';
  END IF;

  -- Once the short position is explicitly flattened, the exit is still allowed.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  PERFORM public.execute_paper_futures_market_order(
    'abababab-abab-4bab-8bab-abababababab',repeat('3',64),
    'abababab-0000-4000-8000-000000000005',repeat('4',64),
    'NSE_FO|FUT_MARGIN_CALL_GUARD','FUT_MARGIN_CALL_GUARD','NSE','NSE_FO',current_date+5,
    25,5,'SELL','DELIVERY',25,11000,0,1000,v_now,v_now
  );
  SELECT cash_paise,realized_pnl_paise,reserved_margin_paise
    INTO v_cash,v_realized,v_margin
    FROM public.paper_accounts
   WHERE user_id='abababab-abab-4bab-8bab-abababababab';
  IF EXISTS(SELECT 1 FROM public.paper_futures_positions
       WHERE user_id='abababab-abab-4bab-8bab-abababababab'
         AND instrument_key='NSE_FO|FUT_MARGIN_CALL_GUARD')
     OR v_margin<>0 OR v_realized<>50000 OR v_cash<>100047000 THEN
    RAISE EXCEPTION 'MARGIN_CALL prevented full flatten or account cash/P&L did not reconcile';
  END IF;
END
$futures_margin_call$;
ROLLBACK;
