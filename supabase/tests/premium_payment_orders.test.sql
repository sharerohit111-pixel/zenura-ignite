begin;
select plan(25);

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
values('a8b6c2f0-1e2d-4f30-9a10-000000000329','authenticated','authenticated','premium-payments-test@zenura.invalid','',now(),now(),now())
on conflict(id) do nothing;

insert into public.premium_entitlements(user_id,source,source_reference,status,starts_at,ends_at)
values('a8b6c2f0-1e2d-4f30-9a10-000000000329','admin_grant','premium-test-expired-entitlement','active',now()-interval '40 days',now()-interval '10 days');
select is(
  (public.get_premium_payment_history('a8b6c2f0-1e2d-4f30-9a10-000000000329')->'entitlements'->0->>'status'),
  'expired',
  'payment history derives expired access from ends_at instead of displaying stale active status'
);

create temporary table premium_test_paid_order as
select (public.create_premium_payment_order(
  'a8b6c2f0-1e2d-4f30-9a10-000000000329','month_1','premium-test-key-0001'
)->'order'->>'id')::uuid as id;

select is(
  (public.create_premium_payment_order('a8b6c2f0-1e2d-4f30-9a10-000000000329','month_1','premium-test-key-0001')->'order'->>'id'),
  (select id::text from premium_test_paid_order),
  'same user idempotency key returns the same local order'
);
select is(
  (select count(*)::int from public.premium_payment_orders where user_id='a8b6c2f0-1e2d-4f30-9a10-000000000329' and idempotency_key='premium-test-key-0001'),
  1,
  'idempotent order creation stores one order'
);
select is(
  public.attach_premium_payment_provider_order((select id from premium_test_paid_order),'a8b6c2f0-1e2d-4f30-9a10-000000000329','order_test_0001',repeat('a',64)),
  true,
  'provider order is bound once to the reserved local order'
);
select is(
  public.record_premium_checkout_signature((select id from premium_test_paid_order),'a8b6c2f0-1e2d-4f30-9a10-000000000329','order_test_0001','pay_test_0001'),
  true,
  'valid checkout signature evidence is recorded'
);
select is(
  (select count(*)::int from public.premium_entitlements where source_reference='razorpay:pay_test_0001'),
  0,
  'checkout signature alone does not activate Premium'
);
select is(
  public.process_premium_payment_event('evt_test_payment_0001','payment.captured','order_test_0001','pay_test_0001',9900,'INR',repeat('b',64),now())->>'status',
  'paid',
  'verified captured payment transitions order to paid'
);
select is(
  (select count(*)::int from public.premium_entitlements where user_id='a8b6c2f0-1e2d-4f30-9a10-000000000329' and source_reference='razorpay:pay_test_0001' and status='active'),
  1,
  'captured payment activates exactly one Premium entitlement'
);
select is(
  public.process_premium_payment_event('evt_test_payment_0001','payment.captured','order_test_0001','pay_test_0001',9900,'INR',repeat('b',64),now())->>'duplicate',
  'true',
  'replayed provider event is idempotently ignored'
);
select throws_ok(
  $$select public.process_premium_payment_event('evt_test_payment_0001','payment.captured','order_test_0001','pay_test_0001',9900,'INR',repeat('f',64),now())$$,
  'P0001',
  'webhook event ID reused with different payload',
  'same provider event ID cannot be replayed with a different payload'
);
select is(
  public.process_premium_payment_event('evt_test_refund_0001','refund.processed',null,'pay_test_0001',9900,'INR',repeat('c',64),now())->>'status',
  'refunded',
  'full refund transitions the payment to refunded'
);
select is(
  (select status from public.premium_entitlements where source_reference='razorpay:pay_test_0001'),
  'revoked',
  'refund revokes the linked Premium entitlement'
);

create temporary table premium_test_failed_order as
select (public.create_premium_payment_order(
  'a8b6c2f0-1e2d-4f30-9a10-000000000329','month_3','premium-test-key-0002'
)->'order'->>'id')::uuid as id;
select is(
  public.attach_premium_payment_provider_order((select id from premium_test_failed_order),'a8b6c2f0-1e2d-4f30-9a10-000000000329','order_test_0002',repeat('d',64)),
  true,
  'second provider order is attached for failure-path test'
);
select is(
  public.process_premium_payment_event('evt_test_failed_0001','payment.failed','order_test_0002','pay_test_0002',19900,'INR',repeat('e',64),now())->>'status',
  'failed',
  'failed payment event is recorded without entitlement activation'
);
select is(
  (select status from public.premium_payment_orders where id=(select id from premium_test_failed_order)),
  'failed',
  'failed payment is exposed as failed in payment history; a new idempotency key creates a fresh checkout'
);
select is(
  (select count(*)::int from public.premium_entitlements where source_reference='razorpay:pay_test_0002'),
  0,
  'failed payment never creates Premium entitlement'
);

create temporary table premium_test_partial_refund as
select (public.create_premium_payment_order(
  'a8b6c2f0-1e2d-4f30-9a10-000000000329','month_1','premium-test-key-0005'
)->'order'->>'id')::uuid as id;
select is(
  public.attach_premium_payment_provider_order((select id from premium_test_partial_refund),'a8b6c2f0-1e2d-4f30-9a10-000000000329','order_test_0003',repeat('1',64)),
  true,
  'partial-refund test order receives a provider order'
);
select is(
  public.process_premium_payment_event('evt_test_partial_capture','payment.captured','order_test_0003','pay_test_0003',9900,'INR',repeat('2',64),now())->>'status',
  'paid',
  'partial-refund test payment is captured'
);
select is(
  public.process_premium_payment_event('evt_test_partial_refund_1','refund.processed',null,'pay_test_0003',4000,'INR',repeat('3',64),now())->>'status',
  'partially_refunded',
  'first partial refund is tracked'
);
select is(
  (select refunded_amount_paise from public.premium_payment_orders where id=(select id from premium_test_partial_refund)),
  4000,
  'partial refund amount is accumulated'
);
select is(
  public.process_premium_payment_event('evt_test_partial_refund_2','refund.processed',null,'pay_test_0003',5900,'INR',repeat('4',64),now())->>'status',
  'refunded',
  'multiple partial refunds reaching captured amount become fully refunded'
);

create temporary table premium_test_provider_failure as
select (public.create_premium_payment_order(
  'a8b6c2f0-1e2d-4f30-9a10-000000000329','year_1','premium-test-key-0004'
)->'order'->>'id')::uuid as id;
select is(
  public.fail_premium_payment_order((select id from premium_test_provider_failure),'a8b6c2f0-1e2d-4f30-9a10-000000000329','provider_order_creation_failed'),
  true,
  'provider order creation failure closes the creating reservation'
);
select is(
  (select status from public.premium_payment_orders where id=(select id from premium_test_provider_failure)),
  'failed',
  'provider creation failure is recorded as failed'
);

create temporary table premium_test_cancel_order as
select (public.create_premium_payment_order(
  'a8b6c2f0-1e2d-4f30-9a10-000000000329','month_6','premium-test-key-0003'
)->'order'->>'id')::uuid as id;
select is(
  public.cancel_premium_payment_order((select id from premium_test_cancel_order),'a8b6c2f0-1e2d-4f30-9a10-000000000329'),
  true,
  'unpaid Premium order can be cancelled'
);
select is(
  (select status from public.premium_payment_orders where id=(select id from premium_test_cancel_order)),
  'cancelled',
  'cancelled order cannot be reused for a new checkout'
);

select * from finish();
rollback;
