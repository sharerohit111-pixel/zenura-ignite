-- Read-only authenticated Paper Trading snapshot.
-- All reads execute under one STABLE function statement snapshot. No wallet, order,
-- position, reservation, ledger or reconciliation state is mutated.
create or replace function public.get_paper_portfolio_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_as_of timestamptz := statement_timestamp();
  v_account public.paper_accounts%rowtype;
  v_equity_positions jsonb := '[]'::jsonb;
  v_futures_positions jsonb := '[]'::jsonb;
  v_options_positions jsonb := '[]'::jsonb;
  v_equity_orders jsonb := '[]'::jsonb;
  v_futures_orders jsonb := '[]'::jsonb;
  v_options_orders jsonb := '[]'::jsonb;
  v_equity_exec jsonb := '[]'::jsonb;
  v_futures_exec jsonb := '[]'::jsonb;
  v_options_exec jsonb := '[]'::jsonb;
  v_options_settlements jsonb := '[]'::jsonb;
  v_equity_events jsonb := '[]'::jsonb;
  v_futures_events jsonb := '[]'::jsonb;
  v_equity_coverage jsonb;
  v_futures_coverage jsonb;
  v_options_coverage jsonb;
  v_snapshot_id text;
  v_equity_execution_complete boolean := true;
  v_equity_accounting_complete boolean := true;
  v_futures_execution_complete boolean := true;
  v_options_execution_complete boolean := true;
  v_diagnostics jsonb := '[]'::jsonb;
