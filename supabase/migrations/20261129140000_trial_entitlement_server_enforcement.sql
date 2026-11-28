-- DRAFT ONLY. Never apply to hosted Supabase or Production from this workstream.
-- Server-only trial claim and entitlement resolver. Reuses PR #329/#333 canonical tables.

create table if not exists private.market_data_trial_ip_claims (
  ip_hash text not null check (ip_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  claimed_at timestamptz not null default clock_timestamp(),
  primary key (ip_hash, user_id)
);
alter table private.market_data_trial_ip_claims enable row level security;
alter table private.market_data_trial_ip_claims force row level security;
revoke all on private.market_data_trial_ip_claims from public, anon, authenticated, service_role;

create or replace function public.claim_market_data_trial_server(
  p_user_id uuid,
  p_ip_hash text
)
returns table (claim_status text, started_at timestamptz, ends_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_attempt_count integer;
  v_trial public.market_data_trials%rowtype;
  v_ip_accounts integer;
begin
  if p_user_id is null or p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'verified user and keyed IP hash required' using errcode = '22023';
  end if;

  -- Serialize claims sharing a keyed IP hash so parallel requests cannot race the cap.
  perform pg_advisory_xact_lock(hashtextextended(p_ip_hash, 0));

  insert into private.market_data_trial_claim_limits(user_id, window_started_at, attempt_count, updated_at)
  values (p_user_id, v_now, 1, v_now)
  on conflict (user_id) do update
    set window_started_at = case
          when private.market_data_trial_claim_limits.window_started_at <= v_now - interval '24 hours' then v_now
          else private.market_data_trial_claim_limits.window_started_at
        end,
        attempt_count = case
          when private.market_data_trial_claim_limits.window_started_at <= v_now - interval '24 hours' then 1
          else least(private.market_data_trial_claim_limits.attempt_count + 1, 4)
        end,
        updated_at = v_now
  returning attempt_count into v_attempt_count;

  if v_attempt_count > 3 then
    return query select 'rate_limited'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  select * into v_trial from public.market_data_trials where user_id = p_user_id;
  if found then
    return query select 'already_claimed'::text, v_trial.started_at, v_trial.ends_at;
    return;
  end if;

  select count(distinct user_id)::integer into v_ip_accounts
  from private.market_data_trial_ip_claims
  where ip_hash = p_ip_hash and claimed_at > v_now - interval '24 hours';
  if v_ip_accounts >= 10 then
    return query select 'ip_rate_limited'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  insert into public.market_data_trials(user_id, started_at, ends_at)
  values (p_user_id, v_now, v_now + interval '120 hours')
  on conflict (user_id) do nothing
  returning * into v_trial;

  if not found then
    select * into v_trial from public.market_data_trials where user_id = p_user_id;
    return query select 'already_claimed'::text, v_trial.started_at, v_trial.ends_at;
    return;
  end if;

  insert into private.market_data_trial_ip_claims(ip_hash, user_id, claimed_at)
  values (p_ip_hash, p_user_id, v_now)
  on conflict (ip_hash, user_id) do update set claimed_at = excluded.claimed_at;

  return query select 'claimed'::text, v_trial.started_at, v_trial.ends_at;
end;
$$;
revoke all on function private.claim_market_data_trial() from public, anon, authenticated;
revoke all on schema private from authenticated;
revoke all on function public.claim_market_data_trial_server(uuid,text) from public, anon, authenticated;
grant execute on function public.claim_market_data_trial_server(uuid,text) to service_role;

create or replace function public.resolve_market_data_entitlement(p_user_id uuid)
returns table (allowed boolean, tier text, reason text, ends_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_end timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'server role required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'verified user required' using errcode = '22023';
  end if;

  select greatest(e.ends_at) into v_end
  from public.premium_entitlements e
  where e.user_id = p_user_id
    and e.status = 'active'
    and e.starts_at <= v_now
    and e.ends_at > v_now;

  if v_end is not null then
    return query select true, 'premium'::text, 'active_premium'::text, v_end;
    return;
  end if;

  select t.ends_at into v_end
  from public.market_data_trials t
  where t.user_id = p_user_id
    and t.started_at <= v_now
    and t.ends_at > v_now
    and extract(epoch from (t.ends_at - t.started_at)) = 432000;

  if v_end is not null then
    return query select true, 'free_trial'::text, 'active_five_day_trial'::text, v_end;
  else
    return query select false, 'demo'::text, 'no_active_trial_or_premium'::text, null::timestamptz;
  end if;
end;
$$;
revoke all on function public.resolve_market_data_entitlement(uuid) from public, anon, authenticated;
grant execute on function public.resolve_market_data_entitlement(uuid) to service_role;

comment on function public.claim_market_data_trial_server(uuid,text) is
  'Server-only claim: exact five days from database clock, one claim per account, three attempts/account/24h and at most ten new accounts per keyed IP hash/24h.';
comment on function public.resolve_market_data_entitlement(uuid) is
  'Server-only entitlement decision using database clock; Premium overrides trial; expired/revoked access falls back to Demo.';
