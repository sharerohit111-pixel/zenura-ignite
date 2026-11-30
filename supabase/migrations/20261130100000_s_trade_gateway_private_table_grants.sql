-- S-TRADE: repair narrowly scoped gateway grants after broker/OAuth and
-- derivative LIMIT schemas exist. Never expose encrypted provider credentials
-- or worker control tables to anon/authenticated browser roles.

GRANT SELECT ON TABLE public.upstox_connections TO service_role;
GRANT SELECT ON TABLE public.upstox_connection_controls TO service_role;

-- Server-side worker/order access only. Browser access remains governed by the
-- dedicated authenticated SELECT policies in the Options LIMIT schema migration.
GRANT SELECT, INSERT, UPDATE ON TABLE public.paper_option_limit_orders TO service_role;
GRANT SELECT, INSERT ON TABLE public.paper_option_limit_fills TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.paper_option_limit_fills_fill_id_seq TO service_role;

REVOKE ALL ON TABLE public.upstox_connections, public.upstox_connection_controls
  FROM PUBLIC, anon, authenticated;

-- Keep the pre-existing owner-scoped read surface for Options LIMIT history.
GRANT SELECT ON TABLE public.paper_option_limit_orders, public.paper_option_limit_fills
  TO authenticated;

-- The fills ledger is append-only; do not grant UPDATE or DELETE to service_role.
REVOKE UPDATE, DELETE ON TABLE public.paper_option_limit_fills FROM service_role;
