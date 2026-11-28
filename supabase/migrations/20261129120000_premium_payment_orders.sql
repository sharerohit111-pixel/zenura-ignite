-- DRAFT ONLY. Do not apply to hosted Supabase without explicit release approval.
-- One-time Premium payments. Razorpay TEST mode only; no recurring mandate or live checkout.
create table if not exists public.premium_payment_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_key text not null check (plan_key in ('month_1','month_3','month_6','year_1')),
  amount_paise integer not null check (amount_paise in (9900,19900,39900,79900)),
  duration_days integer not null check (duration_days in (30,90,180,365)),
  currency text not null default 'INR' check (currency='INR'),
  provider text not null default 'razorpay' check (provider='razorpay'),
  provider_order_id text unique,
  provider_payment_id text unique,
  refunded_amount_paise integer not null default 0 check (refunded_amount_paise >= 0 and refunded_amount_paise <= amount_paise),
  provider_payload_sha256 text check (provider_payload_sha256 is null or provider_payload_sha256 ~ '^[a-f0-9]{64}$'),
  idempotency_key text not null check (length(idempotency_key) between 16 and 100),
  status text not null default 'pending' check (status in ('pending','creating','created','paid','failed','cancelled','partially_refunded','refunded')),
  checkout_signature_verified boolean not null default false,
  checkout_verified_at timestamptz,
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paid_at timestamptz,
  constraint premium_payment_plan_amount_check check (
    (plan_key='month_1' and amount_paise=9900 and duration_days=30) or
    (plan_key='month_3' and amount_paise=19900 and duration_days=90) or
    (plan_key='month_6' and amount_paise=39900 and duration_days=180) or
    (plan_key='year_1' and amount_paise=79900 and duration_days=365)
  ),
  unique(user_id,idempotency_key)
);
create index if not exists premium_payment_orders_user_recent_idx on public.premium_payment_orders(user_id,created_at desc);

create table if not exists public.premium_payment_events (
  event_id text primary key check (length(event_id) between 1 and 200),
  provider text not null default 'razorpay' check (provider='razorpay'),
  event_type text not null,
  payload_sha256 text not null check (payload_sha256 ~ '^[a-f0-9]{64}$'),
  order_id uuid references public.premium_payment_orders(id) on delete set null,
  processing_status text not null check (processing_status in ('processed','ignored','rejected')),
  received_at timestamptz not null default now(),
  processed_at timestamptz not null default now()
);

alter table public.premium_payment_orders enable row level security;
alter table public.premium_payment_orders force row level security;
alter table public.premium_payment_events enable row level security;
alter table public.premium_payment_events force row level security;
revoke all on public.premium_payment_orders from anon,authenticated;
revoke all on public.premium_payment_events from anon,authenticated;
grant select,insert,update,delete on public.premium_payment_orders to service_role;
grant select,insert,update,delete on public.premium_payment_events to service_role;

