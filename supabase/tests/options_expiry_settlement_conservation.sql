-- Disposable PostgreSQL regression for NSE cash-settled index Options expiry.
-- Positions are opened through the ordinary paper MARKET RPC, then their projected
-- expiry is moved back in this isolated fixture to exercise the past-expiry branch.
-- All rows are rolled back. No hosted DB or broker orders are used.
BEGIN;
INSERT INTO auth.users(id) VALUES ('e1e1e1e1-e1e1-41e1-81e1-e1e1e1e1e1e1')
ON CONFLICT (id) DO NOTHING;
SELECT public.initialize_paper_trading_account('e1e1e1e1-e1e1-41e1-81e1-e1e1e1e1e1');

DO $option_expiry_settlement_conservation$
DECLARE
  v_user uuid:='e1e1e1e1-e1e1-41e1-81e1-e1e1e1e1e1';
  v_expiry date:=current_date-1;
  v_now bigint;
  v_settlement_timestamp bigint;
  v_verified bigint;
  v_source text:='https://www.nseindia.com/reports/fixture-index-settlement';
  v_ce_content text:='{"fixture":"CE index expiry settlement","case":"intrinsic-and-stt-rounding"}';
  v_pe_content text:='{"fixture":"PE index expiry settlement","case":"zero-intrinsic"}';
  v_ce_hash text;
  v_pe_hash text;
  v_ce_id text;
  v_pe_id text;
  v_ce_basis bigint;
  v_pe_basis bigint;
  v_cash_before bigint;
  v_realized_before bigint;
  v_cash_after bigint;
  v_realized_after bigint;
  v_result jsonb;
  v_rejected boolean;
