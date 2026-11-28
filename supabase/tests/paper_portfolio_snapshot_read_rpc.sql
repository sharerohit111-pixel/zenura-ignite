-- Run after all ordered Paper Trading migrations in disposable PostgreSQL.
-- Verifies auth.uid scoping, single-statement snapshot metadata and separation of
-- execution fills from their paired cash-ledger evidence.
begin;

insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222')
on conflict(id) do nothing;

insert into public.paper_accounts(user_id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222')
on conflict(user_id) do nothing;

insert into public.paper_orders(
 order_id,user_id,request_fingerprint,instrument_key,trading_symbol,exchange,
 side,product,order_type,status,quantity,execution_price_paise,gross_paise,
 realized_pnl_paise,quote_timestamp_ms,quote_age_ms,reservation_released,
 simulation_only,filled_at
) values (
 repeat('a',64),'11111111-1111-4111-8111-111111111111',repeat('b',64),
 'MOCK|NSE|SNAP','SNAP','NSE','BUY','DELIVERY','MARKET','FILLED',2,
 10000,20000,0,1764300000000,1000,true,true,statement_timestamp()
);

insert into public.paper_equity_fills(
 user_id,order_id,execution_id,instrument_key,exchange,product,side,
 quantity,execution_price_paise,gross_paise,charges_paise,charges_breakdown,
 cash_delta_paise,realized_pnl_paise,quote_timestamp_ms
) values (
 '11111111-1111-4111-8111-111111111111',repeat('a',64),'market:'||repeat('a',64),
 'MOCK|NSE|SNAP','NSE','DELIVERY','BUY',2,10000,20000,50,'{}'::jsonb,
 -20050,0,1764300000000
);

update public.paper_accounts
 set cash_paise=99979950,version=version+1
 where user_id='11111111-1111-4111-8111-111111111111';

insert into public.paper_equity_positions(
 user_id,product,instrument_key,trading_symbol,exchange,quantity,
 average_price_paise,cost_basis_paise,reserved_quantity
) values
 ('11111111-1111-4111-8111-111111111111','DELIVERY','MOCK|NSE|SNAP','SNAP','NSE',2,10000,20000,0),
 ('22222222-2222-4222-8222-222222222222','DELIVERY','MOCK|NSE|OTHER','OTHER','NSE',1,20000,20000,0);

insert into public.paper_equity_cash_ledger(
 user_id,order_id,fill_id,event_key,event_type,cash_delta_paise,
 reserved_cash_delta_paise,cash_balance_after_paise,reserved_cash_after_paise,metadata
)
select f.user_id,f.order_id,f.fill_id,'market-cash:'||f.order_id,'TRADE_DEBIT',
 f.cash_delta_paise,0,99979950,0,'{"simulation_only":true}'::jsonb
from public.paper_equity_fills f where f.order_id=repeat('a',64);

insert into public.paper_futures_positions(
 user_id,instrument_key,trading_symbol,exchange,segment,expiry,product,
 lot_size,tick_size_paise,net_quantity,average_price_paise,reserved_margin_paise,
 realized_pnl_paise,reserved_close_quantity
) values (
 '11111111-1111-4111-8111-111111111111','MOCK|NSE_FO|FUT','SNAP FUT','NSE','NSE_FO',
 current_date+7,'INTRADAY',1,5,1,10000,0,1000,0
);

insert into public.paper_futures_risk_events(
 user_id,event_key,payload_sha256,event_type,instrument_key,contract_expiry,
 signed_quantity,price_paise,prior_basis_price_paise,cash_delta_paise,
 margin_delta_paise,realized_pnl_delta_paise,charges_paise,source_type,
 source_reference,source_sha256,source_timestamp_ms
) values (
 '11111111-1111-4111-8111-111111111111','snapshot-test-mtm',repeat('c',64),
 'DAILY_MTM','MOCK|NSE_FO|FUT',current_date+7,1,11000,10000,1000,0,1000,0,
 'DISPOSABLE_TEST','https://www.nseindia.com/test',repeat('d',64),1764300000000
);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',true);

do $snapshot_user_one$
declare
 v_snapshot jsonb;
begin
 v_snapshot:=public.get_paper_portfolio_snapshot();
 if v_snapshot->>'ledgerReconciled'<>'false' then
   raise exception 'Portfolio RPC must never assert ledger reconciliation';
 end if;
 if v_snapshot->>'snapshotConsistency'<>'statement_snapshot' then
   raise exception 'Portfolio RPC must expose its statement-level snapshot boundary';
 end if;
 if jsonb_array_length(v_snapshot#>'{assets,EQUITY,executions}')<>1 then
   raise exception 'Equity fill must appear exactly once as an execution';
 end if;
 if jsonb_array_length(v_snapshot#>'{assets,EQUITY,accountingEvents}')<>1 then
   raise exception 'Paired equity cash-ledger evidence must remain in accounting events';
 end if;
 if v_snapshot#>>'{assets,EQUITY,coverage,executions,complete}'<>'true'
    or v_snapshot#>>'{assets,EQUITY,coverage,accountingEvents,complete}'<>'true' then
   raise exception 'Consistent fill and cash-ledger source rows must prove complete coverage';
 end if;
 if jsonb_array_length(v_snapshot#>'{assets,FUTURES,accountingEvents}')<>1 then
   raise exception 'Futures MTM must remain a separate accounting event';
 end if;
 if jsonb_array_length(v_snapshot#>'{assets,EQUITY,positions}')<>1 then
   raise exception 'Authenticated user must see exactly their own Equity position';
 end if;
 if (v_snapshot#>>'{account,cashPaise}')::bigint<>99979950 then
   raise exception 'Authenticated snapshot returned an unexpected account balance';
 end if;
 if position('11111111-1111-4111-8111-111111111111' in v_snapshot::text)>0 then
   raise exception 'Snapshot identifier/payload must not expose the auth user ID';
 end if;
end
$snapshot_user_one$;

reset role;

-- A filled order without a fill receipt and a fill without its matching cash-ledger
-- event must downgrade stream coverage rather than presenting lifetime P&L as complete.
insert into public.paper_orders(
 order_id,user_id,request_fingerprint,instrument_key,trading_symbol,exchange,
 side,product,order_type,status,quantity,execution_price_paise,gross_paise,
 realized_pnl_paise,quote_timestamp_ms,quote_age_ms,reservation_released,
 simulation_only,filled_at
) values
 (repeat('e',64),'11111111-1111-4111-8111-111111111111',repeat('1',64),
  'MOCK|NSE|UNLEDGERED','UNLEDGERED','NSE','SELL','DELIVERY','MARKET','FILLED',1,
  11000,11000,1000,1764300000000,1000,true,true,statement_timestamp()),
 (repeat('f',64),'11111111-1111-4111-8111-111111111111',repeat('2',64),
  'MOCK|NSE|NOFILL','NOFILL','NSE','BUY','DELIVERY','MARKET','FILLED',1,
  12000,12000,0,1764300000000,1000,true,true,statement_timestamp());

insert into public.paper_equity_fills(
 user_id,order_id,execution_id,instrument_key,exchange,product,side,
 quantity,execution_price_paise,gross_paise,charges_paise,charges_breakdown,
 cash_delta_paise,realized_pnl_paise,quote_timestamp_ms
) values (
 '11111111-1111-4111-8111-111111111111',repeat('e',64),'unledgered-fill',
 'MOCK|NSE|UNLEDGERED','NSE','DELIVERY','SELL',1,11000,11000,0,'{}'::jsonb,
 11000,1000,1764300000000
);

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}',true);

do $snapshot_incomplete_sources$
declare
 v_snapshot jsonb;
begin
 v_snapshot:=public.get_paper_portfolio_snapshot();
 if v_snapshot#>>'{assets,EQUITY,coverage,executions,complete}'<>'false' then
   raise exception 'Filled Equity order without a fill must downgrade execution coverage';
 end if;
 if v_snapshot#>>'{assets,EQUITY,coverage,accountingEvents,complete}'<>'false' then
   raise exception 'Equity fill without matching cash-ledger evidence must downgrade accounting coverage';
 end if;
 if not (v_snapshot->'diagnostics' @> '["EQUITY_FILLED_ORDER_WITHOUT_FILL_RECEIPT"]'::jsonb) then
   raise exception 'Missing-fill diagnostic was not returned';
 end if;
 if not (v_snapshot->'diagnostics' @> '["EQUITY_FILL_CASH_LEDGER_PARITY_FAILED"]'::jsonb) then
   raise exception 'Cash-ledger parity diagnostic was not returned';
 end if;
end
$snapshot_incomplete_sources$;

reset role;

select set_config('request.jwt.claims','{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated"}',true);

do $snapshot_user_two$
declare
 v_snapshot jsonb;
begin
 v_snapshot:=public.get_paper_portfolio_snapshot();
 if jsonb_array_length(v_snapshot#>'{assets,EQUITY,positions}')<>1 then
   raise exception 'Second user must see exactly their own Equity position';
 end if;
 if v_snapshot#>>'{assets,EQUITY,positions,0,instrumentKey}'<>'MOCK|NSE|OTHER' then
   raise exception 'Cross-user position leaked into the second user snapshot';
 end if;
 if jsonb_array_length(v_snapshot#>'{assets,EQUITY,executions}')<>0 then
   raise exception 'First user execution leaked into the second user snapshot';
 end if;
end
$snapshot_user_two$;

reset role;
rollback;