create or replace function public.create_premium_payment_order(p_user_id uuid,p_plan_key text,p_idempotency_key text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_plan record; v_order public.premium_payment_orders; v_claimed boolean:=false;
begin
  if p_user_id is null or p_idempotency_key !~ '^[A-Za-z0-9_-]{16,100}$' then raise exception 'invalid order request'; end if;
  select * into v_plan from (values
    ('month_1',9900,30),('month_3',19900,90),('month_6',39900,180),('year_1',79900,365)
  ) as plans(plan_key,amount_paise,duration_days) where plans.plan_key=p_plan_key;
  if not found then raise exception 'invalid Premium plan'; end if;
  insert into public.premium_payment_orders(user_id,plan_key,amount_paise,duration_days,idempotency_key)
  values(p_user_id,v_plan.plan_key,v_plan.amount_paise,v_plan.duration_days,p_idempotency_key)
  on conflict(user_id,idempotency_key) do nothing;
  select * into v_order from public.premium_payment_orders where user_id=p_user_id and idempotency_key=p_idempotency_key for update;
  if v_order.plan_key<>p_plan_key then raise exception 'idempotency key reused for a different plan'; end if;
  if v_order.status='paid' then raise exception 'order already paid'; end if;
  if v_order.status in ('failed','cancelled','refunded','partially_refunded') then raise exception 'order is no longer payable'; end if;
  if v_order.status='pending' and v_order.provider_order_id is null then
    update public.premium_payment_orders set status='creating',updated_at=now() where id=v_order.id returning * into v_order;
    v_claimed:=true;
  end if;
  return jsonb_build_object('order',to_jsonb(v_order),'creationClaimed',v_claimed);
end $$;

create or replace function public.attach_premium_payment_provider_order(p_order_id uuid,p_user_id uuid,p_provider_order_id text,p_provider_payload_hash text)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if p_provider_order_id is null or p_provider_order_id !~ '^order_[A-Za-z0-9]+$' or p_provider_payload_hash !~ '^[a-f0-9]{64}$' then return false; end if;
  update public.premium_payment_orders set provider_order_id=p_provider_order_id,provider_payload_sha256=p_provider_payload_hash,status='created',updated_at=now()
  where id=p_order_id and user_id=p_user_id and status='creating' and provider_order_id is null;
  if found then return true; end if;
  return exists(select 1 from public.premium_payment_orders where id=p_order_id and user_id=p_user_id and provider_order_id=p_provider_order_id and status='created');
end $$;

create or replace function public.fail_premium_payment_order(p_order_id uuid,p_user_id uuid,p_failure_code text)
returns boolean language sql security invoker set search_path=public,pg_temp as $$
  update public.premium_payment_orders set status='failed',failure_code=left(coalesce(p_failure_code,'provider_error'),100),updated_at=now()
  where id=p_order_id and user_id=p_user_id and status in ('pending','creating') returning true
$$;

create or replace function public.record_premium_checkout_signature(p_order_id uuid,p_user_id uuid,p_provider_order_id text,p_provider_payment_id text)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  update public.premium_payment_orders set checkout_signature_verified=true,checkout_verified_at=now(),provider_payment_id=coalesce(provider_payment_id,p_provider_payment_id),updated_at=now()
  where id=p_order_id and user_id=p_user_id and provider_order_id=p_provider_order_id and status in ('created','paid')
    and (provider_payment_id is null or provider_payment_id=p_provider_payment_id);
  return found;
end $$;

create or replace function public.cancel_premium_payment_order(p_order_id uuid,p_user_id uuid)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  update public.premium_payment_orders set status='cancelled',updated_at=now()
  where id=p_order_id and user_id=p_user_id and status in ('pending','creating','created');
  return found;
end $$;

create or replace function public.process_premium_payment_event(
  p_event_id text,p_event_type text,p_provider_order_id text,p_provider_payment_id text,
  p_amount_paise integer,p_currency text,p_payload_hash text,p_received_at timestamptz
) returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_order public.premium_payment_orders; v_refund_full boolean; v_inserted integer; v_existing_hash text;
begin
  if p_event_id is null or p_event_id='' or p_event_id !~ '^[A-Za-z0-9_-]{1,200}$'
    or p_payload_hash !~ '^[a-f0-9]{64}$' then raise exception 'invalid webhook event'; end if;
  insert into public.premium_payment_events(event_id,event_type,payload_sha256,processing_status,received_at)
  values(p_event_id,p_event_type,p_payload_hash,'processed',coalesce(p_received_at,now()))
  on conflict(event_id) do nothing;
  get diagnostics v_inserted = row_count;
  if v_inserted=0 then
    select payload_sha256 into v_existing_hash from public.premium_payment_events where event_id=p_event_id;
    if v_existing_hash is distinct from p_payload_hash then raise exception 'webhook event ID reused with different payload'; end if;
    return jsonb_build_object('duplicate',true,'status','already_processed');
  end if;

  if p_provider_order_id is not null then
    select * into v_order from public.premium_payment_orders where provider_order_id=p_provider_order_id for update;
    if found and p_provider_payment_id is not null and exists(
      select 1 from public.premium_payment_orders
      where provider_payment_id=p_provider_payment_id and id<>v_order.id
    ) then raise exception 'payment ID is already linked to a different order'; end if;
  else
    select * into v_order from public.premium_payment_orders where provider_payment_id=p_provider_payment_id for update;
  end if;
  if not found then
    update public.premium_payment_events set processing_status='ignored' where event_id=p_event_id;
    return jsonb_build_object('duplicate',false,'status','unmatched');
  end if;
  update public.premium_payment_events set order_id=v_order.id where event_id=p_event_id;

  if p_event_type='payment.captured' then
    if p_provider_order_id is distinct from v_order.provider_order_id or p_amount_paise is distinct from v_order.amount_paise or p_currency is distinct from 'INR'
      or p_provider_payment_id is null then raise exception 'captured payment does not match reserved order'; end if;
    if v_order.status='paid' then
      if v_order.provider_payment_id is distinct from p_provider_payment_id then raise exception 'conflicting payment for paid order'; end if;
      return jsonb_build_object('duplicate',true,'status','already_paid');
    end if;
    if v_order.status not in ('created','cancelled','failed') then raise exception 'order is not payable'; end if;
    update public.premium_payment_orders set status='paid',provider_payment_id=p_provider_payment_id,paid_at=coalesce(p_received_at,now()),updated_at=now()
      where id=v_order.id;
    perform pg_advisory_xact_lock(hashtextextended(v_order.user_id::text,0));
    insert into public.premium_entitlements(user_id,source,source_reference,status,starts_at,ends_at)
    values(v_order.user_id,'one_time_purchase','razorpay:'||p_provider_payment_id,'active',
      greatest(coalesce(p_received_at,now()),coalesce((select max(ends_at) from public.premium_entitlements where user_id=v_order.user_id and status='active' and ends_at>coalesce(p_received_at,now())),coalesce(p_received_at,now()))),
      greatest(coalesce(p_received_at,now()),coalesce((select max(ends_at) from public.premium_entitlements where user_id=v_order.user_id and status='active' and ends_at>coalesce(p_received_at,now())),coalesce(p_received_at,now()))) + make_interval(days=>v_order.duration_days))
    on conflict(source_reference) do nothing;
    return jsonb_build_object('duplicate',false,'status','paid');
  elsif p_event_type='payment.failed' then
    if p_provider_order_id is distinct from v_order.provider_order_id or p_amount_paise is distinct from v_order.amount_paise or p_currency is distinct from 'INR' then raise exception 'failed payment does not match reserved order'; end if;
    if v_order.status not in ('paid','cancelled') then update public.premium_payment_orders set status='failed',failure_code='provider_payment_failed',updated_at=now() where id=v_order.id; end if;
    return jsonb_build_object('duplicate',false,'status','failed');
  elsif p_event_type='refund.processed' then
    if p_provider_payment_id is distinct from v_order.provider_payment_id or p_currency is distinct from 'INR'
      or p_amount_paise is null or p_amount_paise<=0
      or v_order.status not in ('paid','partially_refunded') then raise exception 'refund does not match a paid order'; end if;
    if v_order.refunded_amount_paise + p_amount_paise > v_order.amount_paise then raise exception 'cumulative refunds exceed captured payment'; end if;
    v_refund_full:=v_order.refunded_amount_paise + p_amount_paise = v_order.amount_paise;
    update public.premium_payment_orders set
      refunded_amount_paise=refunded_amount_paise+p_amount_paise,
      status=case when v_refund_full then 'refunded' else 'partially_refunded' end,
      updated_at=now() where id=v_order.id;
    update public.premium_entitlements set status='revoked' where source='one_time_purchase' and source_reference='razorpay:'||p_provider_payment_id;
    return jsonb_build_object('duplicate',false,'status',case when v_refund_full then 'refunded' else 'partially_refunded' end);
  end if;
  update public.premium_payment_events set processing_status='ignored' where event_id=p_event_id;
  return jsonb_build_object('duplicate',false,'status','ignored');
end $$;

create or replace function public.get_premium_payment_history(p_user_id uuid)
returns jsonb language sql security invoker set search_path=public,pg_temp as $$
  select jsonb_build_object(
    'orders',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'planKey',o.plan_key,'amountPaise',o.amount_paise,'currency',o.currency,'status',o.status,'createdAt',o.created_at,'paidAt',o.paid_at,'failureCode',o.failure_code) order by o.created_at desc) from public.premium_payment_orders o where o.user_id=p_user_id),'[]'::jsonb),
    'entitlements',coalesce((select jsonb_agg(jsonb_build_object('source',e.source,'status',case when e.status='active' and e.ends_at<=now() then 'expired' else e.status end,'startsAt',e.starts_at,'endsAt',e.ends_at) order by e.created_at desc) from public.premium_entitlements e where e.user_id=p_user_id),'[]'::jsonb)
  )
