-- DRAFT ONLY. Separate short CE/PE MARKET ledger and atomic paper settlement.
-- No gateway route, UI, LIMIT worker, protective worker, or production activation is enabled.
-- Margin is supplied only by the trusted server after a fresh broker quote/margin lookup.
create table if not exists public.paper_short_option_positions (
  user_id uuid not null references auth.users(id) on delete cascade,
  instrument_key text not null check (length(instrument_key) between 1 and 100),
  trading_symbol text not null check (length(trading_symbol) between 1 and 100),
  exchange text not null check (exchange in ('NSE','BSE')),
  segment text not null check (segment in ('NSE_FO','BSE_FO')),
  instrument_type text not null check (instrument_type in ('CE','PE')),
  expiry date not null,
  strike_price numeric not null check (strike_price > 0 and strike_price::text not in ('NaN','Infinity','-Infinity')),
  lot_size integer not null check (lot_size between 1 and 1000000),
  short_quantity integer not null check (short_quantity between 1 and 1000000),
  average_entry_price_paise bigint not null check (average_entry_price_paise > 0),
  entry_charges_paise bigint not null check (entry_charges_paise >= 0),
  reserved_margin_paise bigint not null check (reserved_margin_paise > 0),
  realized_pnl_paise bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id,instrument_key),
  constraint paper_short_option_quantity_lot_multiple check (short_quantity % lot_size = 0)
);

