-- DRAFT ONLY. Depends on 20261129100000_affiliate_premium_entitlements.sql from PR #329.
-- Conversion verification is accepted only from a configured broker adapter that
-- verifies provider authenticity and returns a normalized evidence record.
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

  -- Out-of-window evidence is retained for audit as rejected, never as verified.
  insert into public.affiliate_conversion_events(
    broker_name,provider_event_id,affiliate_click_id,user_id,conversion_status,
    evidence_reference,provider_event_at,verified_at
  ) values (
    p_broker_name,p_provider_event_id,v_click.id,v_click.user_id,
    case when v_eligible then 'verified' else 'rejected' end,
    trim(p_evidence_reference),p_provider_event_at,
    case when v_eligible then p_verified_at else null end
  ) on conflict (broker_name,provider_event_id) do nothing
  returning * into v_event;
  v_inserted := found;

  if not v_inserted then
    return jsonb_build_object('status','duplicate_event','rewardIssued',false);
  end if;

  if not v_eligible then
    return jsonb_build_object('status','outside_attribution_window','rewardIssued',false,'conversionId',v_event.id);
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

revoke all on function public.record_verified_affiliate_conversion(text,text,text,text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.record_verified_affiliate_conversion(text,text,text,text,timestamptz,timestamptz) to service_role;
