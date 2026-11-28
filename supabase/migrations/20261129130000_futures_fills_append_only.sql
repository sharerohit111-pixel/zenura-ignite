-- Workstream 9 hardening: Futures execution receipts are immutable.
-- The canonical atomic fill RPC retains INSERT access; privileged application code
-- must not rewrite or erase historical execution evidence.
create or replace function public._guard_paper_futures_fill_immutable()
returns trigger
language plpgsql
set search_path=''
as $$
begin
  raise exception using errcode='55000',
    message='Futures fill records are append-only';
end;
$$;

drop trigger if exists paper_futures_fills_append_only
  on public.paper_futures_fills;
create trigger paper_futures_fills_append_only
  before update or delete on public.paper_futures_fills
  for each row execute function public._guard_paper_futures_fill_immutable();

revoke all on function public._guard_paper_futures_fill_immutable()
  from public,anon,authenticated,service_role;

-- Tighten the earlier broad service-role CRUD grant to the actual atomic-RPC need.
revoke update,delete on public.paper_futures_fills from service_role;
revoke all on public.paper_futures_fills from public,anon,authenticated;
grant select,insert on public.paper_futures_fills to service_role;

comment on function public._guard_paper_futures_fill_immutable() is
  'Rejects UPDATE/DELETE of Futures execution fills; corrections require separately designed compensating accounting events.';
