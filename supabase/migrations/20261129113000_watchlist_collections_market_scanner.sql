-- User-owned named Watchlist collections. Existing paper_watchlists remains untouched for compatibility.
create table if not exists public.paper_watchlist_collections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  instrument_keys text[] not null default '{}',
  filters jsonb not null default '{}'::jsonb,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint paper_watchlist_collections_items_limit check (cardinality(instrument_keys) <= 100),
  constraint paper_watchlist_collections_filters_object check (jsonb_typeof(filters) = 'object')
);
create unique index if not exists paper_watchlist_collections_user_name_uq
  on public.paper_watchlist_collections(user_id, lower(name));
create unique index if not exists paper_watchlist_collections_one_default_uq
  on public.paper_watchlist_collections(user_id) where is_default;
create index if not exists paper_watchlist_collections_user_updated_idx
  on public.paper_watchlist_collections(user_id, updated_at desc);
alter table public.paper_watchlist_collections enable row level security;
alter table public.paper_watchlist_collections force row level security;
drop policy if exists paper_watchlist_collections_select_own on public.paper_watchlist_collections;
create policy paper_watchlist_collections_select_own on public.paper_watchlist_collections
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists paper_watchlist_collections_insert_own on public.paper_watchlist_collections;
create policy paper_watchlist_collections_insert_own on public.paper_watchlist_collections
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists paper_watchlist_collections_update_own on public.paper_watchlist_collections;
create policy paper_watchlist_collections_update_own on public.paper_watchlist_collections
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists paper_watchlist_collections_delete_own on public.paper_watchlist_collections;
create policy paper_watchlist_collections_delete_own on public.paper_watchlist_collections
  for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.paper_watchlist_collections from public, anon;
grant select, insert, update, delete on public.paper_watchlist_collections to authenticated;