create table if not exists public.paper_short_option_orders (
  order_id text primary key check (order_id ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key uuid not null,
  request_fingerprint text not null check (request_fingerprint ~ '^[a-f0-9]{64}$'),
  instrument_key text not null,
  trading_symbol text not null,
  exchange text not null check (exchange in ('NSE','BSE')),
  segment text not null check (segment in ('NSE_FO','BSE_FO')),
  instrument_type text not null check (instrument_type in ('CE','PE')),
  expiry date not null,
  strike_price numeric not null check (strike_price > 0 and strike_price::text not in ('NaN','Infinity','-Infinity')),
  side text not null check (side in ('SELL','BUY')),
  quantity integer not null check (quantity between 1 and 1000000),
  lots integer not null check (lots > 0),
  lot_size integer not null check (lot_size > 0),
  execution_price_paise bigint not null check (execution_price_paise > 0),
  gross_paise bigint not null check (gross_paise > 0),
  charges_paise bigint not null check (charges_paise >= 0),
  cash_delta_paise bigint not null,
  margin_added_paise bigint not null default 0 check (margin_added_paise >= 0),
  margin_released_paise bigint not null default 0 check (margin_released_paise >= 0),
  realized_pnl_paise bigint not null default 0,
  quote_timestamp_ms bigint not null check (quote_timestamp_ms > 0),
  quote_age_ms bigint not null check (quote_age_ms >= 0),
  status text not null default 'FILLED' check (status in ('FILLED','REJECTED')),
  simulation_only boolean not null default true check (simulation_only is true),
  created_at timestamptz not null default now(),
  constraint paper_short_option_order_lot_multiple check (quantity % lot_size = 0)
);
create unique index if not exists paper_short_option_orders_user_idempotency_uidx
  on public.paper_short_option_orders(user_id,idempotency_key);
create index if not exists paper_short_option_positions_user_idx
  on public.paper_short_option_positions(user_id);
create index if not exists paper_short_option_orders_user_created_idx
  on public.paper_short_option_orders(user_id,created_at desc,order_id desc);

alter table public.paper_short_option_positions enable row level security;
alter table public.paper_short_option_orders enable row level security;
drop policy if exists paper_short_option_positions_select_own on public.paper_short_option_positions;
create policy paper_short_option_positions_select_own on public.paper_short_option_positions
  for select to authenticated using (user_id=auth.uid());
drop policy if exists paper_short_option_orders_select_own on public.paper_short_option_orders;
create policy paper_short_option_orders_select_own on public.paper_short_option_orders
  for select to authenticated using (user_id=auth.uid());
revoke all on public.paper_short_option_positions,public.paper_short_option_orders from public,anon,authenticated;
grant select on public.paper_short_option_positions,public.paper_short_option_orders to authenticated;
grant select,insert,update,delete on public.paper_short_option_positions to service_role;
grant select,insert on public.paper_short_option_orders to service_role;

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
  p_now_ms bigint
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account public.paper_accounts%rowtype;
  v_existing public.paper_short_option_orders%rowtype;
  v_position public.paper_short_option_positions%rowtype;
  v_has_position boolean := false;
  v_quantity bigint;
  v_gross bigint;
  v_gross_numeric numeric;
  v_realized_numeric numeric := 0;
  v_server_now_ms bigint;
  v_quote_age bigint;
  v_expiry_cutoff_ms numeric;
  v_old_qty bigint := 0;
  v_new_qty bigint;
  v_old_margin bigint := 0;
  v_old_entry_charges bigint := 0;
  v_entry_charges bigint := 0;
  v_entry_charges_released bigint := 0;
  v_margin_add bigint := 0;
  v_margin_release bigint := 0;
  v_new_margin bigint;
  v_new_account_margin bigint;
  v_new_average bigint;
  v_realized bigint := 0;
  v_cash_delta bigint;
  v_new_cash bigint;
  v_order jsonb;
begin
  if p_user_id is null or p_order_id is null or p_order_id !~ '^[a-f0-9]{64}$'
     or p_idempotency_key is null
     or p_request_fingerprint is null or p_request_fingerprint !~ '^[a-f0-9]{64}$'
     or p_instrument_key is null or length(p_instrument_key) not between 1 and 100
     or p_trading_symbol is null or length(p_trading_symbol) not between 1 and 100
     or p_exchange is null or p_exchange not in ('NSE','BSE')
     or p_segment is null or p_segment not in ('NSE_FO','BSE_FO')
     or (p_exchange='NSE' and p_segment<>'NSE_FO')
     or (p_exchange='BSE' and p_segment<>'BSE_FO')
     or p_instrument_type is null or p_instrument_type not in ('CE','PE')
     or p_expiry is null or p_strike_price is null
     or p_strike_price::text in ('NaN','Infinity','-Infinity') or p_strike_price<=0
     or p_lot_size is null or p_lot_size not between 1 and 1000000
     or p_lots is null or p_lots not between 1 and 10000
     or p_side is null or p_side not in ('SELL','BUY')
     or p_execution_price_paise is null or p_execution_price_paise<=0
     or p_execution_price_paise>9007199254740991
     or p_open_margin_paise is null or p_open_margin_paise<0
     or p_charges_paise is null or p_charges_paise<0 or p_charges_paise>9007199254740991
     or p_quote_timestamp_ms is null or p_now_ms is null
     or p_quote_timestamp_ms<=0 or p_now_ms<=0
  then raise exception 'Invalid or unsupported short option order input.' using errcode='22023'; end if;

  v_quantity:=p_lots::bigint*p_lot_size::bigint;
  if v_quantity not between 1 and 1000000 then
    raise exception 'Short option quantity exceeds supported limits.' using errcode='22003';
  end if;
  v_gross_numeric:=p_execution_price_paise::numeric*v_quantity::numeric;
  if v_gross_numeric<=0 or v_gross_numeric>9007199254740991 then
    raise exception 'Short option turnover exceeds safe calculation limits.' using errcode='22003';
  end if;
  v_gross:=v_gross_numeric::bigint;

  v_server_now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if abs(v_server_now_ms-p_now_ms)>2000 then
    raise exception 'Short option quote clock is not current.' using errcode='22023';
  end if;
  v_quote_age:=v_server_now_ms-p_quote_timestamp_ms;
  if not public._paper_quote_age_is_fresh(p_quote_timestamp_ms,v_server_now_ms) then
    raise exception 'A matching fresh provider quote is required.' using errcode='22023';
  end if;
  v_expiry_cutoff_ms:=extract(epoch from ((p_expiry + time '15:30') at time zone 'Asia/Kolkata'))*1000;
  if v_server_now_ms>v_expiry_cutoff_ms then
    raise exception 'Expired option contracts cannot be traded.' using errcode='22023';
  end if;

  -- One account-first lock serializes this ledger with Long Options and Futures cash/margin.
  select * into v_account from public.paper_accounts where user_id=p_user_id for update;
  if not found then raise exception 'Paper Trading account is not initialized.' using errcode='P0002'; end if;
  if v_account.cash_paise<0 or v_account.reserved_cash_paise<0
     or v_account.reserved_margin_paise<0
     or v_account.reserved_cash_paise+v_account.reserved_margin_paise>v_account.cash_paise
     or v_account.version<1 or v_account.version>=9007199254740991 then
    raise exception 'Paper account contains invalid or unsupported balance data.' using errcode='23514';
  end if;

  select * into v_existing from public.paper_short_option_orders
   where user_id=p_user_id and idempotency_key=p_idempotency_key for update;
  if found then
    if v_existing.order_id<>p_order_id or v_existing.request_fingerprint<>p_request_fingerprint then
      raise exception 'Short option idempotency key was reused with different order details.' using errcode='23505';
    end if;
    return jsonb_build_object('order',to_jsonb(v_existing),'cash_paise',v_account.cash_paise,
      'reserved_margin_paise',v_account.reserved_margin_paise,
      'realized_pnl_paise',v_existing.realized_pnl_paise,'idempotent_replay',true,'simulation_only',true);
  end if;

  -- Do not split one contract across the existing long ledger and this short ledger.
  if exists (
    select 1 from public.paper_derivative_positions
     where user_id=p_user_id and instrument_key=p_instrument_key and net_quantity>0
  ) then
    raise exception 'Close the existing Long Options position before opening a Short Options position in this contract.' using errcode='23514';
  end if;

  select * into v_position from public.paper_short_option_positions
   where user_id=p_user_id and instrument_key=p_instrument_key for update;
  v_has_position:=found;
  if v_has_position then
    if v_position.exchange<>p_exchange or v_position.segment<>p_segment
       or v_position.instrument_type<>p_instrument_type or v_position.expiry<>p_expiry
       or v_position.strike_price<>p_strike_price or v_position.lot_size<>p_lot_size
       or v_position.short_quantity<1 or v_position.average_entry_price_paise<1
       or v_position.reserved_margin_paise<1 then
      raise exception 'Stored short option contract metadata or reservation is invalid.' using errcode='23514';
    end if;
    v_old_qty:=v_position.short_quantity;
    v_old_margin:=v_position.reserved_margin_paise;
    v_old_entry_charges:=v_position.entry_charges_paise;
  end if;

  if p_side='SELL' then
    -- SELL always opens/increases a separate short; it never consumes Long Options quantity.
    if p_open_margin_paise<=0 then
      raise exception 'A fresh positive broker margin requirement is required to open short options.' using errcode='22023';
    end if;
    v_margin_add:=p_open_margin_paise;
    v_new_qty:=v_old_qty+v_quantity;
    if v_new_qty>1000000 then raise exception 'Short option position exceeds quantity limits.' using errcode='22003'; end if;
    v_new_average:=floor((v_old_qty::numeric*coalesce(v_position.average_entry_price_paise,0)
      +v_quantity::numeric*p_execution_price_paise)/v_new_qty+0.5)::bigint;
    v_new_margin:=v_old_margin+v_margin_add;
    v_entry_charges:=v_old_entry_charges+p_charges_paise;
    v_cash_delta:=v_gross-p_charges_paise;
  else
    -- BUY only closes existing short exposure; no accidental long/reversal.
    if not v_has_position or v_quantity>v_old_qty then
      raise exception 'BUY-to-close quantity exceeds the existing short CE/PE position.' using errcode='23514';
    end if;
    v_margin_release:=case when v_quantity=v_old_qty then v_old_margin
      else floor(v_old_margin::numeric*v_quantity::numeric/v_old_qty::numeric)::bigint end;
    v_new_qty:=v_old_qty-v_quantity;
    v_new_margin:=v_old_margin-v_margin_release;
    v_new_average:=coalesce(v_position.average_entry_price_paise,0);
    v_entry_charges_released:=case when v_quantity=v_old_qty then v_old_entry_charges
      else floor(v_old_entry_charges::numeric*v_quantity::numeric/v_old_qty::numeric)::bigint end;
    v_entry_charges:=v_old_entry_charges-v_entry_charges_released;
    v_realized_numeric:=(v_new_average::numeric-p_execution_price_paise::numeric)*v_quantity::numeric
      -v_entry_charges_released::numeric-p_charges_paise::numeric;
    if abs(v_realized_numeric)>9007199254740991 then
      raise exception 'Short option realized P&L exceeds safe calculation limits.' using errcode='22003';
    end if;
    v_realized:=v_realized_numeric::bigint;
    v_cash_delta:=-(v_gross+p_charges_paise);
  end if;

  if v_new_margin<0 or v_account.reserved_margin_paise<v_margin_release then
    raise exception 'Short option margin reservation state is invalid.' using errcode='23514';
  end if;
  v_new_account_margin:=v_account.reserved_margin_paise-v_margin_release+v_margin_add;
  v_new_cash:=v_account.cash_paise+v_cash_delta;
  if abs(v_new_cash::numeric)>9007199254740991
     or v_new_cash<v_account.reserved_cash_paise+v_new_account_margin then
    raise exception 'Insufficient available virtual cash for short option margin and charges.' using errcode='23514';
  end if;
  if abs(v_realized::numeric)>9007199254740991 then
    raise exception 'Short option realized P&L exceeds safe calculation limits.' using errcode='22003';
  end if;

  if v_new_qty=0 then
    delete from public.paper_short_option_positions where user_id=p_user_id and instrument_key=p_instrument_key;
  else
    insert into public.paper_short_option_positions(
      user_id,instrument_key,trading_symbol,exchange,segment,instrument_type,expiry,
      strike_price,lot_size,short_quantity,average_entry_price_paise,entry_charges_paise,reserved_margin_paise,realized_pnl_paise,updated_at
    ) values (
      p_user_id,p_instrument_key,p_trading_symbol,p_exchange,p_segment,p_instrument_type,p_expiry,
      p_strike_price,p_lot_size,v_new_qty,v_new_average,v_entry_charges,v_new_margin,v_realized,now()
    )
    on conflict(user_id,instrument_key) do update set
      trading_symbol=excluded.trading_symbol,short_quantity=excluded.short_quantity,
      average_entry_price_paise=excluded.average_entry_price_paise,
      entry_charges_paise=excluded.entry_charges_paise,
      reserved_margin_paise=excluded.reserved_margin_paise,
      realized_pnl_paise=public.paper_short_option_positions.realized_pnl_paise+excluded.realized_pnl_paise,
      updated_at=now();
  end if;

  update public.paper_accounts set cash_paise=v_new_cash,
    reserved_margin_paise=v_new_account_margin,
    realized_pnl_paise=realized_pnl_paise+v_realized,
    version=version+1,updated_at=now() where user_id=p_user_id;

  insert into public.paper_short_option_orders(
    order_id,user_id,idempotency_key,request_fingerprint,instrument_key,trading_symbol,
    exchange,segment,instrument_type,expiry,strike_price,side,quantity,lots,lot_size,
    execution_price_paise,gross_paise,charges_paise,cash_delta_paise,
    margin_added_paise,margin_released_paise,realized_pnl_paise,quote_timestamp_ms,quote_age_ms,status,simulation_only
  ) values (
    p_order_id,p_user_id,p_idempotency_key,p_request_fingerprint,p_instrument_key,p_trading_symbol,
    p_exchange,p_segment,p_instrument_type,p_expiry,p_strike_price,p_side,v_quantity,p_lots,p_lot_size,
    p_execution_price_paise,v_gross,p_charges_paise,v_cash_delta,
    v_margin_add,v_margin_release,v_realized,p_quote_timestamp_ms,v_quote_age,'FILLED',true
  ) returning to_jsonb(paper_short_option_orders.*) into v_order;

  return jsonb_build_object('order',v_order,'cash_paise',v_new_cash,
    'reserved_margin_paise',v_new_account_margin,'order_realized_pnl_paise',v_realized,
    'idempotent_replay',false,'simulation_only',true);
end;
$$;

revoke all on function public.execute_paper_short_option_market_order(
  uuid,text,uuid,text,text,text,text,text,text,date,numeric,integer,integer,text,bigint,bigint,bigint,bigint,bigint
) from public,anon,authenticated;
grant execute on function public.execute_paper_short_option_market_order(
  uuid,text,uuid,text,text,text,text,text,text,date,numeric,integer,integer,text,bigint,bigint,bigint,bigint,bigint
) to service_role;