begin
  if v_user_id is null then
    raise exception 'Authentication is required for the Paper Trading portfolio snapshot.'
      using errcode = '28000';
  end if;

  select * into v_account
    from public.paper_accounts
   where user_id = v_user_id;
  if not found then
    raise exception 'Paper Trading account has not been initialized.'
      using errcode = 'P0002';
  end if;

  v_snapshot_id := md5(v_user_id::text || ':' || v_account.version::text || ':' ||
    to_char(v_as_of at time zone 'UTC', 'YYYYMMDDHH24MISS.US'));

  -- Positions are projections only; never counted as executions.
  select coalesce(jsonb_agg(jsonb_build_object(
    'positionId','EQUITY:'||p.product||':'||p.instrument_key,
    'asset','EQUITY','instrumentKey',p.instrument_key,'side','LONG',
    'quantity',p.quantity,'product',p.product,'tradingSymbol',p.trading_symbol,'exchange',p.exchange,
    'averagePricePaise',p.average_price_paise,'costBasisPaise',p.cost_basis_paise,
    'reservedQuantity',p.reserved_quantity,'updatedAt',p.updated_at,
    'sourceTable','paper_equity_positions','sourceKey',p.product||':'||p.instrument_key
  ) order by p.product,p.instrument_key),'[]'::jsonb)
  into v_equity_positions
  from public.paper_equity_positions p where p.user_id=v_user_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'positionId','FUTURES:'||p.instrument_key,
    'asset','FUTURES','instrumentKey',p.instrument_key,
    'side',case when p.net_quantity>0 then 'LONG' else 'SHORT' end,
    'quantity',abs(p.net_quantity),'signedQuantity',p.net_quantity,
    'product',p.product,'tradingSymbol',p.trading_symbol,'exchange',p.exchange,'segment',p.segment,
    'expiry',p.expiry,'lotSize',p.lot_size,'averagePricePaise',p.average_price_paise,
    'costBasisPaise',(abs(p.net_quantity)::numeric*p.average_price_paise::numeric)::bigint,
    'reservedMarginPaise',p.reserved_margin_paise,
    'realizedPnlPaise',p.realized_pnl_paise,'updatedAt',p.updated_at,
    'sourceTable','paper_futures_positions','sourceKey',p.instrument_key
  ) order by p.instrument_key),'[]'::jsonb)
  into v_futures_positions
  from public.paper_futures_positions p where p.user_id=v_user_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'positionId','OPTIONS:'||p.instrument_key,
    'asset','OPTIONS','instrumentKey',p.instrument_key,'side','LONG',
    'quantity',p.net_quantity,'product','INTRADAY',
    'averagePricePaise',p.average_price_paise,'costBasisPaise',p.cost_basis_paise,
    'instrumentType',p.instrument_type,'tradingSymbol',p.trading_symbol,'exchange',p.exchange,
    'segment',p.segment,'lotSize',p.lot_size,'expiry',p.expiry,
    'reservedQuantity',p.reserved_quantity,'updatedAt',p.updated_at,
    'sourceTable','paper_derivative_positions','sourceKey',p.instrument_key
  ) order by p.instrument_key),'[]'::jsonb)
  into v_options_positions
  from public.paper_derivative_positions p where p.user_id=v_user_id;

  -- Orders are lifecycle records, never trade fills.
  select coalesce(jsonb_agg(jsonb_build_object(
    'orderId','EQUITY:'||o.order_id,'asset','EQUITY','status',o.status,
    'side',o.side,'quantity',o.quantity,
    'filledQuantity',case when o.status='FILLED' then o.quantity else 0 end,
    'remainingQuantity',case when o.status='FILLED' then 0 else o.quantity end,
    'orderType',o.order_type,'product',o.product,
    'createdAt',o.created_at,'updatedAt',o.updated_at,
    'sourceTable','paper_orders','sourceKey',o.order_id
  ) order by o.created_at desc,o.order_id),'[]'::jsonb)
  into v_equity_orders
  from public.paper_orders o where o.user_id=v_user_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'orderId','FUTURES:'||o.order_id,'asset','FUTURES','status',o.status,
    'side',o.side,'quantity',o.quantity,
    'filledQuantity',case when o.order_type='MARKET' and o.status='FILLED' then o.quantity else o.filled_quantity end,
    'remainingQuantity',case when o.order_type='MARKET' and o.status='FILLED' then 0 else o.remaining_quantity end,
    'orderType',o.order_type,
    'product',o.product,'createdAt',o.created_at,'updatedAt',o.updated_at,
    'sourceTable','paper_futures_orders','sourceKey',o.order_id
  ) order by o.created_at desc,o.order_id),'[]'::jsonb)
  into v_futures_orders
  from public.paper_futures_orders o where o.user_id=v_user_id;

  select coalesce(jsonb_agg(x.row_data order by x.created_at desc,x.order_id),'[]'::jsonb)
    into v_options_orders
    from (
      select jsonb_build_object(
        'orderId','OPTIONS:'||o.order_id,'asset','OPTIONS','status',o.status,
        'side',o.side,'quantity',o.quantity,
        'filledQuantity',case when o.status='FILLED' then o.quantity else 0 end,
        'remainingQuantity',case when o.status='FILLED' then 0 else o.quantity end,
        'orderType','MARKET','product','INTRADAY','createdAt',o.created_at,
        'sourceTable','paper_derivative_orders','sourceKey',o.order_id
      ) row_data,o.created_at,o.order_id
      from public.paper_derivative_orders o where o.user_id=v_user_id
      union all
      select jsonb_build_object(
        'orderId','OPTIONS_LIMIT:'||o.order_id,'asset','OPTIONS','status',o.status,
        'side',o.side,'quantity',o.quantity,'filledQuantity',o.filled_quantity,
        'remainingQuantity',o.remaining_quantity,'orderType','LIMIT',
        'product','INTRADAY','createdAt',o.created_at,
        'sourceTable','paper_option_limit_orders','sourceKey',o.order_id
      ),o.created_at,o.order_id
      from public.paper_option_limit_orders o where o.user_id=v_user_id
    ) x;

  -- Equity fill rows are the sole execution source. Cash-ledger entries below
  -- are supporting accounting evidence, never a second fill.
  select coalesce(jsonb_agg(jsonb_build_object(
    'executionId','EQUITY:'||f.fill_id::text,'asset','EQUITY',
    'orderId','EQUITY:'||f.order_id,'side',f.side,'quantity',f.quantity,
    'executionPricePaise',f.execution_price_paise,'grossPaise',f.gross_paise,
    'chargesPaise',f.charges_paise,'realizedPnlPaise',f.realized_pnl_paise,
    'executedAt',f.filled_at,'simulationOnly',true,
    'product',f.product,'instrumentKey',f.instrument_key,
    'sourceTable','paper_equity_fills','sourceKey',f.fill_id::text
  ) order by f.filled_at,f.fill_id),'[]'::jsonb)
  into v_equity_exec
  from public.paper_equity_fills f where f.user_id=v_user_id;

  -- Futures LIMIT fills are executions. MARKET rows are one complete immutable
  -- receipt only because the MARKET RPC stores one FILLED row per execution.
  select coalesce(jsonb_agg(x.row_data order by x.executed_at,x.source_key),'[]'::jsonb)
    into v_futures_exec
    from (
      select jsonb_build_object(
        'executionId','FUTURES_FILL:'||f.fill_id::text,'asset','FUTURES',
        'orderId','FUTURES:'||o.order_id,'side',o.side,'quantity',f.quantity,
        'executionPricePaise',f.execution_price_paise,'grossPaise',f.gross_paise,
        'chargesPaise',f.charges_paise,'realizedPnlPaise',f.realized_pnl_paise,
        'executedAt',f.filled_at,'simulationOnly',f.simulation_only,
        'product',o.product,'instrumentKey',o.instrument_key,
        'sourceTable','paper_futures_fills','sourceKey',f.fill_id::text
      ) row_data,f.filled_at executed_at,f.fill_id::text source_key
      from public.paper_futures_fills f
      join public.paper_futures_orders o on o.order_id=f.order_id and o.user_id=f.user_id
      where f.user_id=v_user_id and o.order_type='LIMIT'
      union all
      select jsonb_build_object(
        'executionId','FUTURES_MARKET:'||o.order_id,'asset','FUTURES',
        'orderId','FUTURES:'||o.order_id,'side',o.side,'quantity',o.quantity,
        'executionPricePaise',o.execution_price_paise,
        'grossPaise',(o.quantity::numeric*o.execution_price_paise::numeric)::bigint,
        'chargesPaise',o.charges_paise,'realizedPnlPaise',o.realized_pnl_paise,
        'executedAt',o.filled_at,'simulationOnly',o.simulation_only,
        'product',o.product,'instrumentKey',o.instrument_key,
        'sourceTable','paper_futures_orders','sourceKey',o.order_id
      ),o.filled_at,o.order_id
      from public.paper_futures_orders o
      where o.user_id=v_user_id and o.order_type='MARKET' and o.status='FILLED'
        and o.execution_price_paise is not null and o.filled_at is not null
    ) x;

  -- Options MARKET receipts and LIMIT child fills are mutually exclusive sources.
  select coalesce(jsonb_agg(x.row_data order by x.executed_at,x.source_key),'[]'::jsonb)
    into v_options_exec
    from (
      select jsonb_build_object(
        'executionId','OPTIONS_MARKET:'||o.order_id,'asset','OPTIONS',
        'orderId','OPTIONS:'||o.order_id,'side',o.side,'quantity',o.quantity,
        'executionPricePaise',o.execution_price_paise,'grossPaise',o.gross_paise,
        'chargesPaise',o.charges_paise,'realizedPnlPaise',o.realized_pnl_paise,
        'executedAt',o.created_at,'simulationOnly',o.simulation_only,
        'product','INTRADAY','instrumentKey',o.instrument_key,
        'sourceTable','paper_derivative_orders','sourceKey',o.order_id
      ) row_data,o.created_at executed_at,o.order_id source_key
      from public.paper_derivative_orders o
      where o.user_id=v_user_id and o.order_type='MARKET' and o.status='FILLED'
      union all
      select jsonb_build_object(
        'executionId','OPTIONS_LIMIT_FILL:'||f.fill_id::text,'asset','OPTIONS',
        'orderId','OPTIONS_LIMIT:'||o.order_id,'side',o.side,'quantity',f.fill_quantity,
        'executionPricePaise',f.execution_price_paise,'grossPaise',f.gross_paise,
        'chargesPaise',f.incremental_charges_paise,'realizedPnlPaise',f.realized_pnl_paise,
        'executedAt',f.created_at,'simulationOnly',f.simulation_only,
        'product','INTRADAY','instrumentKey',o.instrument_key,
        'sourceTable','paper_option_limit_fills','sourceKey',f.fill_id::text
      ),f.created_at,f.fill_id::text
      from public.paper_option_limit_fills f
      join public.paper_option_limit_orders o on o.order_id=f.order_id
      where o.user_id=v_user_id
    ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
    'settlementId',s.settlement_id,'asset','OPTIONS',
    'instrumentKey',s.instrument_key,'instrumentType',s.instrument_type,
    'expiry',s.expiry,'quantity',s.settled_quantity,
    'grossPayoutPaise',s.gross_payout_paise,'chargesPaise',s.exercise_stt_paise,
    'netPayoutPaise',s.net_payout_paise,'realizedPnlPaise',s.realized_pnl_paise,
    'settledAt',to_timestamp(s.settlement_timestamp_ms/1000.0),
    'sourceReference',s.settlement_source,'sourceSha256',s.settlement_source_sha256,
    'simulationOnly',s.simulation_only,
    'sourceTable','paper_option_expiry_settlements','sourceKey',s.settlement_id
  ) order by s.settlement_timestamp_ms,s.settlement_id),'[]'::jsonb)
  into v_options_settlements
  from public.paper_option_expiry_settlements s where s.user_id=v_user_id;

  -- Equity cash ledger and Futures risk events remain accounting evidence,
  -- separate from the execution stream.
  select coalesce(jsonb_agg(jsonb_build_object(
    'eventId',l.ledger_id::text,'asset','EQUITY','eventType',l.event_type,
    'cashDeltaPaise',l.cash_delta_paise,'reservedCashDeltaPaise',l.reserved_cash_delta_paise,
    'eventAt',l.created_at,'orderId',case when l.order_id is null then null else 'EQUITY:'||l.order_id end,
    'executionSourceKey',l.fill_id::text,'simulationOnly',true,
    'sourceTable','paper_equity_cash_ledger','sourceKey',l.ledger_id::text
  ) order by l.created_at,l.ledger_id),'[]'::jsonb)
  into v_equity_events
  from public.paper_equity_cash_ledger l where l.user_id=v_user_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'eventId',e.event_id::text,'asset','FUTURES','eventType',e.event_type,
    'instrumentKey',e.instrument_key,'cashDeltaPaise',e.cash_delta_paise,
    'marginDeltaPaise',e.margin_delta_paise,
    'realizedPnlDeltaPaise',e.realized_pnl_delta_paise,
    'chargesPaise',e.charges_paise,'eventAt',e.created_at,
    'sourceReference',e.source_reference,'sourceSha256',e.source_sha256,
    'simulationOnly',e.simulation_only,
    'sourceTable','paper_futures_risk_events','sourceKey',e.event_id::text
  ) order by e.created_at,e.event_id),'[]'::jsonb)
  into v_futures_events
  from public.paper_futures_risk_events e where e.user_id=v_user_id;

  -- Detect historical/legacy rows that cannot be represented as complete receipts.
  -- Such rows stay visible as diagnostics and suppress lifetime P&L completeness.
  if exists (
    select 1 from public.paper_orders o
     where o.user_id=v_user_id and o.status='FILLED'
       and not exists (
         select 1 from public.paper_equity_fills f
          where f.user_id=o.user_id and f.order_id=o.order_id
       )
  ) then
    v_equity_execution_complete := false;
    v_diagnostics := v_diagnostics || jsonb_build_array('EQUITY_FILLED_ORDER_WITHOUT_FILL_RECEIPT');
  end if;
  if exists (
    select 1 from public.paper_equity_fills f
    join public.paper_orders o on o.order_id=f.order_id
     where f.user_id=v_user_id
       and (o.user_id<>f.user_id or o.side<>f.side or o.product<>f.product
         or o.instrument_key<>f.instrument_key or o.quantity<>f.quantity)
  ) then
    v_equity_execution_complete := false;
    v_diagnostics := v_diagnostics || jsonb_build_array('EQUITY_FILL_ORDER_SOURCE_MISMATCH');
  end if;
  if exists (
    select 1 from public.paper_equity_fills f
     where f.user_id=v_user_id
       and (select count(*) from public.paper_equity_cash_ledger l
             where l.fill_id=f.fill_id and l.user_id=f.user_id
               and l.event_type=case when f.side='BUY' then 'TRADE_DEBIT' else 'TRADE_CREDIT' end
               and l.cash_delta_paise=f.cash_delta_paise)<>1
  ) or exists (
    select 1 from public.paper_equity_cash_ledger l
    join public.paper_equity_fills f on f.fill_id=l.fill_id
     where l.user_id=v_user_id and f.user_id<>l.user_id
  ) then
    v_equity_accounting_complete := false;
    v_diagnostics := v_diagnostics || jsonb_build_array('EQUITY_FILL_CASH_LEDGER_PARITY_FAILED');
  end if;

  if exists (
    select 1 from public.paper_futures_orders o
     where o.user_id=v_user_id and o.order_type='MARKET' and o.status='FILLED'
       and (o.execution_price_paise is null or o.filled_at is null)
  ) or exists (
    select 1 from public.paper_futures_orders o
     where o.user_id=v_user_id and o.order_type='LIMIT'
       and o.filled_quantity<>coalesce((
         select sum(f.quantity) from public.paper_futures_fills f
          where f.user_id=o.user_id and f.order_id=o.order_id
       ),0)
  ) or exists (
    select 1 from public.paper_futures_fills f
    left join public.paper_futures_orders o on o.order_id=f.order_id and o.user_id=f.user_id
     where f.user_id=v_user_id and (o.order_id is null or o.order_type<>'LIMIT')
  ) then
    v_futures_execution_complete := false;
    v_diagnostics := v_diagnostics || jsonb_build_array('FUTURES_EXECUTION_RECEIPT_PARITY_FAILED');
  end if;

  if exists (
    select 1 from public.paper_option_limit_orders o
     where o.user_id=v_user_id
       and o.filled_quantity<>coalesce((
         select sum(f.fill_quantity) from public.paper_option_limit_fills f
          where f.order_id=o.order_id
       ),0)
  ) then
    v_options_execution_complete := false;
    v_diagnostics := v_diagnostics || jsonb_build_array('OPTIONS_LIMIT_FILL_RECEIPT_PARITY_FAILED');
  end if;

  v_equity_coverage := jsonb_build_object(
    'positions',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',jsonb_array_length(v_equity_positions),'evidenceRef','statement_snapshot:paper_equity_positions'),
    'orders',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',jsonb_array_length(v_equity_orders),'evidenceRef','statement_snapshot:paper_orders'),
    'executions',jsonb_build_object('complete',v_equity_execution_complete,'scope',case when v_equity_execution_complete then 'LIFETIME' else 'PARTIAL' end,'rowCount',jsonb_array_length(v_equity_exec),'evidenceRef','statement_snapshot:paper_equity_fills'),
    'settlements',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',0,'evidenceRef','statement_snapshot:no_equity_settlement_table'),
    'accountingEvents',jsonb_build_object('complete',v_equity_accounting_complete,'scope',case when v_equity_accounting_complete then 'LIFETIME' else 'PARTIAL' end,'rowCount',jsonb_array_length(v_equity_events),'evidenceRef','statement_snapshot:paper_equity_cash_ledger')
  );
  v_futures_coverage := jsonb_build_object(
    'positions',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',jsonb_array_length(v_futures_positions),'evidenceRef','statement_snapshot:paper_futures_positions'),
    'orders',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',jsonb_array_length(v_futures_orders),'evidenceRef','statement_snapshot:paper_futures_orders'),
    'executions',jsonb_build_object('complete',v_futures_execution_complete,'scope',case when v_futures_execution_complete then 'LIFETIME' else 'PARTIAL' end,'rowCount',jsonb_array_length(v_futures_exec),'evidenceRef','statement_snapshot:paper_futures_fills+market_orders'),
    'settlements',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',0,'evidenceRef','statement_snapshot:futures_close_events_are_accounting_events'),
    'accountingEvents',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',jsonb_array_length(v_futures_events),'evidenceRef','statement_snapshot:paper_futures_risk_events')
  );
  v_options_coverage := jsonb_build_object(
    'positions',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',jsonb_array_length(v_options_positions),'evidenceRef','statement_snapshot:paper_derivative_positions'),
    'orders',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',jsonb_array_length(v_options_orders),'evidenceRef','statement_snapshot:paper_derivative_orders+paper_option_limit_orders'),
    'executions',jsonb_build_object('complete',v_options_execution_complete,'scope',case when v_options_execution_complete then 'LIFETIME' else 'PARTIAL' end,'rowCount',jsonb_array_length(v_options_exec),'evidenceRef','statement_snapshot:paper_derivative_orders+paper_option_limit_fills'),
    'settlements',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',jsonb_array_length(v_options_settlements),'evidenceRef','statement_snapshot:paper_option_expiry_settlements'),
    'accountingEvents',jsonb_build_object('complete',true,'scope','LIFETIME','rowCount',0,'evidenceRef','statement_snapshot:no_separate_options_accounting_events')
  );

  return jsonb_build_object(
    'snapshotId',v_snapshot_id,'snapshotVersion',v_account.version,'asOf',v_as_of,
    'mode','DUMMY','simulationOnly',true,'ledgerReconciled',false,
    'snapshotConsistency','statement_snapshot',
    'account',jsonb_build_object(
      'currency',v_account.currency,'startingCashPaise',v_account.starting_cash_paise,
      'cashPaise',v_account.cash_paise,'reservedCashPaise',v_account.reserved_cash_paise,
      'reservedMarginPaise',v_account.reserved_margin_paise,
      'marginDeficitPaise',v_account.margin_deficit_paise,
      'version',v_account.version
    ),
    'assets',jsonb_build_object(
      'EQUITY',jsonb_build_object('coverage',v_equity_coverage,'positions',v_equity_positions,'orders',v_equity_orders,'executions',v_equity_exec,'settlements','[]'::jsonb,'accountingEvents',v_equity_events),
      'FUTURES',jsonb_build_object('coverage',v_futures_coverage,'positions',v_futures_positions,'orders',v_futures_orders,'executions',v_futures_exec,'settlements','[]'::jsonb,'accountingEvents',v_futures_events),
      'OPTIONS',jsonb_build_object('coverage',v_options_coverage,'positions',v_options_positions,'orders',v_options_orders,'executions',v_options_exec,'settlements',v_options_settlements,'accountingEvents','[]'::jsonb)
    ),
    'marks',jsonb_build_object('markSetId',null,'asOf',v_as_of,'items','[]'::jsonb),
    'diagnostics',v_diagnostics
  );
end;
$$;

revoke all on function public.get_paper_portfolio_snapshot() from public, anon;
grant execute on function public.get_paper_portfolio_snapshot() to authenticated;
comment on function public.get_paper_portfolio_snapshot() is
  'Read-only authenticated cross-asset Paper Trading snapshot. STABLE function reads share the calling statement snapshot. Never asserts ledger reconciliation; marks are intentionally unavailable until a trusted mark-set adapter is supplied.';
