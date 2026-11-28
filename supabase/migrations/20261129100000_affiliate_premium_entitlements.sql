-- DRAFT ONLY — review and explicit approval required before applying.
-- Affiliate attribution, Premium entitlements and five-day live-data trial.
-- Clicks are not proof of account opening; only verified provider events may reward Premium.
create table if not exists public.affiliate_clicks (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 broker_name text not null check (broker_name in ('upstox','fyers','angel_one')),
 campaign_key text not null default 'demat-account-opening' check (campaign_key ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
 click_token_hash text not null unique check (click_token_hash ~ '^[a-f0-9]{64}$'),
 clicked_at timestamptz not null default now(),
 attribution_expires_at timestamptz not null,
 created_at timestamptz not null default now(),
 constraint affiliate_click_expiry_check check (attribution_expires_at > clicked_at and attribution_expires_at <= clicked_at + interval '90 days')
);
create index if not exists affiliate_clicks_user_broker_recent_idx on public.affiliate_clicks(user_id,broker_name,clicked_at desc);

create table if not exists public.affiliate_conversion_events (
 id uuid primary key default gen_random_uuid(),
 broker_name text not null check (broker_name in ('upstox','fyers','angel_one')),
 provider_event_id text not null check (length(provider_event_id) between 1 and 200),
 affiliate_click_id uuid references public.affiliate_clicks(id) on delete set null,
 user_id uuid not null references auth.users(id) on delete cascade,
 conversion_status text not null default 'pending' check (conversion_status in ('pending','verified','rejected')),
 provider_account_ref_hash text,
 evidence_reference text,
 provider_event_at timestamptz,
 verified_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (broker_name,provider_event_id),
 constraint affiliate_conversion_verification_consistency check ((conversion_status='verified' and verified_at is not null) or (conversion_status<>'verified' and verified_at is null))
);
create index if not exists affiliate_conversion_user_status_idx on public.affiliate_conversion_events(user_id,conversion_status,created_at desc);

create table if not exists public.premium_entitlements (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 source text not null check (source in ('affiliate_conversion','one_time_purchase','admin_grant')),
 source_reference text not null unique check (length(source_reference) between 1 and 240),
 status text not null default 'active' check (status in ('active','revoked')),
 starts_at timestamptz not null,
 ends_at timestamptz not null,
 created_at timestamptz not null default now(),
 constraint premium_entitlement_positive_window check (ends_at > starts_at)
);
create index if not exists premium_entitlements_user_active_idx on public.premium_entitlements(user_id,ends_at desc) where status='active';

create table if not exists public.market_data_trials (
 user_id uuid primary key references auth.users(id) on delete cascade,
 started_at timestamptz not null,
 ends_at timestamptz not null,
 created_at timestamptz not null default now(),
 constraint market_data_trial_exact_five_days check (ends_at = started_at + interval '5 days')
);

alter table public.affiliate_clicks enable row level security;
alter table public.affiliate_clicks force row level security;
alter table public.affiliate_conversion_events enable row level security;
alter table public.affiliate_conversion_events force row level security;
alter table public.premium_entitlements enable row level security;
alter table public.premium_entitlements force row level security;
alter table public.market_data_trials enable row level security;
alter table public.market_data_trials force row level security;
revoke all on public.affiliate_clicks from anon,authenticated;
revoke all on public.affiliate_conversion_events from anon,authenticated;
revoke all on public.premium_entitlements from anon,authenticated;
revoke all on public.market_data_trials from anon,authenticated;
grant select,insert,update,delete on public.affiliate_clicks to service_role;
grant select,insert,update,delete on public.affiliate_conversion_events to service_role;
grant select,insert,update,delete on public.premium_entitlements to service_role;
grant select,insert,update,delete on public.market_data_trials to service_role;

comment on table public.affiliate_clicks is 'Server-recorded outbound clicks; not proof of a completed Demat account.';
comment on table public.affiliate_conversion_events is 'Broker conversion evidence; only verified events may issue Premium rewards.';
comment on table public.premium_entitlements is 'Server-issued Premium windows; never writable by browser clients.';
comment on table public.market_data_trials is 'One immutable five-day initial live-data trial per authenticated user.';
