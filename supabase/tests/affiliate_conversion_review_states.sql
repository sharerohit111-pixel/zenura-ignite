\set ON_ERROR_STOP on
-- Runs after the PR #329 base migration and all affiliate conversion migrations.
INSERT INTO auth.users(id) VALUES ('92929292-9292-4292-8292-929292929291');
INSERT INTO public.affiliate_clicks(
 id,user_id,broker_name,campaign_key,click_token_hash,clicked_at,attribution_expires_at
) VALUES (
 '92929292-9292-4292-8292-929292929292',
 '92929292-9292-4292-8292-929292929291',
 'fyers','demat-account-opening',repeat('c',64),
 '2026-01-01T00:00:00Z','2026-04-01T00:00:00Z'
);

DO $affiliate_review_test$
DECLARE
 result jsonb;
 event_status text;
 reward_count integer;
BEGIN
 result := public.record_pending_affiliate_conversion(
  'fyers','fyers-dashboard-row-2026-02',repeat('c',64),
  'operator-reviewed-dashboard-reference','2026-02-10T10:00:00Z'
 );
 IF result->>'status' <> 'pending_review' OR result->>'rewardIssued' <> 'false' THEN
  RAISE EXCEPTION 'Pending evidence must remain pending and issue no reward: %',result;
 END IF;

 SELECT conversion_status INTO event_status
 FROM public.affiliate_conversion_events
 WHERE broker_name='fyers' AND provider_event_id='fyers-dashboard-row-2026-02';
 IF event_status <> 'pending' THEN
  RAISE EXCEPTION 'Pending evidence state was not persisted: %',event_status;
 END IF;

 SELECT count(*) INTO reward_count
 FROM public.premium_entitlements
 WHERE user_id='92929292-9292-4292-8292-929292929291'
   AND source='affiliate_conversion';
 IF reward_count <> 0 THEN
  RAISE EXCEPTION 'Pending evidence must never issue Premium: %',reward_count;
 END IF;

 result := public.record_verified_affiliate_conversion(
  'fyers','fyers-dashboard-row-2026-02',repeat('c',64),
  'operator-approved-provider-evidence','2026-02-10T10:00:00Z',
  '2026-02-11T10:00:00Z'
 );
 IF result->>'status' <> 'verified_reward_issued' OR result->>'rewardIssued' <> 'true' THEN
  RAISE EXCEPTION 'Matching pending event was not promoted atomically: %',result;
 END IF;

 result := public.record_verified_affiliate_conversion(
  'fyers','fyers-dashboard-row-2026-02',repeat('c',64),
  'operator-approved-provider-evidence','2026-02-10T10:00:00Z',
  '2026-02-11T10:00:00Z'
 );
 IF result->>'status' <> 'duplicate_event'
    OR result->>'rewardIssued' <> 'false' THEN
  RAISE EXCEPTION 'Verified event replay was not blocked: %',result;
 END IF;

 SELECT count(*) INTO reward_count
 FROM public.premium_entitlements
 WHERE user_id='92929292-9292-4292-8292-929292929291'
   AND source='affiliate_conversion'
   AND ends_at=starts_at+interval '90 days';
 IF reward_count <> 1 THEN
  RAISE EXCEPTION 'Verified pending event must issue exactly one 90-day reward: %',reward_count;
 END IF;

 result := public.record_pending_affiliate_conversion(
  'fyers','fyers-dashboard-row-outside',repeat('c',64),
  'out-of-window-dashboard-reference','2026-04-02T10:00:00Z'
 );
 IF result->>'status' <> 'outside_attribution_window'
    OR result->>'rewardIssued' <> 'false' THEN
  RAISE EXCEPTION 'Out-of-window evidence must be rejected: %',result;
 END IF;

 result := public.record_verified_affiliate_conversion(
  'fyers','fyers-dashboard-row-outside',repeat('c',64),
  'attempted-replay','2026-04-02T10:00:00Z','2026-04-03T10:00:00Z'
 );
 IF result->>'status' <> 'duplicate_event'
    OR result->>'rewardIssued' <> 'false' THEN
  RAISE EXCEPTION 'Rejected event must not be promoted by replay: %',result;
 END IF;

 SELECT conversion_status INTO event_status
 FROM public.affiliate_conversion_events
 WHERE broker_name='fyers' AND provider_event_id='fyers-dashboard-row-outside';
 IF event_status <> 'rejected' THEN
  RAISE EXCEPTION 'Rejected state must remain terminal: %',event_status;
 END IF;

 result := public.record_pending_affiliate_conversion(
  'fyers','fyers-provider-rejected',repeat('c',64),
  'pending-provider-evidence-reference','2026-02-12T10:00:00Z'
 );
 IF result->>'status' <> 'pending_review' THEN
  RAISE EXCEPTION 'Provider event should enter pending before rejection: %',result;
 END IF;

 result := public.record_rejected_affiliate_conversion(
  'fyers','fyers-provider-rejected',repeat('c',64),
  'authenticated-provider-rejection-reference','2026-02-12T10:00:00Z'
 );
 IF result->>'status' <> 'rejected' OR result->>'rewardIssued' <> 'false' THEN
  RAISE EXCEPTION 'Provider rejection must be persisted without a reward: %',result;
 END IF;

 result := public.record_verified_affiliate_conversion(
  'fyers','fyers-provider-rejected',repeat('c',64),
  'attempted-upgrade-of-rejected-event','2026-02-12T10:00:00Z',
  '2026-02-13T10:00:00Z'
 );
 IF result->>'status' <> 'duplicate_or_terminal_event'
    OR result->>'rewardIssued' <> 'false' THEN
  RAISE EXCEPTION 'Provider-rejected event must remain terminal: %',result;
 END IF;

 SELECT conversion_status INTO event_status
 FROM public.affiliate_conversion_events
 WHERE broker_name='fyers' AND provider_event_id='fyers-provider-rejected';
 IF event_status <> 'rejected' THEN
  RAISE EXCEPTION 'Provider rejection was not retained as rejected: %',event_status;
 END IF;
END
$affiliate_review_test$;