$$;

revoke all on function public.create_premium_payment_order(uuid,text,text) from public,anon,authenticated;
revoke all on function public.attach_premium_payment_provider_order(uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function public.fail_premium_payment_order(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.record_premium_checkout_signature(uuid,uuid,text,text) from public,anon,authenticated;
revoke all on function public.cancel_premium_payment_order(uuid,uuid) from public,anon,authenticated;
revoke all on function public.process_premium_payment_event(text,text,text,text,integer,text,text,timestamptz) from public,anon,authenticated;
revoke all on function public.get_premium_payment_history(uuid) from public,anon,authenticated;
grant execute on function public.create_premium_payment_order(uuid,text,text) to service_role;
grant execute on function public.attach_premium_payment_provider_order(uuid,uuid,text,text) to service_role;
grant execute on function public.fail_premium_payment_order(uuid,uuid,text) to service_role;
grant execute on function public.record_premium_checkout_signature(uuid,uuid,text,text) to service_role;
grant execute on function public.cancel_premium_payment_order(uuid,uuid) to service_role;
grant execute on function public.process_premium_payment_event(text,text,text,text,integer,text,text,timestamptz) to service_role;
grant execute on function public.get_premium_payment_history(uuid) to service_role;

comment on table public.premium_payment_orders is 'Server-created, idempotent one-time Premium checkout orders. No live or recurring payments.';
comment on table public.premium_payment_events is 'Verified provider webhook event ledger with provider event ID deduplication.';
