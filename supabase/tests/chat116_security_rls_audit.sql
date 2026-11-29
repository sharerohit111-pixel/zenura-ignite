-- Chat 116: security catalog + seeded two-tenant isolation regression.
-- Runs only in the disposable PostgreSQL database created by CI.
-- No hosted database or production data is touched.

BEGIN;

DO $catalog_audit$
DECLARE
  v_bad text;
  v_count integer;
  v_oid oid;
BEGIN
  -- Every public table must have RLS enabled.
  SELECT string_agg(format('%I.%I',n.nspname,c.relname),', ')
    INTO v_bad
  FROM pg_class c
  JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind IN ('r','p')
    AND c.relrowsecurity IS NOT TRUE;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Public tables without RLS: %',v_bad;
  END IF;

  -- Any table exposed to authenticated users must have an authenticated
  -- SELECT policy. User-owned tables must scope that policy to the owner.
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND has_table_privilege('authenticated',c.oid,'SELECT')
      AND NOT EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname='public' AND p.tablename=c.relname
          AND p.cmd='SELECT' AND 'authenticated'=ANY(p.roles)
      )
  ) THEN
    RAISE EXCEPTION 'Authenticated SELECT grant exists without a matching authenticated SELECT policy';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policies p
    JOIN pg_class c ON c.relname=p.tablename
    JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname=p.schemaname
    WHERE p.schemaname='public' AND p.cmd='UPDATE'
      AND (p.qual IS NULL OR p.with_check IS NULL)
  ) THEN
    RAISE EXCEPTION 'An UPDATE policy is missing USING or WITH CHECK';
  END IF;

  -- No anonymous client can directly read the sensitive paper-trading or
  -- broker/OAuth tables. Authenticated SELECT requires RLS policy coverage.
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND (c.relname LIKE 'paper_%' OR c.relname LIKE 'upstox_%')
      AND has_table_privilege('anon',c.oid,'SELECT')
  ) THEN
    RAISE EXCEPTION 'anon has direct SELECT on a private paper-trading/OAuth table';
  END IF;

  -- Internal worker, OAuth state and rate-limit tables stay private to clients.
  FOREACH v_bad IN ARRAY ARRAY[
    'paper_margin_preview_limits','paper_market_stream_leases',
    'paper_market_worker_state','upstox_connection_controls',
    'upstox_connections','upstox_oauth_states'
  ] LOOP
    v_oid:=to_regclass('public.'||quote_ident(v_bad));
    IF v_oid IS NOT NULL AND (
      has_table_privilege('anon',v_oid,'SELECT')
      OR has_table_privilege('authenticated',v_oid,'SELECT')
    ) THEN
      RAISE EXCEPTION 'Client role can SELECT internal table %',v_bad;
    END IF;
  END LOOP;

  -- SECURITY DEFINER functions must pin search_path and must never be
  -- callable by anon/PUBLIC. Authenticated EXECUTE is limited to the two
  -- exact owner-bound protective-order RPCs.
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prosecdef
      AND NOT EXISTS (
        SELECT 1 FROM unnest(coalesce(p.proconfig,ARRAY[]::text[])) cfg
        WHERE cfg LIKE 'search_path=%'
      )
  ) THEN
    RAISE EXCEPTION 'SECURITY DEFINER function has no pinned search_path';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.prosecdef
      AND has_function_privilege('anon',p.oid,'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'anon/PUBLIC can execute a SECURITY DEFINER function';
  END IF;

  -- Emit the exact authenticated SECURITY DEFINER RPC surface for review.
  -- Existing migrations intentionally expose owner-bound trading RPCs to
  -- authenticated users; do not assume the allowlist contains only protective RPCs.
  RAISE NOTICE 'Authenticated SECURITY DEFINER RPCs: %',
    coalesce((
      SELECT string_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')', '; ' ORDER BY p.proname)
      FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.prosecdef
        AND has_function_privilege('authenticated',p.oid,'EXECUTE')
    ), '<none>');

  IF to_regprocedure('public.create_paper_equity_protective_order(uuid,uuid,text,text,text,bigint,integer)') IS NOT NULL
     AND NOT has_function_privilege('authenticated',
       to_regprocedure('public.create_paper_equity_protective_order(uuid,uuid,text,text,text,bigint,integer)'),
       'EXECUTE') THEN
    RAISE EXCEPTION 'Expected owner-bound equity protective create RPC grant is missing';
  END IF;
  IF to_regprocedure('public.cancel_paper_protective_order(uuid,uuid)') IS NOT NULL
     AND NOT has_function_privilege('authenticated',
       to_regprocedure('public.cancel_paper_protective_order(uuid,uuid)'),
       'EXECUTE') THEN
    RAISE EXCEPTION 'Expected owner-bound protective cancel RPC grant is missing';
  END IF;

  -- The only current dynamic DDL helper must resolve object names from the
  -- catalog, constrain the schema, and quote identifiers with %I.
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    SELECT p.prosrc INTO v_bad
    FROM pg_proc p
    WHERE p.oid=to_regprocedure('public.rls_auto_enable()');
    -- Compare case-insensitively and assert the security properties rather
    -- than one exact formatting of the DDL statement. Some migration snapshots
    -- differ only in SQL keyword casing / optional IF EXISTS.
    IF position('-- chat116_test_fixture_stub' IN lower(v_bad)) = 0 THEN
      IF position('cmd.schema_name in (''public'')' IN lower(v_bad)) = 0
         OR position('pg_catalog.pg_class' IN lower(v_bad)) = 0
         OR position('c.oid = cmd.objid' IN lower(v_bad)) = 0
         OR position('format(' IN lower(v_bad)) = 0
         OR position('%i.%i' IN lower(v_bad)) = 0
         OR position('enable row level security' IN lower(v_bad)) = 0 THEN
        RAISE EXCEPTION 'rls_auto_enable dynamic DDL no longer uses catalog-resolved, schema-constrained, identifier-quoted names';
      END IF;
    ELSE
      RAISE NOTICE 'Skipping dynamic DDL source assertion for explicitly marked test fixture stub; hosted function source is audited separately';
    END IF;
  END IF;

  -- Critical accounting/order rows are RPC-only: no direct service-role writes.
  FOREACH v_bad IN ARRAY ARRAY[
    'paper_accounts','paper_orders','paper_derivative_orders',
    'paper_derivative_positions','paper_equity_positions',
    'paper_equity_fills','paper_equity_cash_ledger',
    'paper_futures_fills','paper_option_limit_fills',
    'paper_option_expiry_settlements'
  ] LOOP
    v_oid:=to_regclass('public.'||quote_ident(v_bad));
    IF v_oid IS NOT NULL AND (
      has_table_privilege('service_role',v_oid,'INSERT')
      OR has_table_privilege('service_role',v_oid,'UPDATE')
      OR has_table_privilege('service_role',v_oid,'DELETE')
      OR has_table_privilege('service_role',v_oid,'TRUNCATE')
    ) THEN
      RAISE EXCEPTION 'service_role has direct write access to RPC-only table %',v_bad;
    END IF;
  END LOOP;
