-- DRAFT ONLY. Conversion review lifecycle layered over PR #331 / #329.
-- Pending evidence never grants Premium. Only a trusted provider-specific verifier may
-- promote the exact same pending event to verified; rejected events are terminal.
create or replace function public.record_pending_affiliate_conversion(
  p_broker_name text,
  p_provider_event_id text,
  p_click_token_hash text,
  p_evidence_reference text,
  p_provider_event_at timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_click public.affiliate_clicks%rowtype;
  v_event public.affiliate_conversion_events%rowtype;
  v_eligible boolean;
begin
  if p_broker_name not in ('upstox','fyers','angel_one')
     or p_provider_event_id is null or length(p_provider_event_id) not between 1 and 200
     or p_click_token_hash !~ '^[a-f0-9]{64}$'
     or p_evidence_reference is null or length(trim(p_evidence_reference)) not between 1 and 240
     or p_provider_event_at is null then
    raise exception 'invalid affiliate pending evidence' using errcode = '22023';
  end if;

  select * into v_click
    from public.affiliate_clicks
   where broker_name = p_broker_name and click_token_hash = p_click_token_hash
   for update;
  if not found then
    return jsonb_build_object('status','unattributed','rewardIssued',false);
  end if;

  v_eligible := p_provider_event_at >= v_click.clicked_at
    and p_provider_event_at <= v_click.attribution_expires_at;

  insert into public.affiliate_conversion_events(
    broker_name,provider_event_id,affiliate_click_id,user_id,conversion_status,
    evidence_reference,provider_event_at,verified_at
  ) values (
    p_broker_name,p_provider_event_id,v_click.id,v_click.user_id,
    case when v_eligible then 'pending' else 'rejected' end,
    trim(p_evidence_reference),p_provider_event_at,null
  ) on conflict (broker_name,provider_event_id) do nothing
  returning * into v_event;

  if not found then
    return jsonb_build_object('status','duplicate_event','rewardIssued',false);
  end if;

  return jsonb_build_object(
    'status',case when v_eligible then 'pending_review' else 'outside_attribution_window' end,
    'rewardIssued',false,'conversionId',v_event.id
  );
end;
$$;

create or replace function public.record_verified_affiliate_conversion(
  p_broker_name text,
  p_provider_event_id text,
  p_click_token_hash text,
  p_evidence_reference text,
  p_provider_event_at timestamptz,
  p_verified_at timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_click public.affiliate_clicks%rowtype;
  v_event public.affiliate_conversion_events%rowtype;
  v_inserted boolean := false;
  v_reward_inserted boolean := false;
  v_eligible boolean := false;
  v_existing_status text;
begin
  if p_broker_name not in ('upstox','fyers','angel_one')
     or p_provider_event_id is null or length(p_provider_event_id) not between 1 and 200
     or p_click_token_hash !~ '^[a-f0-9]{64}$'
     or p_evidence_reference is null or length(trim(p_evidence_reference)) not between 1 and 240
     or p_provider_event_at is null or p_verified_at is null
     or p_verified_at < p_provider_event_at then
    raise exception 'invalid affiliate conversion evidence' using errcode = '22023';
  end if;

  select * into v_click
    from public.affiliate_clicks
   where broker_name = p_broker_name and click_token_hash = p_click_token_hash
   for update;
  if not found then
    return jsonb_build_object('status','unattributed','rewardIssued',false);
  end if;

  v_eligible := p_provider_event_at >= v_click.clicked_at
    and p_provider_event_at <= v_click.attribution_expires_at;

  if not v_eligible then
    insert into public.affiliate_conversion_events(
      broker_name,provider_event_id,affiliate_click_id,user_id,conversion_status,
      evidence_reference,provider_event_at,verified_at
    ) values (
      p_broker_name,p_provider_event_id,v_click.id,v_click.user_id,'rejected',
      trim(p_evidence_reference),p_provider_event_at,null
    ) on conflict (broker_name,provider_event_id) do nothing
    returning * into v_event;
    if not found then
      return jsonb_build_object('status','duplicate_event','rewardIssued',false);
    end if;
    return jsonb_build_object('status','outside_attribution_window','rewardIssued',false,'conversionId',v_event.id);
  end if;

  -- A pending event may be promoted only when its broker, event ID, click and
  -- provider timestamp all match. A rejected or already-verified event is terminal.
  insert into public.affiliate_conversion_events as existing(
    broker_name,provider_event_id,affiliate_click_id,user_id,conversion_status,
    evidence_reference,provider_event_at,verified_at
  ) values (
    p_broker_name,p_provider_event_id,v_click.id,v_click.user_id,'verified',
    trim(p_evidence_reference),p_provider_event_at,p_verified_at
  )
  on conflict (broker_name,provider_event_id) do update
    set conversion_status='verified',
        evidence_reference=excluded.evidence_reference,
        verified_at=excluded.verified_at,
        updated_at=now()
    where existing.conversion_status='pending'
      and existing.affiliate_click_id=excluded.affiliate_click_id
      and existing.user_id=excluded.user_id
      and existing.provider_event_at=excluded.provider_event_at
  returning * into v_event;
  v_inserted := found;

  if not v_inserted then
    select conversion_status into v_existing_status
      from public.affiliate_conversion_events
     where broker_name=p_broker_name and provider_event_id=p_provider_event_id;
    return jsonb_build_object(
      'status',case when v_existing_status='verified' then 'duplicate_event' else 'duplicate_or_terminal_event' end,
      'rewardIssued',false
    );
  end if;

  insert into public.premium_entitlements(
    user_id,source,source_reference,status,starts_at,ends_at
  ) values (
    v_click.user_id,'affiliate_conversion',
    'affiliate_conversion:' || p_broker_name || ':' || p_provider_event_id,
    'active',p_verified_at,p_verified_at + interval '90 days'
  ) on conflict (source_reference) do nothing;
  v_reward_inserted := found;

  return jsonb_build_object(
    'status',case when v_reward_inserted then 'verified_reward_issued' else 'duplicate_reward' end,
    'rewardIssued',v_reward_inserted,'conversionId',v_event.id,
    'rewardStartsAt',case when v_reward_inserted then p_verified_at else null end,
    'rewardEndsAt',case when v_reward_inserted then p_verified_at + interval '90 days' else null end
  );
end;
$$;

-- Provider-authenticated rejection is retained for reporting/audit and is terminal.
create or replace function public.record_rejected_affiliate_conversion(
  p_broker_name text,
  p_provider_event_id text,
  p_click_token_hash text,
  p_evidence_reference text,
  p_provider_event_at timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $
declare
  v_click public.affiliate_clicks%rowtype;
  v_event public.affiliate_conversion_events%rowtype;
begin
  if p_broker_name not in ('upstox','fyers','angel_one')
     or p_provider_event_id is null or length(p_provider_event_id) not between 1 and 200
     or p_click_token_hash !~ '^[a-f0-9]{64}(text,text,text,text,timestamptz) from public,anon,authenticated;
revoke all on function public.record_verified_affiliate_conversion(text,text,text,text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.record_pending_affiliate_conversion(text,text,text,text,timestamptz) to service_role;
revoke all on function public.record_rejected_affiliate_conversion(text,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.record_rejected_affiliate_conversion(text,text,text,text,timestamptz) to service_role;
grant execute on function public.record_verified_affiliate_conversion(text,text,text,text,timestamptz,timestamptz) to service_role;

     or p_evidence_reference is null or length(trim(p_evidence_reference)) not between 1 and 240
     or p_provider_event_at is null then
    raise exception 'invalid affiliate rejection evidence' using errcode = '22023';
  end if;

  select * into v_click
    from public.affiliate_clicks
   where broker_name = p_broker_name and click_token_hash = p_click_token_hash
   for update;
  if not found then
    return jsonb_build_object('status','unattributed','rewardIssued',false);
  end if;

  insert into public.affiliate_conversion_events as existing(
    broker_name,provider_event_id,affiliate_click_id,user_id,conversion_status,
    evidence_reference,provider_event_at,verified_at
  ) values (
    p_broker_name,p_provider_event_id,v_click.id,v_click.user_id,'rejected',
    trim(p_evidence_reference),p_provider_event_at,null
  )
  on conflict (broker_name,provider_event_id) do update
    set conversion_status='rejected',
        evidence_reference=excluded.evidence_reference,
        verified_at=null,
        updated_at=now()
    where existing.conversion_status='pending'
      and existing.affiliate_click_id=excluded.affiliate_click_id
      and existing.user_id=excluded.user_id
      and existing.provider_event_at=excluded.provider_event_at
  returning * into v_event;

  if not found then
    return jsonb_build_object('status','duplicate_or_terminal_event','rewardIssued',false);
  end if;

  return jsonb_build_object('status','rejected','rewardIssued',false,'conversionId',v_event.id);
end;
$;

revoke all on function public.record_pending_affiliate_conversion(text,text,text,text,timestamptz) from public,anon,authenticated;
revoke all on function public.record_verified_affiliate_conversion(text,text,text,text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.record_pending_affiliate_conversion(text,text,text,text,timestamptz) to service_role;
grant execute on function public.record_verified_affiliate_conversion(text,text,text,text,timestamptz,timestamptz) to service_role;
