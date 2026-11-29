-- Workstream 9 hardening: Futures execution receipts are immutable.
-- Only the table owner, through the canonical SECURITY DEFINER atomic fill RPC,
-- may append execution rows. The gateway service_role is read-only.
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

-- SECURITY DEFINER fill RPCs execute with their owner privileges. Do not grant
-- direct INSERT to service_role: that would bypass the atomic writer/version fence.
revoke insert,update,delete,truncate on public.paper_futures_fills from service_role;
revoke all on public.paper_futures_fills from public,anon,authenticated;
grant select on public.paper_futures_fills to service_role;

comment on function public._guard_paper_futures_fill_immutable() is
  'Rejects UPDATE/DELETE of Futures execution fills; corrections require separately designed compensating accounting events.';
