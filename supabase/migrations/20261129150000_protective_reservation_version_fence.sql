-- Draft-only account-version fencing for Equity protective share reservations.
-- Protective create/cancel mutate paper_equity_positions.reserved_quantity, which
-- is included in get_paper_portfolio_snapshot(). Serialize those mutations on the
-- account row and increment the same version used by all other portfolio writers.

CREATE OR REPLACE FUNCTION public.create_paper_equity_protective_order(
  p_order_id uuid,
  p_user_id uuid,
  p_instrument_key text,
  p_product text,
  p_trigger_type text,
  p_trigger_price_paise bigint,
  p_quantity integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_existing public.paper_protective_orders%rowtype;
  v_account public.paper_accounts%rowtype;
  v_position public.paper_equity_positions%rowtype;
  v_direction text;
BEGIN
  IF p_order_id IS NULL OR p_user_id IS NULL OR auth.uid() IS NULL
     OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION USING errcode='42501',message='Authenticated ownership is required';
  END IF;
  IF p_instrument_key IS NULL OR length(p_instrument_key) NOT BETWEEN 1 AND 100
     OR p_product NOT IN ('DELIVERY','INTRADAY')
     OR p_trigger_type NOT IN ('STOP_LOSS','TARGET')
     OR p_trigger_price_paise IS NULL OR p_trigger_price_paise<=0
     OR p_quantity IS NULL OR p_quantity NOT BETWEEN 1 AND 1000000 THEN
    RAISE EXCEPTION USING errcode='22023',message='Invalid equity protective order request';
  END IF;
  v_direction:=CASE WHEN p_trigger_type='STOP_LOSS' THEN 'AT_OR_BELOW' ELSE 'AT_OR_ABOVE' END;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_order_id::text,0));
  SELECT * INTO v_existing FROM public.paper_protective_orders
   WHERE order_id=p_order_id FOR UPDATE;
  IF FOUND THEN
    IF v_existing.user_id IS DISTINCT FROM p_user_id
       OR v_existing.asset_class<>'EQUITY'
       OR v_existing.instrument_key IS DISTINCT FROM p_instrument_key
       OR v_existing.product IS DISTINCT FROM p_product
       OR v_existing.side<>'SELL'
       OR v_existing.trigger_type IS DISTINCT FROM p_trigger_type
       OR v_existing.trigger_direction IS DISTINCT FROM v_direction
       OR v_existing.trigger_price_paise IS DISTINCT FROM p_trigger_price_paise
       OR v_existing.quantity IS DISTINCT FROM p_quantity THEN
      RAISE EXCEPTION USING errcode='23505',message='Protective order ID was reused with different details';
    END IF;
    RETURN jsonb_build_object('order',to_jsonb(v_existing),'idempotent_replay',true);
  END IF;

  -- Match the account-first serialization used by other portfolio writers.
  SELECT * INTO v_account FROM public.paper_accounts
   WHERE user_id=p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='P0002',message='Paper account is not initialized';
  END IF;

  SELECT * INTO v_position FROM public.paper_equity_positions
   WHERE user_id=p_user_id AND instrument_key=p_instrument_key AND product=p_product
   FOR UPDATE;
  IF NOT FOUND OR v_position.quantity-v_position.reserved_quantity<p_quantity THEN
    RAISE EXCEPTION USING errcode='23514',message='Insufficient unreserved shares for protective order';
  END IF;
  UPDATE public.paper_equity_positions
     SET reserved_quantity=reserved_quantity+p_quantity,updated_at=now()
   WHERE user_id=p_user_id AND instrument_key=p_instrument_key AND product=p_product;
  INSERT INTO public.paper_protective_orders(
    order_id,user_id,asset_class,instrument_key,product,side,
    trigger_type,trigger_direction,trigger_price_paise,quantity,status
  ) VALUES (
    p_order_id,p_user_id,'EQUITY',p_instrument_key,p_product,'SELL',
    p_trigger_type,v_direction,p_trigger_price_paise,p_quantity,'ACTIVE'
  ) RETURNING * INTO v_existing;

  UPDATE public.paper_accounts
     SET version=version+1,updated_at=now()
   WHERE user_id=p_user_id;
  RETURN jsonb_build_object('order',to_jsonb(v_existing),'idempotent_replay',false);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_paper_protective_order(
  p_protective_order_id uuid,
  p_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order public.paper_protective_orders%rowtype;
  v_account public.paper_accounts%rowtype;
  v_position public.paper_equity_positions%rowtype;
BEGIN
  IF p_protective_order_id IS NULL OR p_user_id IS NULL OR auth.uid() IS NULL
     OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION USING errcode='42501', message='Authenticated ownership is required';
  END IF;
  SELECT * INTO v_order FROM public.paper_protective_orders
   WHERE order_id=p_protective_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='P0002', message='Protective order not found';
  END IF;
  IF v_order.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION USING errcode='42501', message='Protective order does not belong to the authenticated user';
  END IF;
  IF v_order.status='CANCELLED' THEN
    RETURN jsonb_build_object('status','CANCELLED','idempotent_replay',true);
  END IF;
  IF v_order.status='FILLED' THEN
    RETURN jsonb_build_object('status','FILLED','already_filled',true,'idempotent_replay',false);
  END IF;
  IF v_order.status NOT IN ('ACTIVE','TRIGGERED') THEN
    RETURN jsonb_build_object('status',v_order.status,'cancelled',false,'not_cancellable',true);
  END IF;

  -- Lock order -> account -> position, matching the protective fill RPC order.
  SELECT * INTO v_account FROM public.paper_accounts
   WHERE user_id=v_order.user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING errcode='P0002',message='Paper account is not initialized';
  END IF;
  SELECT * INTO v_position FROM public.paper_equity_positions
   WHERE user_id=v_order.user_id AND instrument_key=v_order.instrument_key
     AND product=v_order.product FOR UPDATE;
  IF NOT FOUND OR v_position.reserved_quantity<v_order.quantity THEN
    RAISE EXCEPTION USING errcode='23514',message='Protective share reservation is inconsistent';
  END IF;
  UPDATE public.paper_equity_positions
     SET reserved_quantity=reserved_quantity-v_order.quantity,updated_at=now()
   WHERE user_id=v_order.user_id AND instrument_key=v_order.instrument_key
     AND product=v_order.product;
  UPDATE public.paper_protective_orders
     SET status='CANCELLED',cancelled_at=now(),updated_at=now()
   WHERE order_id=p_protective_order_id;
  UPDATE public.paper_accounts
     SET version=version+1,updated_at=now()
   WHERE user_id=v_order.user_id;
  RETURN jsonb_build_object('status','CANCELLED','cancelled',true,'idempotent_replay',false);
END;
$$;

-- CREATE OR REPLACE preserves the existing authenticated EXECUTE grants. Reassert
-- the intended boundary so future ACL drift cannot expose these owner-scoped RPCs.
REVOKE ALL ON FUNCTION public.create_paper_equity_protective_order(uuid,uuid,text,text,text,bigint,integer)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_paper_equity_protective_order(uuid,uuid,text,text,text,bigint,integer)
  TO authenticated;
REVOKE ALL ON FUNCTION public.cancel_paper_protective_order(uuid,uuid)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_paper_protective_order(uuid,uuid)
  TO authenticated;

COMMENT ON FUNCTION public.create_paper_equity_protective_order(uuid,uuid,text,text,text,bigint,integer) IS
  'Creates an Equity protective exit and reserves shares atomically; increments paper_accounts.version for portfolio snapshot fencing.';
COMMENT ON FUNCTION public.cancel_paper_protective_order(uuid,uuid) IS
  'Cancels an Equity protective exit and releases reserved shares atomically; increments paper_accounts.version for portfolio snapshot fencing.';