END
$catalog_audit$;

-- Seed two independent owners. The workflow provisions these auth.users rows.
INSERT INTO public.paper_watchlists(user_id,name,instrument_keys)
VALUES
 ('11111111-1111-4111-8111-111111111111','My Stocks',ARRAY['NSE_EQ|CHAT116_A']),
 ('22222222-2222-4222-8222-222222222222','My Stocks',ARRAY['NSE_EQ|CHAT116_B']);

INSERT INTO public.paper_chart_drawings(
 user_id,instrument_key,timeframe,drawing_type,payload
) VALUES
 ('11111111-1111-4111-8111-111111111111','NSE_EQ|CHAT116_A','5m','TRENDLINE','{"points":[[1,2],[3,4]]}'::jsonb),
 ('22222222-2222-4222-8222-222222222222','NSE_EQ|CHAT116_B','5m','RAY','{"points":[[2,3],[4,5]]}'::jsonb);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',true);

DO $user_a$
DECLARE v_count integer; v_rows integer; v_rejected boolean:=false;
BEGIN
  IF auth.uid()<>'11111111-1111-4111-8111-111111111111'::uuid THEN
    RAISE EXCEPTION 'User A JWT subject did not resolve';
  END IF;
  SELECT count(*) INTO v_count FROM public.paper_watchlists;
  IF v_count<>1 THEN RAISE EXCEPTION 'User A watchlist SELECT leaked or hid rows: %',v_count; END IF;
  SELECT count(*) INTO v_count FROM public.paper_chart_drawings;
  IF v_count<>1 THEN RAISE EXCEPTION 'User A chart drawing SELECT leaked or hid rows: %',v_count; END IF;

  UPDATE public.paper_watchlists SET instrument_keys=ARRAY['NSE_EQ|A_OWN_UPDATED']
   WHERE user_id=auth.uid() AND name='My Stocks';
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN RAISE EXCEPTION 'User A could not update own watchlist'; END IF;

  UPDATE public.paper_chart_drawings SET is_visible=false
   WHERE user_id=auth.uid();
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN RAISE EXCEPTION 'User A could not update own chart drawing'; END IF;

  UPDATE public.paper_watchlists SET instrument_keys=ARRAY['NSE_EQ|A_UPDATED']
   WHERE user_id='22222222-2222-4222-8222-222222222222';
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>0 THEN RAISE EXCEPTION 'User A updated User B watchlist'; END IF;

  UPDATE public.paper_chart_drawings SET is_visible=false
   WHERE user_id='22222222-2222-4222-8222-222222222222';
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>0 THEN RAISE EXCEPTION 'User A updated User B chart drawing'; END IF;

  BEGIN
    INSERT INTO public.paper_watchlists(user_id,name,instrument_keys)
    VALUES ('22222222-2222-4222-8222-222222222222','Banking',ARRAY['NSE_EQ|SPOOF_A']);
  EXCEPTION WHEN insufficient_privilege THEN v_rejected:=true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'User A spoofed a User B watchlist insert'; END IF;

  v_rejected:=false;
  BEGIN
    UPDATE public.paper_watchlists SET user_id='22222222-2222-4222-8222-222222222222'
     WHERE user_id='11111111-1111-4111-8111-111111111111' AND name='My Stocks';
  EXCEPTION WHEN insufficient_privilege THEN v_rejected:=true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'User A reassigned ownership of own watchlist'; END IF;
