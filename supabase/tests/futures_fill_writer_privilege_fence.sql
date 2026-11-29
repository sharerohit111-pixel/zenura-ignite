-- Verify that Futures fills can only be appended by canonical SECURITY DEFINER RPCs.
-- Run after the full migration set in disposable PostgreSQL only.
DO $futures_fill_writer_acl$
DECLARE
  v_market_rpc regprocedure;
  v_limit_rpc regprocedure;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.paper_futures_fills')) THEN
    RAISE EXCEPTION 'Futures fills RLS is disabled';
  END IF;

  IF NOT has_table_privilege('service_role','public.paper_futures_fills','SELECT') THEN
    RAISE EXCEPTION 'service_role is missing required Futures fill SELECT';
  END IF;
  IF has_table_privilege('service_role','public.paper_futures_fills','INSERT')
     OR has_table_privilege('service_role','public.paper_futures_fills','UPDATE')
     OR has_table_privilege('service_role','public.paper_futures_fills','DELETE')
     OR has_table_privilege('service_role','public.paper_futures_fills','TRUNCATE') THEN
    RAISE EXCEPTION 'service_role can bypass the atomic Futures fill writer';
  END IF;
  IF has_table_privilege('anon','public.paper_futures_fills','SELECT')
     OR has_table_privilege('authenticated','public.paper_futures_fills','SELECT')
     OR has_table_privilege('anon','public.paper_futures_fills','INSERT')
     OR has_table_privilege('authenticated','public.paper_futures_fills','INSERT')
     OR has_table_privilege('anon','public.paper_futures_fills','UPDATE')
     OR has_table_privilege('authenticated','public.paper_futures_fills','UPDATE')
     OR has_table_privilege('anon','public.paper_futures_fills','DELETE')
     OR has_table_privilege('authenticated','public.paper_futures_fills','DELETE')
     OR has_table_privilege('anon','public.paper_futures_fills','TRUNCATE')
     OR has_table_privilege('authenticated','public.paper_futures_fills','TRUNCATE') THEN
    RAISE EXCEPTION 'A client role has direct access to private Futures fills';
  END IF;

  v_market_rpc:=to_regprocedure(
    'public.execute_paper_futures_market_order(uuid,text,uuid,text,text,text,text,text,date,integer,integer,text,text,integer,bigint,bigint,bigint,bigint,bigint)'
  );
  v_limit_rpc:=to_regprocedure(
    'public.execute_paper_futures_limit_fill(text,text,integer,integer,bigint,bigint,bigint,integer,integer,bigint,bigint,bigint)'
  );
  IF v_market_rpc IS NULL OR v_limit_rpc IS NULL THEN
    RAISE EXCEPTION 'Canonical Futures MARKET/LIMIT fill RPC is missing';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=v_market_rpc)
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid=v_limit_rpc) THEN
    RAISE EXCEPTION 'Canonical Futures fill RPCs must be SECURITY DEFINER';
  END IF;
  IF NOT has_function_privilege('service_role',v_market_rpc,'EXECUTE')
     OR NOT has_function_privilege('service_role',v_limit_rpc,'EXECUTE') THEN
    RAISE EXCEPTION 'service_role is missing canonical Futures fill RPC execution';
  END IF;
  IF has_function_privilege('anon',v_market_rpc,'EXECUTE')
     OR has_function_privilege('authenticated',v_market_rpc,'EXECUTE')
     OR has_function_privilege('anon',v_limit_rpc,'EXECUTE')
     OR has_function_privilege('authenticated',v_limit_rpc,'EXECUTE') THEN
    RAISE EXCEPTION 'A client role can execute a server-only Futures fill RPC';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid=to_regclass('public.paper_futures_fills')
      AND tgname='paper_futures_fills_append_only'
      AND NOT tgisinternal
  ) THEN
    RAISE EXCEPTION 'Futures fill append-only trigger is missing';
  END IF;
END
$futures_fill_writer_acl$;
