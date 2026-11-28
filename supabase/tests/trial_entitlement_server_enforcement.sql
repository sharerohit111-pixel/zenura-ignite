-- Disposable PostgreSQL regression tests for server-only trial and entitlement RPCs.
-- Run only in CI; transaction is rolled back.
BEGIN;
INSERT INTO auth.users(id) VALUES
 ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
 ('ffffffff-ffff-4fff-8fff-ffffffffffff'),
 ('abababab-abab-4bab-8bab-abababababab'),
 ('acacacac-acac-4cac-8cac-acacacacacac'),
 ('adadadad-adad-4dad-8dad-adadadadadad'),
 ('aeaeaeae-aeae-4eae-8eae-aeaeaeaeaeae'),
 ('afafafaf-afaf-4faf-8faf-afafafafafaf'),
 ('b0b0b0b0-b0b0-40b0-80b0-b0b0b0b0b0b0'),
 ('b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1'),
 ('b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2'),
 ('b3b3b3b3-b3b3-43b3-83b3-b3b3b3b3b3b3'),
 ('b4b4b4b4-b4b4-44b4-84b4-b4b4b4b4b4b4'),
 ('b5b5b5b5-b5b5-45b5-85b5-b5b5b5b5b5b5'),
 ('b6b6b6b6-b6b6-46b6-86b6-b6b6b6b6b6b6'),
 ('b7b7b7b7-b7b7-47b7-87b7-b7b7b7b7b7b7');
SET ROLE service_role;
INSERT INTO public.market_data_trials(user_id,started_at,ends_at) VALUES
 ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',clock_timestamp()-interval '1 hour',clock_timestamp()+interval '119 hours'),
 ('ffffffff-ffff-4fff-8fff-ffffffffffff',clock_timestamp()-interval '7 days',clock_timestamp()-interval '2 days'),
 ('abababab-abab-4bab-8bab-abababababab',clock_timestamp()-interval '7 days',clock_timestamp()-interval '2 days');
INSERT INTO public.premium_entitlements(user_id,source,source_reference,status,starts_at,ends_at) VALUES
 ('ffffffff-ffff-4fff-8fff-ffffffffffff','admin_grant','trial-test-active-premium','active',clock_timestamp()-interval '1 day',clock_timestamp()+interval '30 days'),
 ('abababab-abab-4bab-8bab-abababababab','admin_grant','trial-test-revoked-premium','revoked',clock_timestamp()-interval '1 day',clock_timestamp()+interval '30 days');
DO $entitlement_checks$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.resolve_market_data_entitlement('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
  IF r.allowed IS NOT TRUE OR r.tier <> 'free_trial' THEN RAISE EXCEPTION 'Active exact trial was not authorized'; END IF;
  SELECT * INTO r FROM public.resolve_market_data_entitlement('ffffffff-ffff-4fff-8fff-ffffffffffff');
  IF r.allowed IS NOT TRUE OR r.tier <> 'premium' THEN RAISE EXCEPTION 'Active Premium did not override expired trial'; END IF;
  SELECT * INTO r FROM public.resolve_market_data_entitlement('abababab-abab-4bab-8bab-abababababab');
  IF r.allowed IS NOT FALSE OR r.tier <> 'demo' THEN RAISE EXCEPTION 'Revoked Premium/expired trial did not fall back to Demo'; END IF;
  IF has_function_privilege('anon','public.resolve_market_data_entitlement(uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.resolve_market_data_entitlement(uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.resolve_market_data_entitlement(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Entitlement resolver is not service-role-only';
  END IF;
END
$entitlement_checks$;
DO $claim_checks$
DECLARE r record; i integer; v_user uuid; v_hash text:=repeat('c',64);
  v_ids uuid[]:=ARRAY[
   'acacacac-acac-4cac-8cac-acacacacacac'::uuid,
   'aeaeaeae-aeae-4eae-8eae-aeaeaeaeaeae'::uuid,'afafafaf-afaf-4faf-8faf-afafafafafaf'::uuid,
   'b0b0b0b0-b0b0-40b0-80b0-b0b0b0b0b0b0'::uuid,'b1b1b1b1-b1b1-41b1-81b1-b1b1b1b1b1b1'::uuid,
   'b2b2b2b2-b2b2-42b2-82b2-b2b2b2b2b2b2'::uuid,'b3b3b3b3-b3b3-43b3-83b3-b3b3b3b3b3b3'::uuid,
   'b4b4b4b4-b4b4-44b4-84b4-b4b4b4b4b4b4'::uuid,'b5b5b5b5-b5b5-45b5-85b5-b5b5b5b5b5b5'::uuid,
   'b6b6b6b6-b6b6-46b6-86b6-b6b6b6b6b6b6'::uuid];
BEGIN
  SELECT * INTO r FROM public.claim_market_data_trial_server('adadadad-adad-4dad-8dad-adadadadadad',v_hash);
  IF r.claim_status <> 'claimed' OR extract(epoch from (r.ends_at-r.started_at)) <> 432000 THEN
    RAISE EXCEPTION 'Server trial claim did not create an exact five-day database-clock window';
  END IF;
  FOR i IN 1..2 LOOP
    SELECT * INTO r FROM public.claim_market_data_trial_server('adadadad-adad-4dad-8dad-adadadadadad',v_hash);
    IF r.claim_status <> 'already_claimed' THEN RAISE EXCEPTION 'Duplicate trial claim was not rejected'; END IF;
  END LOOP;
  SELECT * INTO r FROM public.claim_market_data_trial_server('adadadad-adad-4dad-8dad-adadadadadad',v_hash);
  IF r.claim_status <> 'rate_limited' THEN RAISE EXCEPTION 'Account claim limit was not enforced'; END IF;

  FOR i IN 1..10 LOOP
    SELECT * INTO r FROM public.claim_market_data_trial_server(v_ids[i],v_hash);
    IF r.claim_status <> 'claimed' THEN RAISE EXCEPTION 'Shared-IP claim % was unexpectedly rejected',i; END IF;
  END LOOP;
  SELECT * INTO r FROM public.claim_market_data_trial_server('b7b7b7b7-b7b7-47b7-87b7-b7b7b7b7b7b7',v_hash);
  IF r.claim_status <> 'ip_rate_limited' THEN RAISE EXCEPTION 'Eleventh account on one keyed IP hash was not blocked'; END IF;
  IF has_function_privilege('anon','public.claim_market_data_trial_server(uuid,text)','EXECUTE')
     OR has_function_privilege('authenticated','public.claim_market_data_trial_server(uuid,text)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.claim_market_data_trial_server(uuid,text)','EXECUTE') THEN
    RAISE EXCEPTION 'Trial claim RPC is not service-role-only';
  END IF;
END
$claim_checks$;
RESET ROLE;
ROLLBACK;
