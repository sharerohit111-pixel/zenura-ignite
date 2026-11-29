-- Shared, atomic per-user API quotas for all authenticated gateway routes.
-- Default policies are conservative placeholders and must be reviewed/tuned before public rollout.
create table if not exists public.market_api_rate_limit_policies (
  route_class text primary key check (route_class in ('read','write','expensive','oauth')),
  capacity integer not null check (capacity between 1 and 1000000),
  window_seconds integer not null check (window_seconds between 1 and 86400),
  enabled boolean not null default true,
  updated_at timestamptz not null default clock_timestamp()
);
create table if not exists public.market_api_rate_limit_buckets (
  user_id uuid not null references auth.users(id) on delete cascade,
  route_class text not null references public.market_api_rate_limit_policies(route_class) on delete cascade,
  window_start bigint not null check (window_start >= 0),
  used integer not null default 0 check (used >= 0),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, route_class, window_start)
);
create index if not exists market_api_rate_limit_buckets_updated_idx on public.market_api_rate_limit_buckets(updated_at);
create index if not exists market_api_rate_limit_buckets_window_idx on public.market_api_rate_limit_buckets(window_start);
alter table public.market_api_rate_limit_policies enable row level security;
alter table public.market_api_rate_limit_buckets enable row level security;
alter table public.market_api_rate_limit_policies force row level security;
alter table public.market_api_rate_limit_buckets force row level security;
revoke all on public.market_api_rate_limit_policies, public.market_api_rate_limit_buckets from public, anon, authenticated;
grant select, insert, update, delete on public.market_api_rate_limit_policies, public.market_api_rate_limit_buckets to service_role;

insert into public.market_api_rate_limit_policies(route_class,capacity,window_seconds,enabled) values
 ('read',120,60,true),('write',30,60,true),('expensive',20,60,true),('oauth',10,60,true)
on conflict(route_class) do nothing;

create or replace function public.consume_market_api_rate_limit(p_user_id uuid,p_route_class text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_policy public.market_api_rate_limit_policies%rowtype;
  v_now bigint; v_window bigint; v_used integer; v_retry integer;
begin
  if p_user_id is null or p_route_class is null or p_route_class not in ('read','write','expensive','oauth') then
    raise exception 'Invalid API rate-limit request.' using errcode='22023';
  end if;
  select * into v_policy from public.market_api_rate_limit_policies
   where route_class=p_route_class and enabled is true for share;
  if not found then raise exception 'API rate-limit policy is unavailable.' using errcode='55000'; end if;
  v_now := floor(extract(epoch from clock_timestamp()))::bigint;
  v_window := (v_now / v_policy.window_seconds) * v_policy.window_seconds;
  -- Bound storage growth; expired buckets are not needed for fixed-window decisions.
  delete from public.market_api_rate_limit_buckets where user_id=p_user_id and window_start < v_now-172800;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_route_class,0));
  insert into public.market_api_rate_limit_buckets(user_id,route_class,window_start,used)
    values(p_user_id,p_route_class,v_window,0) on conflict do nothing;
  select used into v_used from public.market_api_rate_limit_buckets
    where user_id=p_user_id and route_class=p_route_class and window_start=v_window for update;
  if v_used + 1 > v_policy.capacity then
    v_retry := greatest(1,(v_window+v_policy.window_seconds-v_now)::integer);
    return jsonb_build_object('allowed',false,'retry_after_seconds',v_retry,'remaining',greatest(0,v_policy.capacity-v_used));
  end if;
  update public.market_api_rate_limit_buckets set used=used+1,updated_at=clock_timestamp()
   where user_id=p_user_id and route_class=p_route_class and window_start=v_window;
  return jsonb_build_object('allowed',true,'retry_after_seconds',0,'remaining',v_policy.capacity-v_used-1);
end $$;
revoke all on function public.consume_market_api_rate_limit(uuid,text) from public,anon,authenticated;
grant execute on function public.consume_market_api_rate_limit(uuid,text) to service_role;
