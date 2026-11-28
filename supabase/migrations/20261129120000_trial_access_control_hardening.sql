-- DRAFT ONLY. Do not apply to hosted Supabase or Production from this PR.
-- Adds a server-clock trial claim RPC, per-account abuse throttling, and immutable trial windows.
-- The existing market_data_trials table is created by PR #329.

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create table if not exists private.market_data_trial_claim_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  window_started_at timestamptz not null,
  attempt_count integer not null check (attempt_count between 1 and 4),
  updated_at timestamptz not null default clock_timestamp()
);
alter table private.market_data_trial_claim_limits enable row level security;
alter table private.market_data_trial_claim_limits force row level security;
revoke all on private.market_data_trial_claim_limits from public, anon, authenticated, service_role;

create or replace function private.prevent_market_data_trial_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'market data trial windows are immutable'
      using errcode = '55000';
  end if;
  return old;
end;
$$;
revoke all on function private.prevent_market_data_trial_mutation() from public, anon, authenticated;

drop trigger if exists market_data_trials_immutable on public.market_data_trials;
create trigger market_data_trials_immutable
before update on public.market_data_trials
for each row execute function private.prevent_market_data_trial_mutation();

revoke update, delete on public.market_data_trials from service_role;

create or replace function private.claim_market_data_trial()
returns table (
  claim_status text,
  started_at timestamptz,
  ends_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := clock_timestamp();
  v_attempt_count integer;
  v_window_started_at timestamptz;
  v_trial public.market_data_trials%rowtype;
begin
  if v_user_id is null or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'is_anonymous', 'false') = 'true' then
    raise exception 'authenticated non-anonymous account required'
      using errcode = '28000';
  end if;

  insert into private.market_data_trial_claim_limits(user_id, window_started_at, attempt_count, updated_at)
  values (v_user_id, v_now, 1, v_now)
  on conflict (user_id) do update
    set window_started_at = case
          when private.market_data_trial_claim_limits.window_started_at <= v_now - interval '24 hours'
            then v_now
          else private.market_data_trial_claim_limits.window_started_at
        end,
        attempt_count = case
          when private.market_data_trial_claim_limits.window_started_at <= v_now - interval '24 hours'
            then 1
          else least(private.market_data_trial_claim_limits.attempt_count + 1, 4)
        end,
        updated_at = v_now
  returning attempt_count, window_started_at
  into v_attempt_count, v_window_started_at;

  if v_attempt_count > 3 then
    return query select 'rate_limited'::text, null::timestamptz, null::timestamptz;
    return;
  end if;

  select * into v_trial
  from public.market_data_trials
  where user_id = v_user_id;

  if found then
    return query select 'already_claimed'::text, v_trial.started_at, v_trial.ends_at;
    return;
  end if;

  insert into public.market_data_trials(user_id, started_at, ends_at)
  values (v_user_id, v_now, v_now + interval '5 days')
  on conflict (user_id) do nothing
  returning * into v_trial;

  if found then
    return query select 'claimed'::text, v_trial.started_at, v_trial.ends_at;
  else
    select * into v_trial from public.market_data_trials where user_id = v_user_id;
    return query select 'already_claimed'::text, v_trial.started_at, v_trial.ends_at;
  end if;
end;
$$;

revoke all on function private.claim_market_data_trial() from public, anon;
grant execute on function private.claim_market_data_trial() to authenticated;

comment on function private.claim_market_data_trial() is
  'Atomically grants one exact five-day trial using the database clock; three claim attempts per account per rolling 24 hours.';

