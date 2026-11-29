-- Draft-only privilege fence for all cross-asset portfolio receipt writers.
-- Every supported write path is a SECURITY DEFINER RPC owned by the migration
-- role; the gateway service_role only needs reads plus narrowly scoped worker
-- cursor/metadata updates. Direct service_role table writes bypass account-version
-- fencing and therefore must not be granted.
--
-- No application worker, order endpoint, or reconciliation script writes these
-- tables directly. Workers read order/fill rows and invoke atomic RPCs.

-- Reassert the exact runtime gateway ACLs instead of relying on project-wide
-- default privileges. This is important on Supabase projects where service_role
-- may receive broad default table grants for objects created by postgres.
REVOKE ALL ON TABLE
  public.upstox_connections,
  public.paper_market_worker_state,
  public.paper_orders,
  public.paper_protective_orders,
  public.paper_equity_positions
  FROM service_role;
GRANT SELECT ON TABLE
  public.upstox_connections,
  public.paper_market_worker_state,
  public.paper_orders,
  public.paper_protective_orders,
  public.paper_equity_positions
  TO service_role;
GRANT UPDATE ON TABLE
  public.paper_market_worker_state,
  public.paper_protective_orders
  TO service_role;

-- Account and position/order tables not used directly by gateway workers are
-- RPC-only for service_role; their SECURITY DEFINER owners perform all mutations.
REVOKE ALL ON TABLE
  public.paper_accounts,
  public.paper_derivative_positions,
  public.paper_derivative_orders,
  public.paper_futures_positions
  FROM service_role;

-- Gateway worker scans pending Futures LIMIT orders and reads existing fills.
REVOKE ALL ON TABLE public.paper_futures_orders FROM service_role;
GRANT SELECT ON TABLE public.paper_futures_orders TO service_role;

-- Futures fills are inserted only inside execute_paper_futures_limit_fill().
REVOKE ALL ON TABLE public.paper_futures_fills FROM service_role;
GRANT SELECT ON TABLE public.paper_futures_fills TO service_role;

-- Options LIMIT worker reads orders/fills; submit, release, fill and expiry
-- mutations are performed by their SECURITY DEFINER lifecycle RPCs.
REVOKE ALL ON TABLE public.paper_option_limit_orders,
  public.paper_option_limit_fills FROM service_role;
GRANT SELECT ON TABLE public.paper_option_limit_orders,
  public.paper_option_limit_fills TO service_role;
REVOKE ALL ON SEQUENCE public.paper_option_limit_fills_fill_id_seq FROM service_role;

-- Equity execution and cash-ledger rows are inserted atomically by the
-- SECURITY DEFINER MARKET/LIMIT wrappers, never by a direct serviceDb insert.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.paper_equity_fills, public.paper_equity_cash_ledger
  FROM service_role;
GRANT SELECT ON TABLE public.paper_equity_fills,
  public.paper_equity_cash_ledger TO service_role;

-- Options expiry settlement rows are written by the SECURITY DEFINER settlement RPC.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON TABLE public.paper_option_expiry_settlements FROM service_role;
GRANT SELECT ON TABLE public.paper_option_expiry_settlements TO service_role;

-- Futures risk/settlement state and immutable accounting events are only mutated
-- by SECURITY DEFINER MTM, margin-refresh, close and fill-trigger paths.
-- No direct service_role table access is used by the gateway.
REVOKE ALL ON TABLE public.paper_futures_settlement_state,
  public.paper_futures_risk_state,
  public.paper_futures_risk_events
  FROM service_role;

COMMENT ON TABLE public.paper_futures_fills IS
  'Private append-only simulation fill ledger. Service role is read-only; inserts occur only inside atomic SECURITY DEFINER RPCs.';
COMMENT ON TABLE public.paper_option_limit_fills IS
  'Private append-only simulation fill ledger. Service role is read-only; inserts occur only inside atomic SECURITY DEFINER RPCs.';
