-- Alert-rule persistence foundation. Delivery workers remain disabled until provider/display rights and notification consent are approved.
alter table public.paper_watchlist_collections
  add constraint paper_watchlist_collections_user_id_id_uq unique (user_id,id);
create table if not exists public.paper_watchlist_alert_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  collection_id uuid not null,
  instrument_key text not null check (char_length(instrument_key) between 1 and 100),
  condition text not null check (condition in ('PRICE_ABOVE','PRICE_BELOW','CHANGE_PCT_ABOVE','CHANGE_PCT_BELOW','VOLUME_ABOVE')),
  threshold numeric not null check (threshold::text not in ('NaN','Infinity','-Infinity') and ((condition in ('CHANGE_PCT_ABOVE','CHANGE_PCT_BELOW') and threshold between -100 and 1000) or (condition in ('PRICE_ABOVE','PRICE_BELOW','VOLUME_ABOVE') and threshold > 0))),
  cooldown_seconds integer not null default 900 check (cooldown_seconds between 60 and 86400),
  enabled boolean not null default true,
  last_triggered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint paper_watchlist_alert_rules_collection_owner_fk
    foreign key (user_id,collection_id)
    references public.paper_watchlist_collections(user_id,id) on delete cascade
);
create index if not exists paper_watchlist_alert_rules_due_idx
  on public.paper_watchlist_alert_rules(enabled,updated_at)
  where enabled;
create index if not exists paper_watchlist_alert_rules_user_idx
  on public.paper_watchlist_alert_rules(user_id,created_at desc);
alter table public.paper_watchlist_alert_rules enable row level security;
alter table public.paper_watchlist_alert_rules force row level security;
drop policy if exists paper_watchlist_alert_rules_select_own on public.paper_watchlist_alert_rules;
create policy paper_watchlist_alert_rules_select_own on public.paper_watchlist_alert_rules
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists paper_watchlist_alert_rules_insert_own on public.paper_watchlist_alert_rules;
create policy paper_watchlist_alert_rules_insert_own on public.paper_watchlist_alert_rules
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists paper_watchlist_alert_rules_update_own on public.paper_watchlist_alert_rules;
create policy paper_watchlist_alert_rules_update_own on public.paper_watchlist_alert_rules
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists paper_watchlist_alert_rules_delete_own on public.paper_watchlist_alert_rules;
create policy paper_watchlist_alert_rules_delete_own on public.paper_watchlist_alert_rules
  for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.paper_watchlist_alert_rules from public, anon;
grant select, insert, update, delete on public.paper_watchlist_alert_rules to authenticated;
