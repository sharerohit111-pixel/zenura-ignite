\set ON_ERROR_STOP on
-- Disposable PostgreSQL integration test for affiliate attribution and reward idempotency.
INSERT INTO auth.users(id) VALUES ('91919191-9191-4191-8191-919191919191');

INSERT INTO public.affiliate_clicks(
  id,user_id,broker_name,campaign_key,click_token_hash,clicked_at,attribution_expires_at
) VALUES
('91919191-9191-4191-8191-919191919192','91919191-9191-4191-8191-919191919191','upstox','demat-account-opening',repeat('a',64),'2026-01-01T00:00:00Z','2026-04-01T00:00:00Z'),
('91919191-9191-4191-8191-919191919193','91919191-9191-4191-8191-919191919191','fyers','demat-account-opening',repeat('b',64),'2026-01-01T00:00:00Z','2026-04-01T00:00:00Z');

DO $affiliate_test$
DECLARE
  result jsonb;
  reward_count integer;
  v_conversion_status text;
BEGIN
  result := public.record_verified_affiliate_conversion(
    'upstox','provider-event-1',repeat('a',64),'partner-evidence-1',
    '2026-02-01T00:00:00Z','2026-02-02T00:00:00Z'
  );
  IF result->>'status' <> 'verified_reward_issued'
     OR result->>'rewardIssued' <> 'true' THEN
    RAISE EXCEPTION 'Eligible verified conversion did not issue exactly one reward: %',result;
  END IF;

  SELECT count(*) INTO reward_count FROM public.premium_entitlements
   WHERE source_reference='affiliate_conversion:upstox:provider-event-1'
     AND user_id='91919191-9191-4191-8191-919191919191'
     AND status='active'
     AND ends_at=starts_at+interval '90 days';
  IF reward_count <> 1 THEN
    RAISE EXCEPTION 'Verified conversion must create one exact 90-day entitlement, found %',reward_count;
  END IF;

  result := public.record_verified_affiliate_conversion(
    'upstox','provider-event-1',repeat('a',64),'partner-evidence-1',
    '2026-02-01T00:00:00Z','2026-02-02T00:00:00Z'
  );
  IF result->>'status' <> 'duplicate_event'
     OR result->>'rewardIssued' <> 'false' THEN
    RAISE EXCEPTION 'Duplicate provider event was not rejected: %',result;
  END IF;

  result := public.record_verified_affiliate_conversion(
    'fyers','provider-event-outside-window',repeat('b',64),'partner-evidence-2',
    '2026-04-02T00:00:00Z','2026-04-03T00:00:00Z'
  );
  IF result->>'status' <> 'outside_attribution_window'
     OR result->>'rewardIssued' <> 'false' THEN
    RAISE EXCEPTION 'Conversion outside 90-day attribution window was rewarded: %',result;
  END IF;

  SELECT conversion_status INTO v_conversion_status
    FROM public.affiliate_conversion_events
   WHERE broker_name='fyers' AND provider_event_id='provider-event-outside-window';
  IF v_conversion_status <> 'rejected' THEN
    RAISE EXCEPTION 'Out-of-window evidence must be recorded as rejected, found %',v_conversion_status;
  END IF;

  SELECT count(*) INTO reward_count FROM public.affiliate_conversion_events
   WHERE user_id='91919191-9191-4191-8191-919191919191'
     AND conversion_status='verified';
  IF reward_count <> 1 THEN
    RAISE EXCEPTION 'Only the in-window event may count as verified, found %',reward_count;
  END IF;

  SELECT count(*) INTO reward_count FROM public.premium_entitlements
   WHERE user_id='91919191-9191-4191-8191-919191919191'
     AND source='affiliate_conversion';
  IF reward_count <> 1 THEN
    RAISE EXCEPTION 'Out-of-window conversion must not create another entitlement, found %',reward_count;
  END IF;
END
$affiliate_test$;
