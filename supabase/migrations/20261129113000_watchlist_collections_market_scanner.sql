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

 
-- Atomically switch a user's default list. The transaction-scoped advisory lock
-- serializes concurrent switches for the same account and preserves the partial
-- unique index invariant without service-role access.
create or replace function public.set_paper_watchlist_default(p_collection_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text, 0)
  );
  if not exists (
    select 1 from public.paper_watchlist_collections
    where id = p_collection_id and user_id = v_user_id
  ) then
    raise exception 'Watchlist not found' using errcode = 'P0002';
  end if;
  update public.paper_watchlist_collections
     set is_default = false, updated_at = pg_catalog.now()
   where user_id = v_user_id and is_default;
  update public.paper_watchlist_collections
     set is_default = true, updated_at = pg_catalog.now()
   where id = p_collection_id and user_id = v_user_id;
end;
$$;
revoke all on function public.set_paper_watchlist_default(uuid) from public, anon;
grant execute on function public.set_paper_watchlist_default(uuid) to authenticated;

 
-- Delete a collection and restore a default in one transaction. This prevents
-- concurrent deletes from leaving the account without a default collection.
create or replace function public.delete_paper_watchlist_collection(p_collection_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_was_default boolean;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text, 0)
  );
  delete from public.paper_watchlist_collections
   where id = p_collection_id and user_id = v_user_id
   returning is_default into v_was_default;
  if not found then
    raise exception 'Watchlist not found' using errcode = 'P0002';
  end if;
  if v_was_default then
    update public.paper_watchlist_collections
       set is_default = true, updated_at = pg_catalog.now()
     where id = (
       select id from public.paper_watchlist_collections
        where user_id = v_user_id
        order by created_at asc, id asc
        limit 1
     ) and user_id = v_user_id;
  end if;
  return true;
end;
$$;
revoke all on function public.delete_paper_watchlist_collection(uuid) from public, anon;
grant execute on function public.delete_paper_watchlist_collection(uuid) to authenticated;
