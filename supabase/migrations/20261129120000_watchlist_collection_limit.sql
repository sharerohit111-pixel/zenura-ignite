-- Enforce the per-user Watchlist collection cap atomically under concurrent inserts.
-- The API pre-check remains a friendly fast path; this trigger is the authoritative boundary.
create or replace function public.enforce_paper_watchlist_collection_limit()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_count integer;
begin
  if tg_op = 'UPDATE' and new.user_id is not distinct from old.user_id then
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(new.user_id::text, 0)
  );

  select count(*)::integer
    into v_count
    from public.paper_watchlist_collections
   where user_id = new.user_id
     and (tg_op = 'INSERT' or id <> new.id);

  if v_count >= 20 then
    raise exception 'A user may own at most 20 Watchlist collections'
      using errcode = '23514',
            constraint = 'paper_watchlist_collections_user_limit';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_paper_watchlist_collection_limit() from public, anon, authenticated;

drop trigger if exists paper_watchlist_collections_enforce_user_limit
  on public.paper_watchlist_collections;
create trigger paper_watchlist_collections_enforce_user_limit
before insert or update of user_id
on public.paper_watchlist_collections
for each row
execute function public.enforce_paper_watchlist_collection_limit();