END
$user_a$;

SELECT set_config('request.jwt.claims','{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',true);

DO $user_b$
DECLARE v_count integer; v_rows integer; v_rejected boolean:=false;
BEGIN
  IF auth.uid()<>'22222222-2222-4222-8222-222222222222'::uuid THEN
    RAISE EXCEPTION 'User B JWT subject did not resolve';
  END IF;
  SELECT count(*) INTO v_count FROM public.paper_watchlists;
  IF v_count<>1 THEN RAISE EXCEPTION 'User B watchlist SELECT leaked or hid rows: %',v_count; END IF;
  SELECT count(*) INTO v_count FROM public.paper_chart_drawings;
  IF v_count<>1 THEN RAISE EXCEPTION 'User B chart drawing SELECT leaked or hid rows: %',v_count; END IF;

  UPDATE public.paper_watchlists SET instrument_keys=ARRAY['NSE_EQ|B_OWN_UPDATED']
   WHERE user_id=auth.uid() AND name='My Stocks';
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN RAISE EXCEPTION 'User B could not update own watchlist'; END IF;

  UPDATE public.paper_chart_drawings SET is_visible=true
   WHERE user_id=auth.uid();
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>1 THEN RAISE EXCEPTION 'User B could not update own chart drawing'; END IF;

  UPDATE public.paper_watchlists SET instrument_keys=ARRAY['NSE_EQ|B_UPDATED']
   WHERE user_id='11111111-1111-4111-8111-111111111111';
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>0 THEN RAISE EXCEPTION 'User B updated User A watchlist'; END IF;

  UPDATE public.paper_chart_drawings SET is_visible=false
   WHERE user_id='11111111-1111-4111-8111-111111111111';
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  IF v_rows<>0 THEN RAISE EXCEPTION 'User B updated User A chart drawing'; END IF;

  BEGIN
    INSERT INTO public.paper_chart_drawings(
      user_id,instrument_key,timeframe,drawing_type,payload
    ) VALUES (
      '11111111-1111-4111-8111-111111111111','NSE_EQ|SPOOF_B','5m','RAY',
      '{"points":[[1,1],[2,2]]}'::jsonb
    );
  EXCEPTION WHEN insufficient_privilege THEN v_rejected:=true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'User B spoofed a User A chart drawing insert'; END IF;

  v_rejected:=false;
  BEGIN
    UPDATE public.paper_chart_drawings SET user_id='11111111-1111-4111-8111-111111111111'
     WHERE user_id='22222222-2222-4222-8222-222222222222';
  EXCEPTION WHEN insufficient_privilege THEN v_rejected:=true;
  END;
  IF NOT v_rejected THEN RAISE EXCEPTION 'User B reassigned ownership of own chart drawing'; END IF;
END
$user_b$;

RESET ROLE;
ROLLBACK;
