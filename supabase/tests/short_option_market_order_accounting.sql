-- Disposable SQL accounting proof for isolated Short CE/PE MARKET settlement.
-- Every fixture is rolled back; this does not enable gateway/UI execution.
BEGIN;
INSERT INTO auth.users(id) VALUES ('abababab-abab-4bab-8bab-abababababab')
ON CONFLICT (id) DO NOTHING;
SELECT public.initialize_paper_trading_account('abababab-abab-4bab-8bab-abababababab');

DO $short_option_accounting$
DECLARE
  v_now bigint;
  v_result jsonb;
  v_qty integer;
  v_margin bigint;
  v_avg bigint;
  v_entry_charges bigint;
  v_account_margin bigint;
  v_account_realized bigint;
  v_cash bigint;
  v_order_realized bigint;
  v_order_charges bigint;
  v_position_margin bigint;
  v_rejected boolean;
BEGIN
  -- SELL opens two lots (25 units each), with fresh positive provider margin.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.execute_paper_short_option_market_order(
    'abababab-abab-4bab-8bab-abababababab',repeat('a',64),
    'abababab-0000-4000-8000-000000000001',repeat('b',64),
    'NSE_FO|SHORT_CE_TEST','SHORT_CE_TEST','NSE','NSE_FO','CE',
    current_date+5,25000,25,2,'SELL',10000,200000,1000,v_now,v_now,'D'
  );
  IF (v_result->>'cash_paise')::bigint<>100499000
     OR (v_result->>'reserved_margin_paise')::bigint<>200000
     OR (v_result->>'idempotent_replay')::boolean IS TRUE THEN
    RAISE EXCEPTION 'Short option open accounting mismatch: %',v_result;
  END IF;

  -- Exact retry is idempotent and does not double-credit cash or reserve margin.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.execute_paper_short_option_market_order(
    'abababab-abab-4bab-8bab-abababababab',repeat('a',64),
    'abababab-0000-4000-8000-000000000001',repeat('b',64),
    'NSE_FO|SHORT_CE_TEST','SHORT_CE_TEST','NSE','NSE_FO','CE',
    current_date+5,25000,25,2,'SELL',10000,200000,1000,v_now,v_now,'D'
  );
  IF (v_result->>'idempotent_replay')::boolean IS NOT TRUE
     OR (v_result->>'cash_paise')::bigint<>100499000 THEN
    RAISE EXCEPTION 'Short option duplicate retry was not idempotent';
  END IF;

  -- A reused idempotency key with a different request fingerprint must reject.
  v_rejected:=false;
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  BEGIN
    PERFORM public.execute_paper_short_option_market_order(
      'abababab-abab-4bab-8bab-abababababab',repeat('a',64),
      'abababab-0000-4000-8000-000000000001',repeat('c',64),
      'NSE_FO|SHORT_CE_TEST','SHORT_CE_TEST','NSE','NSE_FO','CE',
      current_date+5,25000,25,2,'SELL',10000,200000,1000,v_now,v_now,'D'
    );
  EXCEPTION WHEN SQLSTATE '23505' THEN v_rejected:=true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Changed short option retry payload was accepted'; END IF;

  -- Partial BUY-to-close releases half the margin and allocates half the entry charges.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.execute_paper_short_option_market_order(
    'abababab-abab-4bab-8bab-abababababab',repeat('d',64),
    'abababab-0000-4000-8000-000000000002',repeat('e',64),
    'NSE_FO|SHORT_CE_TEST','SHORT_CE_TEST','NSE','NSE_FO','CE',
    current_date+5,25000,25,1,'BUY',8000,0,500,v_now,v_now,'D'
  );
  SELECT short_quantity,reserved_margin_paise,average_entry_price_paise,entry_charges_paise,realized_pnl_paise
    INTO v_qty,v_margin,v_avg,v_entry_charges,v_order_realized
    FROM public.paper_short_option_positions
   WHERE user_id='abababab-abab-4bab-8bab-abababababab'
     AND instrument_key='NSE_FO|SHORT_CE_TEST';
  SELECT reserved_margin_paise,realized_pnl_paise,cash_paise
    INTO v_account_margin,v_account_realized,v_cash
    FROM public.paper_accounts
   WHERE user_id='abababab-abab-4bab-8bab-abababababab';
  IF v_qty<>25 OR v_margin<>100000 OR v_avg<>10000 OR v_entry_charges<>500
     OR v_account_margin<>100000 OR v_account_realized<>49000
     OR (v_result->>'order_realized_pnl_paise')::bigint<>49000
     OR v_cash<>100298500 THEN
    RAISE EXCEPTION 'Short option partial close mismatch: qty %, margin %, avg %, entry charges %, account margin %, realized %, cash %',
      v_qty,v_margin,v_avg,v_entry_charges,v_account_margin,v_account_realized,v_cash;
  END IF;

  -- A BUY larger than the remaining short must reject without mutation.
  v_rejected:=false;
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  BEGIN
    PERFORM public.execute_paper_short_option_market_order(
      'abababab-abab-4bab-8bab-abababababab',repeat('f',64),
      'abababab-0000-4000-8000-000000000003',repeat('1',64),
      'NSE_FO|SHORT_CE_TEST','SHORT_CE_TEST','NSE','NSE_FO','CE',
      current_date+5,25000,25,2,'BUY',9000,0,500,v_now,v_now,'D'
    );
  EXCEPTION WHEN SQLSTATE '23514' THEN v_rejected:=true;
  END;
  IF NOT v_rejected
     OR (SELECT short_quantity FROM public.paper_short_option_positions
          WHERE user_id='abababab-abab-4bab-8bab-abababababab'
            AND instrument_key='NSE_FO|SHORT_CE_TEST')<>25
     OR (SELECT cash_paise FROM public.paper_accounts
          WHERE user_id='abababab-abab-4bab-8bab-abababababab')<>100298500 THEN
    RAISE EXCEPTION 'Oversized BUY-to-close mutated the short position or account';
  END IF;

  -- Final close releases the exact residual margin and all remaining entry charges.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.execute_paper_short_option_market_order(
    'abababab-abab-4bab-8bab-abababababab',repeat('2',64),
    'abababab-0000-4000-8000-000000000004',repeat('3',64),
    'NSE_FO|SHORT_CE_TEST','SHORT_CE_TEST','NSE','NSE_FO','CE',
    current_date+5,25000,25,1,'BUY',9000,0,500,v_now,v_now,'D'
  );
  IF EXISTS(SELECT 1 FROM public.paper_short_option_positions
       WHERE user_id='abababab-abab-4bab-8bab-abababababab'
         AND instrument_key='NSE_FO|SHORT_CE_TEST')
     OR (SELECT reserved_margin_paise FROM public.paper_accounts
          WHERE user_id='abababab-abab-4bab-8bab-abababababab')<>0
     OR (SELECT realized_pnl_paise FROM public.paper_accounts
          WHERE user_id='abababab-abab-4bab-8bab-abababababab')<>73000
     OR (SELECT cash_paise FROM public.paper_accounts
          WHERE user_id='abababab-abab-4bab-8bab-abababababab')<>100073000 THEN
    RAISE EXCEPTION 'Short option full close failed to release margin or reconcile P&L/cash';
  END IF;

  -- Opening requires a strictly positive provider margin; rejection is atomic.
  v_rejected:=false;
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  BEGIN
    PERFORM public.execute_paper_short_option_market_order(
      'abababab-abab-4bab-8bab-abababababab',repeat('4',64),
      'abababab-0000-4000-8000-000000000005',repeat('5',64),
      'NSE_FO|SHORT_MARGIN_FAIL','SHORT_MARGIN_FAIL','NSE','NSE_FO','PE',
      current_date+5,25000,25,1,'SELL',10000,0,1000,v_now,v_now,'D'
    );
  EXCEPTION WHEN SQLSTATE '22023' THEN v_rejected:=true;
  END;
  IF NOT v_rejected
     OR EXISTS(SELECT 1 FROM public.paper_short_option_orders WHERE order_id=repeat('4',64))
     OR EXISTS(SELECT 1 FROM public.paper_short_option_positions
       WHERE user_id='abababab-abab-4bab-8bab-abababababab' AND instrument_key='NSE_FO|SHORT_MARGIN_FAIL') THEN
    RAISE EXCEPTION 'Short option without positive provider margin was not rejected atomically';
  END IF;

  -- Reconcile all short-option fills to account cash, realized P&L and margin.
  SELECT coalesce(sum(realized_pnl_paise),0),coalesce(sum(charges_paise),0)
    INTO v_order_realized,v_order_charges
    FROM public.paper_short_option_orders
   WHERE user_id='abababab-abab-4bab-8bab-abababababab' AND status='FILLED';
  SELECT coalesce(sum(reserved_margin_paise),0) INTO v_position_margin
    FROM public.paper_short_option_positions
   WHERE user_id='abababab-abab-4bab-8bab-abababababab';
  SELECT reserved_margin_paise,realized_pnl_paise,cash_paise
    INTO v_account_margin,v_account_realized,v_cash
    FROM public.paper_accounts
   WHERE user_id='abababab-abab-4bab-8bab-abababababab';
  IF v_account_margin<>v_position_margin OR v_account_realized<>v_order_realized
     OR v_cash<>100000000+v_order_realized
     OR v_order_realized<>73000 OR v_order_charges<>2000 THEN
    RAISE EXCEPTION 'Short option sub-ledger reconciliation failed: account margin %, position margin %, account P&L %, order P&L %, cash %, charges %',
      v_account_margin,v_position_margin,v_account_realized,v_order_realized,v_cash,v_order_charges;
  END IF;

  -- Reopen the same CE contract as Intraday after the Delivery position was fully closed.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.execute_paper_short_option_market_order(
    'abababab-abab-4bab-8bab-abababababab',repeat('6',64),
    'abababab-0000-4000-8000-000000000006',repeat('7',64),
    'NSE_FO|SHORT_CE_TEST','SHORT_CE_TEST','NSE','NSE_FO','CE',
    current_date+5,25000,25,1,'SELL',10000,150000,100,v_now,v_now,'I'
  );
  IF (v_result#>>'{order,product}')<>'I'
     OR (SELECT product FROM public.paper_short_option_positions
          WHERE user_id='abababab-abab-4bab-8bab-abababababab'
            AND instrument_key='NSE_FO|SHORT_CE_TEST')<>'I'
     OR (SELECT product FROM public.paper_short_option_orders WHERE order_id=repeat('6',64))<>'I' THEN
    RAISE EXCEPTION 'Intraday product was not persisted on the short position and order';
  END IF;

  -- A different product cannot add to or close the active Intraday position.
  v_rejected:=false;
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  BEGIN
    PERFORM public.execute_paper_short_option_market_order(
      'abababab-abab-4bab-8bab-abababababab',repeat('8',64),
      'abababab-0000-4000-8000-000000000007',repeat('9',64),
      'NSE_FO|SHORT_CE_TEST','SHORT_CE_TEST','NSE','NSE_FO','CE',
      current_date+5,25000,25,1,'BUY',9000,0,100,v_now,v_now,'D'
    );
  EXCEPTION WHEN SQLSTATE '23514' THEN v_rejected:=true;
  END;
  IF NOT v_rejected
     OR EXISTS(SELECT 1 FROM public.paper_short_option_orders WHERE order_id=repeat('8',64))
     OR (SELECT product FROM public.paper_short_option_positions
          WHERE user_id='abababab-abab-4bab-8bab-abababababab'
            AND instrument_key='NSE_FO|SHORT_CE_TEST')<>'I' THEN
    RAISE EXCEPTION 'A Delivery close was accepted against an Intraday short position';
  END IF;

  -- Historical Delivery retry remains replayable and must not relabel the newer Intraday position.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.execute_paper_short_option_market_order(
    'abababab-abab-4bab-8bab-abababababab',repeat('a',64),
    'abababab-0000-4000-8000-000000000001',repeat('b',64),
    'NSE_FO|SHORT_CE_TEST','SHORT_CE_TEST','NSE','NSE_FO','CE',
    current_date+5,25000,25,2,'SELL',10000,200000,1000,v_now,v_now,'D'
  );
  IF (v_result->>'idempotent_replay')::boolean IS NOT TRUE
     OR (v_result#>>'{order,product}')<>'D'
     OR (SELECT product FROM public.paper_short_option_positions
          WHERE user_id='abababab-abab-4bab-8bab-abababababab'
            AND instrument_key='NSE_FO|SHORT_CE_TEST')<>'I' THEN
    RAISE EXCEPTION 'Historical Delivery replay changed or blocked the newer Intraday position';
  END IF;

  -- Close the Intraday position with the matching product.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.execute_paper_short_option_market_order(
    'abababab-abab-4bab-8bab-abababababab',repeat('c',64),
    'abababab-0000-4000-8000-000000000008',repeat('d',64),
    'NSE_FO|SHORT_CE_TEST','SHORT_CE_TEST','NSE','NSE_FO','CE',
    current_date+5,25000,25,1,'BUY',9000,0,100,v_now,v_now,'I'
  );
  IF (v_result#>>'{order,product}')<>'I'
     OR EXISTS(SELECT 1 FROM public.paper_short_option_positions
          WHERE user_id='abababab-abab-4bab-8bab-abababababab'
            AND instrument_key='NSE_FO|SHORT_CE_TEST')
     OR (SELECT product FROM public.paper_short_option_orders WHERE order_id=repeat('c',64))<>'I' THEN
    RAISE EXCEPTION 'Matching Intraday BUY-to-close did not settle the position';
  END IF;
END;
$short_option_accounting$;
ROLLBACK;
