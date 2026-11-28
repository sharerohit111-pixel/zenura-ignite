-- Disposable PostgreSQL regression tests for the five-day trial access-control migration.
-- Run only in the CI test database; transaction is rolled back.
BEGIN;

INSERT INTO auth.users(id) VALUES
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
 ('dddddddd-dddd-4ddd-8ddd-dddddddddddd');

SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','cccccccc-cccc-4ccc-8ccc-cccccccccccc',false);
SELECT set_config('request.jwt.claims','{"sub":"cccccccc-cccc-4ccc-8ccc-cccccccccccc","role":"authenticated"}',false);

DO $trial_claim$
DECLARE
  v_result record;
  v_call integer;
BEGIN
  SELECT * INTO v_result FROM private.claim_market_data_trial();
  IF v_result.claim_status <> 'claimed'
     OR v_result.ends_at <> v_result.started_at + interval '5 days' THEN
    RAISE EXCEPTION 'Initial trial was not granted with an exact five-day server window';
  END IF;

  FOR v_call IN 1..2 LOOP
    SELECT * INTO v_result FROM private.claim_market_data_trial();
    IF v_result.claim_status <> 'already_claimed' THEN
      RAISE EXCEPTION 'Duplicate trial claim was not rejected';
    END IF;
  END LOOP;

  SELECT * INTO v_result FROM private.claim_market_data_trial();
  IF v_result.claim_status <> 'rate_limited' THEN
    RAISE EXCEPTION 'Fourth claim attempt was not rate limited';
  END IF;
END
$trial_claim$;

SELECT set_config('request.jwt.claim.sub','dddddddd-dddd-4ddd-8ddd-dddddddddddd',false);
SELECT set_config('request.jwt.claims','{"sub":"dddddddd-dddd-4ddd-8ddd-dddddddddddd","role":"authenticated","is_anonymous":true}',false);
DO $anonymous_claim$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM * FROM private.claim_market_data_trial();
  EXCEPTION WHEN SQLSTATE '28000' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Anonymous account unexpectedly received a trial';
  END IF;
END
$anonymous_claim$;
RESET ROLE;

DO $trial_security$
DECLARE
  v_rejected boolean := false;
BEGIN
  IF (SELECT count(*) FROM public.market_data_trials) <> 1 THEN
    RAISE EXCEPTION 'Trial row count is not exactly one after duplicate/anonymous attempts';
  END IF;
  IF has_table_privilege('anon','public.market_data_trials','SELECT')
     OR has_table_privilege('authenticated','public.market_data_trials','SELECT')
     OR has_table_privilege('authenticated','public.market_data_trials','INSERT')
     OR has_table_privilege('service_role','public.market_data_trials','UPDATE')
     OR has_table_privilege('service_role','public.market_data_trials','DELETE') THEN
    RAISE EXCEPTION 'Trial table grants are broader than expected';
  END IF;
  BEGIN
    UPDATE public.market_data_trials
       SET ends_at = ends_at + interval '1 day'
     WHERE user_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Immutable trial window unexpectedly changed';
  END IF;

  v_rejected := false;
  BEGIN
    DELETE FROM public.market_data_trials
     WHERE user_id='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Immutable trial row was unexpectedly deleted';
  END IF;

  IF (SELECT count(*) FROM public.market_data_trials) <> 1 THEN
    RAISE EXCEPTION 'Trial row count changed after mutation attempts';
  END IF;
  IF has_function_privilege('anon','private.claim_market_data_trial()','EXECUTE')
     OR NOT has_function_privilege('authenticated','private.claim_market_data_trial()','EXECUTE') THEN
    RAISE EXCEPTION 'Trial claim RPC grants are broader or narrower than expected';
  END IF;
END
$trial_security$;

ROLLBACK;