BEGIN
  -- Open one CE and one PE using the production paper-order path.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  PERFORM public.execute_paper_long_option_order(
    v_user,repeat('a',64),'e1e1e1e1-0000-4000-8000-000000000001',repeat('1',64),
    'NSE_FO|EXPIRY_CE_FIXTURE','EXPIRY_CE_FIXTURE','NSE','NSE_FO','CE',
    current_date+5,22000,25,5,1,'BUY',1000,v_now,v_now
  );
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  PERFORM public.execute_paper_long_option_order(
    v_user,repeat('b',64),'e1e1e1e1-0000-4000-8000-000000000002',repeat('2',64),
    'NSE_FO|EXPIRY_PE_FIXTURE','EXPIRY_PE_FIXTURE','NSE','NSE_FO','PE',
    current_date+5,22000,25,5,1,'BUY',1000,v_now,v_now
  );

  -- Move only the disposable projection to a completed historical expiry.
  UPDATE public.paper_derivative_positions SET expiry=v_expiry
   WHERE user_id=v_user
     AND instrument_key IN ('NSE_FO|EXPIRY_CE_FIXTURE','NSE_FO|EXPIRY_PE_FIXTURE');
  IF (SELECT count(*) FROM public.paper_derivative_positions
       WHERE user_id=v_user AND expiry=v_expiry
         AND instrument_key IN ('NSE_FO|EXPIRY_CE_FIXTURE','NSE_FO|EXPIRY_PE_FIXTURE'))<>2 THEN
    RAISE EXCEPTION 'Expiry fixture positions were not prepared';
  END IF;

  SELECT cost_basis_paise INTO v_ce_basis FROM public.paper_derivative_positions
   WHERE user_id=v_user AND instrument_key='NSE_FO|EXPIRY_CE_FIXTURE';
  SELECT cost_basis_paise INTO v_pe_basis FROM public.paper_derivative_positions
   WHERE user_id=v_user AND instrument_key='NSE_FO|EXPIRY_PE_FIXTURE';
  SELECT cash_paise,realized_pnl_paise INTO v_cash_before,v_realized_before
   FROM public.paper_accounts WHERE user_id=v_user;

  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_verified:=v_now;
  v_settlement_timestamp:=floor(extract(epoch from
    ((v_expiry::timestamp+time '16:00') at time zone 'Asia/Kolkata'))*1000)::bigint;
  v_ce_hash:=encode(extensions.digest(convert_to(v_ce_content,'UTF8'),'sha256'),'hex');
  v_pe_hash:=encode(extensions.digest(convert_to(v_pe_content,'UTF8'),'sha256'),'hex');
  v_ce_id:=encode(extensions.digest(convert_to('CE|EXPIRY_CE_FIXTURE|'||v_expiry::text,'UTF8'),'sha256'),'hex');
  v_pe_id:=encode(extensions.digest(convert_to('PE|EXPIRY_PE_FIXTURE|'||v_expiry::text,'UTF8'),'sha256'),'hex');

  -- CE intrinsic = 23,335 - 22,000 = 1,335 paise; 25 units => 33,375 paise.
  -- STT = 0.15% = 50.0625 paise, rounded to the nearest rupee => 100 paise.
  v_result:=public.settle_paper_long_index_option_expiry(
    v_user,v_ce_id,'NSE_FO|EXPIRY_CE_FIXTURE','EXPIRY_CE_FIXTURE',
    'CE','INDEX','CASH_SETTLED',v_expiry,22000,23335,
    v_source,v_ce_content,v_ce_hash,v_settlement_timestamp,v_verified,v_now
  );
  IF (v_result->>'gross_payout_paise')::bigint<>33375
     OR (v_result->>'exercise_stt_paise')::bigint<>100
     OR (v_result->>'net_payout_paise')::bigint<>33275
     OR (v_result->>'realized_pnl_paise')::bigint<>33275-v_ce_basis THEN
    RAISE EXCEPTION 'CE expiry intrinsic payout/STT/P&L mismatch: %',v_result;
  END IF;

  SELECT cash_paise,realized_pnl_paise INTO v_cash_after,v_realized_after
   FROM public.paper_accounts WHERE user_id=v_user;
  IF v_cash_after<>v_cash_before+33275
     OR v_realized_after<>v_realized_before+33275-v_ce_basis
     OR EXISTS(SELECT 1 FROM public.paper_derivative_positions
       WHERE user_id=v_user AND instrument_key='NSE_FO|EXPIRY_CE_FIXTURE') THEN
    RAISE EXCEPTION 'CE expiry did not atomically credit net payout, realize P&L and remove position';
  END IF;

  -- Exact settlement replay returns the immutable receipt without a second credit.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.settle_paper_long_index_option_expiry(
    v_user,v_ce_id,'NSE_FO|EXPIRY_CE_FIXTURE','EXPIRY_CE_FIXTURE',
    'CE','INDEX','CASH_SETTLED',v_expiry,22000,23335,
    v_source,v_ce_content,v_ce_hash,v_settlement_timestamp,v_verified,v_now
  );
  IF (v_result->>'idempotent_replay')::boolean IS NOT TRUE
     OR (SELECT cash_paise FROM public.paper_accounts WHERE user_id=v_user)<>v_cash_after THEN
    RAISE EXCEPTION 'CE expiry replay credited cash more than once';
  END IF;

  -- Reusing the same settlement identity with a changed settlement price is rejected.
  v_rejected:=false;
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  BEGIN
    PERFORM public.settle_paper_long_index_option_expiry(
      v_user,v_ce_id,'NSE_FO|EXPIRY_CE_FIXTURE','EXPIRY_CE_FIXTURE',
      'CE','INDEX','CASH_SETTLED',v_expiry,22000,23340,
      v_source,v_ce_content,v_ce_hash,v_settlement_timestamp,v_verified,v_now
    );
  EXCEPTION WHEN SQLSTATE '23505' THEN v_rejected:=true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'Changed CE settlement replay was accepted'; END IF;

  -- PE settlement below strike has zero intrinsic: no payout and no exercise STT.
  v_now:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_result:=public.settle_paper_long_index_option_expiry(
    v_user,v_pe_id,'NSE_FO|EXPIRY_PE_FIXTURE','EXPIRY_PE_FIXTURE',
    'PE','INDEX','CASH_SETTLED',v_expiry,22000,23000,
    v_source,v_pe_content,v_pe_hash,v_settlement_timestamp,v_verified,v_now
  );
  IF (v_result->>'gross_payout_paise')::bigint<>0
     OR (v_result->>'exercise_stt_paise')::bigint<>0
     OR (v_result->>'net_payout_paise')::bigint<>0
     OR (v_result->>'realized_pnl_paise')::bigint<>-v_pe_basis THEN
    RAISE EXCEPTION 'Zero-intrinsic PE expiry mismatch: %',v_result;
  END IF;
  SELECT cash_paise,realized_pnl_paise INTO v_cash_after,v_realized_after
   FROM public.paper_accounts WHERE user_id=v_user;
  IF v_cash_after<>(SELECT cash_paise FROM public.paper_accounts WHERE user_id=v_user)
     OR v_realized_after<>v_realized_before+33275-v_ce_basis-v_pe_basis
     OR EXISTS(SELECT 1 FROM public.paper_derivative_positions
       WHERE user_id=v_user AND instrument_key='NSE_FO|EXPIRY_PE_FIXTURE') THEN
    RAISE EXCEPTION 'Zero-intrinsic PE settlement did not remove position or conserve realized P&L';
  END IF;

  IF (SELECT count(*) FROM public.paper_option_expiry_settlements
       WHERE user_id=v_user AND expiry=v_expiry)<>2 THEN
    RAISE EXCEPTION 'CE/PE expiry receipts were not both persisted exactly once';
  END IF;
END
$option_expiry_settlement_conservation$;
ROLLBACK;
