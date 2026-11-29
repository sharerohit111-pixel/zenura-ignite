-- Disposable PostgreSQL integration test for the authenticated gateway API quota RPC.
BEGIN;
DO $setup$
DECLARE v_user uuid := 'a1150000-0000-4000-8000-000000000115';
BEGIN
  INSERT INTO auth.users(id) VALUES(v_user) ON CONFLICT(id) DO NOTHING;
  UPDATE public.market_api_rate_limit_policies SET capacity=2,window_seconds=60,enabled=true WHERE route_class='read';
  DELETE FROM public.market_api_rate_limit_buckets WHERE user_id=v_user;
END
$setup$;
DO $assertions$
DECLARE v_user uuid := 'a1150000-0000-4000-8000-000000000115';
  v_one jsonb; v_two jsonb; v_three jsonb;
BEGIN
  v_one := public.consume_market_api_rate_limit(v_user,'read');
  v_two := public.consume_market_api_rate_limit(v_user,'read');
  v_three := public.consume_market_api_rate_limit(v_user,'read');
  IF v_one->>'allowed' <> 'true' OR (v_one->>'remaining')::integer <> 1 THEN
    RAISE EXCEPTION 'First API quota reservation was not accepted: %',v_one;
  END IF;
  IF v_two->>'allowed' <> 'true' OR (v_two->>'remaining')::integer <> 0 THEN
    RAISE EXCEPTION 'Second API quota reservation was not accepted: %',v_two;
  END IF;
  IF v_three->>'allowed' <> 'false' OR (v_three->>'retry_after_seconds')::integer < 1 THEN
    RAISE EXCEPTION 'Exhausted API quota was not rejected with retry information: %',v_three;
  END IF;
END
$assertions$;
ROLLBACK;
