-- Bind a Short Options contract position to one Upstox margin product.
-- Existing ledger rows predate product persistence and are conservatively classified as Delivery.
alter table public.paper_short_option_positions
  add column if not exists product text not null default 'D';
alter table public.paper_short_option_orders
  add column if not exists product text not null default 'D';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.paper_short_option_positions'::regclass
      and conname='paper_short_option_positions_product_check'
  ) then
    alter table public.paper_short_option_positions
      add constraint paper_short_option_positions_product_check check (product in ('I','D'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.paper_short_option_orders'::regclass
      and conname='paper_short_option_orders_product_check'
  ) then
    alter table public.paper_short_option_orders
      add constraint paper_short_option_orders_product_check check (product in ('I','D'));
  end if;
end;
$$;

-- Keep the existing settlement implementation as the single cash/margin authority.
-- This wrapper serializes Product validation with the account-first ledger lock,
-- then atomically binds the resulting order and open position to the selected product.
create or replace function public.execute_paper_short_option_market_order(
  p_user_id uuid,
  p_order_id text,
  p_idempotency_key uuid,
  p_request_fingerprint text,
  p_instrument_key text,
  p_trading_symbol text,
  p_exchange text,
  p_segment text,
  p_instrument_type text,
  p_expiry date,
  p_strike_price numeric,
  p_lot_size integer,
  p_lots integer,
  p_side text,
  p_execution_price_paise bigint,
  p_open_margin_paise bigint,
  p_charges_paise bigint,
  p_quote_timestamp_ms bigint,
  p_now_ms bigint,
  p_product text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_position_product text;
  v_order_product text;
  v_has_position boolean := false;
  v_has_order boolean := false;
  v_result jsonb;
begin
  if p_product is null or p_product not in ('I','D') then
    raise exception 'Short option product must be Intraday (I) or Delivery (D).' using errcode='22023';
  end if;

  -- Match the underlying settlement RPC lock order to prevent Product races.
  perform 1 from public.paper_accounts where user_id=p_user_id for update;
  if not found then
    raise exception 'Paper Trading account is not initialized.' using errcode='P0002';
  end if;

  -- A completed idempotent replay is historical: validate its own Product
  -- before consulting today's open position, which may have since changed.
  select product into v_order_product
    from public.paper_short_option_orders
   where user_id=p_user_id and idempotency_key=p_idempotency_key
   for update;
  v_has_order:=found;
  if v_has_order and v_order_product<>p_product then
    raise exception 'Short option idempotency key was reused with a different Product.' using errcode='23505';
  end if;

  if not v_has_order then
    select product into v_position_product
      from public.paper_short_option_positions
     where user_id=p_user_id and instrument_key=p_instrument_key
     for update;
    v_has_position:=found;
    if v_has_position and v_position_product<>p_product then
      raise exception 'Short option contract is already open with a different Product. Close it using the original Product first.' using errcode='23514';
    end if;
  end if;

  v_result:=public.execute_paper_short_option_market_order(
    p_user_id,p_order_id,p_idempotency_key,p_request_fingerprint,
    p_instrument_key,p_trading_symbol,p_exchange,p_segment,p_instrument_type,
    p_expiry,p_strike_price,p_lot_size,p_lots,p_side,
    p_execution_price_paise,p_open_margin_paise,p_charges_paise,
    p_quote_timestamp_ms,p_now_ms
  );

  if not v_has_order then
    update public.paper_short_option_positions
       set product=p_product
     where user_id=p_user_id and instrument_key=p_instrument_key;
  end if;
  update public.paper_short_option_orders
     set product=p_product
   where user_id=p_user_id and idempotency_key=p_idempotency_key;

  return jsonb_set(v_result,'{order,product}',to_jsonb(p_product),true);
end;
$$;

revoke all on function public.execute_paper_short_option_market_order(
  uuid,text,uuid,text,text,text,text,text,text,date,numeric,integer,integer,text,bigint,bigint,bigint,bigint,bigint,text
) from public,anon,authenticated;
grant execute on function public.execute_paper_short_option_market_order(
  uuid,text,uuid,text,text,text,text,text,text,date,numeric,integer,integer,text,bigint,bigint,bigint,bigint,bigint,text
) to service_role;
