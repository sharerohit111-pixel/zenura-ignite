-- Disposable PostgreSQL regression: authenticated users must never read or mutate another user's Watchlists.
begin;
insert into auth.users(id) values
 ('a1000000-0000-4000-8000-000000000001'),
 ('b2000000-0000-4000-8000-000000000002')
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub','a1000000-0000-4000-8000-000000000001',true);
insert into public.paper_watchlist_collections(id,user_id,name,instrument_keys,is_default)
values ('a1000000-0000-4000-8000-0000000000a1','a1000000-0000-4000-8000-000000000001','Alice private list',array['NSE_EQ|ALICE'],true);

select set_config('request.jwt.claim.sub','b2000000-0000-4000-8000-000000000002',true);
do $owner_isolation$
begin
  if exists(select 1 from public.paper_watchlist_collections where name='Alice private list') then
    raise exception 'User B can read User A Watchlist data';
  end if;
  if (select count(*) from public.paper_watchlist_collections) <> 0 then
    raise exception 'User B sees rows outside their own account';
  end if;
  update public.paper_watchlist_collections set name='stolen' where name='Alice private list';
  if found then raise exception 'User B updated User A Watchlist'; end if;
  delete from public.paper_watchlist_collections where name='Alice private list';
  if found then raise exception 'User B deleted User A Watchlist'; end if;
end
$owner_isolation$;

insert into public.paper_watchlist_collections(user_id,name,instrument_keys,is_default)
values ('b2000000-0000-4000-8000-000000000002','Bob private list',array['NSE_EQ|BOB'],true);
insert into public.paper_watchlist_collections(id,user_id,name,instrument_keys,is_default)
values ('b2000000-0000-4000-8000-0000000000b2','b2000000-0000-4000-8000-000000000002','Bob second list',array['NSE_EQ|BOB2'],false);
select public.set_paper_watchlist_default('b2000000-0000-4000-8000-0000000000b2');

do $default_switch$
begin
  if (select count(*) from public.paper_watchlist_collections where user_id='b2000000-0000-4000-8000-000000000002' and is_default) <> 1
     or not exists(select 1 from public.paper_watchlist_collections where id='b2000000-0000-4000-8000-0000000000b2' and is_default) then
    raise exception 'Default list switch did not preserve exactly one owner default';
  end if;
  begin
    perform public.set_paper_watchlist_default('a1000000-0000-4000-8000-0000000000a1');
    raise exception 'User B selected User A default list';
  exception when no_data_found then
    null;
  end;
end
$default_switch$;

do $duplicate_rename$
begin
  begin
    update public.paper_watchlist_collections
       set name='Bob private list'
     where id='b2000000-0000-4000-8000-0000000000b2';
    raise exception 'Duplicate watchlist rename was accepted';
  exception when unique_violation then
    null;
  end;
end
$duplicate_rename$;

select public.delete_paper_watchlist_collection('b2000000-0000-4000-8000-0000000000b2');
do $default_delete_fallback$
begin
  if not exists(select 1 from public.paper_watchlist_collections where name='Bob private list' and is_default) then
    raise exception 'Deleting the default did not restore a remaining default list';
  end if;
end
$default_delete_fallback$;

do $owner_visibility$
begin
  if exists(select 1 from public.paper_watchlist_collections where name='Alice private list') then
    raise exception 'User B can read User A Watchlist data after creating own list';
  end if;
  if not exists(select 1 from public.paper_watchlist_collections where name='Bob private list') then
    raise exception 'User B cannot read their own Watchlist';
  end if;
end
$owner_visibility$;

do $spoofed_owner$
begin
  begin
    insert into public.paper_watchlist_collections(user_id,name)
    values ('a1000000-0000-4000-8000-000000000001','Spoofed owner');
    raise exception 'User B inserted a Watchlist row for User A';
  exception when insufficient_privilege then
    null;
  end;
end
$spoofed_owner$;


-- The per-user 20-list ceiling is enforced in the database, not only by an API pre-check.
do $watchlist_count_limit$
declare
  i integer;
begin
  for i in 1..19 loop
    insert into public.paper_watchlist_collections(user_id,name)
    values ('b2000000-0000-4000-8000-000000000002','Bob list ' || i);
  end loop;
  begin
    insert into public.paper_watchlist_collections(user_id,name)
    values ('b2000000-0000-4000-8000-000000000002','Bob list 21');
    raise exception 'Twenty-first watchlist was accepted';
  exception when check_violation then
    null;
  end;
  if (select count(*) from public.paper_watchlist_collections
      where user_id='b2000000-0000-4000-8000-000000000002') <> 20 then
    raise exception 'Watchlist count limit did not preserve exactly 20 rows';
  end if;
end
$watchlist_count_limit$;

do $alert_owner_fk$
begin
  insert into public.paper_watchlist_alert_rules(user_id,collection_id,instrument_key,condition,threshold)
  select 'b2000000-0000-4000-8000-000000000002',id,'NSE_EQ|BOB','PRICE_ABOVE',100
    from public.paper_watchlist_collections where name='Bob private list';
  insert into public.paper_watchlist_alert_rules(user_id,collection_id,instrument_key,condition,threshold)
  select 'b2000000-0000-4000-8000-000000000002',id,'NSE_EQ|BOB','CHANGE_PCT_BELOW',-2
    from public.paper_watchlist_collections where name='Bob private list';
  begin
    insert into public.paper_watchlist_alert_rules(user_id,collection_id,instrument_key,condition,threshold)
    values ('b2000000-0000-4000-8000-000000000002',
      'a1000000-0000-4000-8000-0000000000a1',
      'NSE_EQ|ALICE','PRICE_ABOVE',100);
    raise exception 'Cross-owner alert-to-collection reference was accepted';
  exception when foreign_key_violation then
    null;
  end;
end
$alert_owner_fk$;

rollback;
