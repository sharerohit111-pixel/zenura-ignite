-- Disposable PostgreSQL regression tests for the hardened server-only trial API.
-- Trial creation, duplicate prevention, account/IP throttles and exact duration are
-- covered by trial_entitlement_server_enforcement.sql. This test verifies that
-- browser roles cannot bypass that gateway through the older private RPC or tables.
BEGIN;
INSERT INTO auth.users(id) VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');
INSERT INTO public.market_data_trials(user_id,started_at,ends_at)
VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc',clock_timestamp(),clock_timestamp()+interval '120 hours');
DO $trial_security$
DECLARE
  v_rejected boolean := false;
BEGIN
  IF has_table_privilege('anon','public.market_data_trials','SELECT')
     OR has_table_privilege('authenticated','public.market_data_trials','SELECT')
     OR has_table_privilege('authenticated','public.market_data_trials','INSERT')
     OR has_table_privilege('service_role','public.market_data_trials','UPDATE')
     OR has_table_privilege('service_role','public.market_data_trials','DELETE') THEN
    RAISE EXCEPTION 'Trial table grants are broader than expected';
  END IF;
  IF has_schema_privilege('authenticated','private','USAGE')
     OR has_function_privilege('authenticated','private.claim_market_data_trial()','EXECUTE')
     OR has_function_privilege('anon','private.claim_market_data_trial()','EXECUTE') THEN
    RAISE EXCEPTION 'Browser roles can bypass the server-only trial claim endpoint';
  END IF;
  BEGIN
    UPDATE public.market_data_trials
       SET ends_at = ends_at + interval '1 hour'
     WHERE user_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Immutable trial trigger did not reject mutation';
  END IF;
END
$trial_security$;
ROLLBACK;
