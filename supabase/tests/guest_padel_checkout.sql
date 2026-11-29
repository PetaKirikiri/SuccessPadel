-- Run on a disposable checkout database with the booking migrations installed.
-- All data changes (including fixture prices, policy and bookings) are rolled back.
begin;
create function pg_temp.checkout(args jsonb) returns jsonb language sql as $$
  with body as (select (args||jsonb_build_object('issued',floor(extract(epoch from clock_timestamp()))))::text as payload)
  select public.booking_guest_checkout(payload,encode(extensions.hmac('booking-checkout-v1:'||payload,secret,'sha256'),'hex'))
  from body,booking_private.google_secret where singleton;
$$;
create function pg_temp.reserve(args jsonb) returns jsonb language sql as $$
  with body as (select (args||jsonb_build_object('issued',floor(extract(epoch from clock_timestamp()))))::text as payload)
  select public.booking_guest_calendar(payload,encode(extensions.hmac('booking-guest-v1:'||payload,secret,'sha256'),'hex'))
  from body,booking_private.google_secret where singleton;
$$;
-- A club with no published online cancellation policy can still reserve on
-- account. Staff see rentals, payer balances and the exact terms accepted.
do $$
declare
  visit date:=(now() at time zone 'Asia/Bangkok')::date+10;
  ref uuid:=gen_random_uuid(); legacy uuid:=gen_random_uuid();
  args jsonb; old_args jsonb; response jsonb; b jsonb; rev int; i int;
begin
  delete from public.booking_checkout_policy;
  insert into public.booking_checkout_policy(id) values(1);
  update public.booking_calendar_records set records=jsonb_build_object('success-padel-bookings','[]'::jsonb,
    'success-coach-availability',jsonb_build_array(jsonb_build_object('date',visit,'time','13:00','duration',120,'coach','Bia')),
    'success-pilates-bookings','[]'::jsonb);
  update public.booking_demo_samples set dataset=jsonb_set(dataset,'{bookings}','[]');
  update public.booking_rates set amount=801 where code='outdoorRegular';
  update public.booking_rates set amount=100 where code in ('racketRental','ballRental');
  args:=jsonb_build_object('action','defer','id',ref,'date',visit,'resource',1,'minute',480,'duration',90,'kind','play',
    'name','At club','players',jsonb_build_array('Second guest'),'split',true,'rentals',jsonb_build_object('rackets',1,'balls',1),
    'termsAccepted',true,'termsVersion','0','terms','Court rules fixture','channel','later','requester',repeat('d',64),'expectedPrice',1401.5);
  begin
    perform pg_temp.checkout(args||'{"action":"hold","channel":"creditcard"}');
    raise exception 'Online payment accepted without published terms';
  exception when sqlstate 'PT412' then null; end;
  begin
    perform pg_temp.checkout(args||'{"expectedPrice":1400}');
    raise exception 'Incorrect deferred price accepted';
  exception when sqlstate 'PT412' then null; end;
  begin
    perform pg_temp.checkout(args||'{"termsAccepted":false}');
    raise exception 'Unaccepted terms saved';
  exception when sqlstate 'PT400' then null; end;
  response:=pg_temp.checkout(args);
  assert response @> '{"status":"confirmed","paymentMode":"club","canDefer":false,"totalMinor":140150,"shares":[]}';
  assert response=pg_temp.checkout(args);
  assert response=pg_temp.checkout(args||'{"replayOnly":true}');
  begin
    perform pg_temp.checkout(args||jsonb_build_object('id',gen_random_uuid(),'replayOnly',true));
    raise exception 'Replay-only request created a booking';
  exception when sqlstate 'PT412' then null; end;
  select entry into strict b from public.booking_calendar_records c,jsonb_array_elements(c.records->'success-padel-bookings') entry
    where entry->>'id'=ref::text;
  assert b @> '{"paid":false,"duration":90,"requestedPaymentMethod":"later","price":1401.50,"players":["Second guest"],
    "acceptedTerms":"Court rules fixture","termsVersion":"0","rentals":{"rackets":1,"balls":1},
    "splitPayments":[{"slot":0,"payer":"At club","receivedAt":null,"amount":700.75},{"slot":1,"payer":"Second guest","receivedAt":null,"amount":700.75}]}';
  assert not (b ?| array['cancellationPolicy','paidAt','paymentReference','paidAmount']);
  assert not exists(select from booking_guest.checkout_shares where checkout_id=ref);
  begin
    perform pg_temp.checkout(args||jsonb_build_object('id',gen_random_uuid()));
    raise exception 'Second defer on same court accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform pg_temp.checkout(args||'{"name":"Different person"}');
    raise exception 'Conflicting retry accepted';
  exception when sqlstate 'PT409' then null; end;
  old_args:=jsonb_build_object('action','reserve','activity','padel','date',visit,'resource',2,'minute',600,'kind','play',
    'name','Legacy guest','requester',repeat('d',64),'expectedPrice',801,'id',legacy);
  response:=pg_temp.reserve(old_args);
  assert response=pg_temp.reserve(old_args);
  select entry into strict b from public.booking_calendar_records c,jsonb_array_elements(c.records->'success-padel-bookings') entry
    where entry->>'id'=legacy::text;
  assert b @> '{"paid":false,"price":801,"duration":60}';
  begin
    perform pg_temp.reserve(old_args||jsonb_build_object('id',ref));
    raise exception 'Legacy ID collision accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform pg_temp.checkout(args||jsonb_build_object('id',legacy));
    raise exception 'Staged ID collision accepted';
  exception when sqlstate 'PT409' then null; end;
  update public.booking_checkout_policy set notice_hours=24,early_outcome='credit',late_outcome='no_refund' where id=1
    returning revision into rev;
  args:=args||jsonb_build_object('id',gen_random_uuid(),'kind','coaching','coach','Bia','resource',3,'minute',780,'duration',60,
    'rentals','{}'::jsonb,'expectedPrice',(select amount from public.booking_rates where code='coaching'),'split',false);
  begin
    perform pg_temp.checkout(args);
    raise exception 'Stale deferred terms accepted';
  exception when sqlstate 'PT412' then null; end;
  args:=args||jsonb_build_object('termsVersion',rev::text,'terms','Published fixture');
  response:=pg_temp.checkout(args);
  select entry into strict b from public.booking_calendar_records c,jsonb_array_elements(c.records->'success-padel-bookings') entry
    where entry->>'id'=args->>'id';
  assert b @> '{"activity":"coaching","coach":"Bia","court":"Court 3","acceptedTerms":"Published fixture","paid":false,
    "cancellationPolicy":{"noticeHours":24,"earlyOutcome":"credit","lateOutcome":"no_refund"}}';
  assert not (b ? 'splitPayments');
  begin
    perform pg_temp.checkout(args||jsonb_build_object('id',gen_random_uuid(),'resource',4));
    raise exception 'Coach booked twice across courts';
  exception when sqlstate 'PT409' then null; end;
  for i in 1..3 loop
    perform pg_temp.reserve(old_args||jsonb_build_object('id',gen_random_uuid(),'minute',600+i*60));
  end loop;
  begin
    perform pg_temp.checkout(args||jsonb_build_object('id',gen_random_uuid(),'resource',4,'minute',840));
    raise exception 'Combined rate limit exceeded';
  exception when sqlstate 'PT429' then null; end;
end;
$$;
do $$
<<test>>
declare
  visit date:=(now() at time zone 'Asia/Bangkok')::date+4;
  id uuid:=gen_random_uuid();
  second uuid:=gen_random_uuid();
  args jsonb; result jsonb; calendar jsonb; order1 text; order2 text; policy_rev int;
begin
  update public.booking_checkout_policy set notice_hours=24,early_outcome='refund',late_outcome='no_refund' where public.booking_checkout_policy.id=1
    returning revision into policy_rev;
  update public.booking_calendar_records set records=jsonb_build_object('success-padel-bookings',jsonb_build_array(
    jsonb_build_object('date',visit,'court','Court 1','time','09:30','duration',60)),
    'success-coach-availability',jsonb_build_array(jsonb_build_object('date',visit,'time','07:00','duration',150,'coach','Bia')),
    'success-pilates-bookings','[]'::jsonb);
  update public.booking_demo_samples set dataset=jsonb_set(dataset,'{bookings}','[]');
  update public.booking_rates set amount=801 where code='outdoorRegular';
  update public.booking_rates set amount=100 where code in ('racketRental','ballRental');
  calendar:=pg_temp.reserve(jsonb_build_object('action','calendar','activity','padel','date',visit));
  assert calendar->'rates'->>'ballRental'='100';
  assert exists(select from jsonb_array_elements(calendar->'slots') s where s @> '{"minute":480,"resource":1,"duration":90,"kind":"play"}');
  assert not exists(select from jsonb_array_elements(calendar->'slots') s where s @> '{"minute":480,"resource":1,"duration":120,"kind":"play"}');
  assert not exists(select from jsonb_array_elements(calendar->'slots') s where s @> '{"kind":"play"}' and (s->>'minute')::int%60<>0);
  assert not exists(select from jsonb_array_elements(calendar->'slots') s where s @> '{"kind":"coaching"}' and (s->>'resource')::int<3);
  begin
    perform public.booking_guest_checkout('{"action":"status"}','unsigned');
    raise exception 'Unsigned checkout accepted';
  exception when insufficient_privilege then null; end;
  args:=jsonb_build_object('id',id,'date',visit,'resource',1,'minute',480,'duration',90,'kind','play','name','Guest one',
    'players',jsonb_build_array('Guest two'),'rentals',jsonb_build_object('rackets',1,'balls',1),
    'split',true,'termsAccepted',true,'terms','Local fixture','termsVersion',policy_rev::text,'channel','bank_qrcode',
    'requester',repeat('1',64),'expectedPrice',1401.50);
  result:=pg_temp.checkout(args||'{"action":"quote"}');
  assert (result->>'totalMinor')::int=140150;
  begin
    perform pg_temp.checkout(args||'{"action":"hold","expectedPrice":100}');
    raise exception 'Incorrect quote accepted';
  exception when sqlstate 'PT412' then null; end;
  begin
    perform pg_temp.checkout(args||'{"action":"hold","termsVersion":"old"}');
    raise exception 'Stale policy accepted';
  exception when sqlstate 'PT412' then null; end;
  result:=pg_temp.checkout(args||'{"action":"hold"}');
  assert result->>'status'='pending';
  assert result=pg_temp.checkout(args||'{"action":"hold"}');
  assert (result->'shares'->0->>'amountMinor')::int=70075;
  update public.booking_checkout_policy set notice_hours=48,early_outcome='credit'
    where public.booking_checkout_policy.id=1 returning revision into policy_rev;
  order1:=result->'shares'->0->>'orderId'; order2:=result->'shares'->1->>'orderId';
  begin
    perform pg_temp.checkout(args||jsonb_build_object('action','hold','id',second,'termsVersion',policy_rev::text));
    raise exception 'Two holds acquired for same slot';
  exception when sqlstate 'PT409' then null; end;
  begin
    update public.booking_calendar_records set records=jsonb_set(records,'{success-padel-bookings}',
      records->'success-padel-bookings'||jsonb_build_array(jsonb_build_object('date',visit,'time','09:00','duration',60,'court','Court 1')));
    raise exception 'Staff wrote an overlapping booking';
  exception when sqlstate 'PT409' then null; end;
  result:=pg_temp.checkout(jsonb_build_object('action','startShare','id',id,'index',0)); assert result->>'claimed'='true';
  result:=pg_temp.checkout(jsonb_build_object('action','startShare','id',id,'index',0)); assert result->>'claimed'='false';
  perform pg_temp.checkout(jsonb_build_object('action','bindShare','id',id,'index',0,'orderId',order1,
    'transactionId','fixture-101','paymentUrl','https://example.test/checkout'));
  begin
    perform pg_temp.checkout(jsonb_build_object('action','settle','channel','bank_qrcode','orderId',order1,'transactionId','fixture-101','amountMinor',1));
    raise exception 'Incorrect amount accepted';
  exception when sqlstate 'PT409' then null; end;
  result:=pg_temp.checkout(jsonb_build_object('action','settle','channel','bank_qrcode','orderId',order1,'transactionId','fixture-101','amountMinor',70075));
  assert result->>'status'='pending';
  assert not exists(select from public.booking_calendar_records c,jsonb_array_elements(c.records->'success-padel-bookings') b where b->>'id'=test.id::text);
  perform pg_temp.checkout(jsonb_build_object('action','startShare','id',id,'index',1));
  result:=pg_temp.checkout(jsonb_build_object('action','settle','channel','bank_qrcode','orderId',order2,'transactionId','fixture-102','amountMinor',70075));
  assert result->>'status'='confirmed';
  perform pg_temp.checkout(jsonb_build_object('action','settle','channel','bank_qrcode','orderId',order2,'transactionId','fixture-102','amountMinor',70075));
  assert (select count(*) from public.booking_calendar_records c,jsonb_array_elements(c.records->'success-padel-bookings') b
    where b->>'id'=test.id::text and b->'paid'='true' and b->>'duration'='90' and jsonb_array_length(b->'splitPayments')=2
    and b->'cancellationPolicy'='{"noticeHours":24,"earlyOutcome":"refund","lateOutcome":"no_refund"}'::jsonb)=1;
  -- Hold a covered court. The coach cannot be assigned on the other court while it is held.
  select amount into args from public.booking_rates where code='coaching';
  args:=jsonb_build_object('action','hold','id',second,'date',visit,'resource',3,'minute',420,'duration',60,'kind','coaching','coach','Bia',
    'name','Another guest','termsAccepted',true,'terms','Local fixture','termsVersion',policy_rev::text,
    'requester',repeat('2',64),'expectedPrice',args,'channel','creditcard');
  result:=pg_temp.checkout(args); order1:=result->'shares'->0->>'orderId';
  result:=pg_temp.reserve(jsonb_build_object('action','calendar','activity','padel','date',visit));
  assert not exists(select from jsonb_array_elements(result->'slots') s where s @> '{"minute":420,"resource":4,"coach":"Bia"}');
  perform pg_temp.checkout(jsonb_build_object('action','startShare','id',second,'index',0));
  update booking_guest.checkouts set expires_at=now()-interval '1 minute' where booking_guest.checkouts.id=second;
  result:=pg_temp.checkout(jsonb_build_object('action','status','id',second)); assert result->>'status'='expired';
  result:=pg_temp.checkout(jsonb_build_object('action','settle','channel','creditcard','orderId',order1,'transactionId','fixture-late','amountMinor',((args->>'expectedPrice')::int*100)));
  assert result->>'status'='review';
  result:=pg_temp.reserve(jsonb_build_object('action','calendar','activity','padel','date',visit));
  assert exists(select from jsonb_array_elements(result->'slots') s where s @> '{"minute":420,"resource":4,"coach":"Bia"}');
  assert not exists(select from public.booking_calendar_records c,jsonb_array_elements(c.records->'success-padel-bookings') b where b->>'id'=second::text);
  assert not has_function_privilege('anon','booking_guest.confirm_at_club(booking_guest.checkouts,jsonb)','execute');
  assert not has_table_privilege('anon','booking_guest.checkouts','select');
  assert not has_function_privilege('anon','public.booking_checkout_reconciliation(jsonb)','execute');
  assert not has_function_privilege('anon','booking_private.checkout_reconciliation(jsonb)','execute');
  assert not has_table_privilege('authenticated','booking_guest.checkout_reconciliations','select');
end;
$$;
-- Definitive rejection permits one unpaid reservation. An issued, ambiguous
-- or paid share continues to settle even when the merchant goes offline.
do $$
declare
  args jsonb; result jsonb; claim jsonb; ref uuid:=gen_random_uuid(); rev int; due bigint;
begin
  select revision into rev from public.booking_checkout_policy where id=1;
  args:=jsonb_build_object('action','hold','id',ref,'date',(now() at time zone 'Asia/Bangkok')::date+16,
    'resource',2,'minute',900,'duration',60,'kind','play','name','Owner','players',jsonb_build_array('Partner'),
    'split',true,'termsAccepted',true,'terms','Accepted fixture','termsVersion',rev::text,'requester',repeat('4',64),
    'expectedPrice',801,'channel','creditcard');
  result:=pg_temp.checkout(args);
  assert result @> '{"paymentMode":"online","canDefer":false,"canDeferIfUnavailable":true}';
  begin
    perform pg_temp.checkout(jsonb_build_object('id',ref,'action','deferHeld'));
    raise exception 'Active payment requirement bypassed';
  exception when sqlstate 'PT409' then null; end;
  claim:=pg_temp.checkout(jsonb_build_object('id',ref,'action','startShare','index',1));
  begin
    perform pg_temp.checkout(jsonb_build_object('id',ref,'action','deferHeld','providerUnavailable',true));
    raise exception 'Converted ambiguous share';
  exception when sqlstate 'PT409' then null; end;
  result:=pg_temp.checkout(jsonb_build_object('id',ref,'action','resetShare','index',1,'orderId',claim->>'orderId'));
  assert result @> '{"canDefer":true,"canDeferIfUnavailable":true}';
  result:=pg_temp.checkout(jsonb_build_object('id',ref,'action','deferHeld'));
  assert result @> '{"status":"confirmed","paymentMode":"club","shares":[]}';
  assert result=pg_temp.checkout(jsonb_build_object('id',ref,'action','deferHeld'));
  assert (select count(*) from public.booking_calendar_records c,jsonb_array_elements(c.records->'success-padel-bookings') entry
    where entry->>'id'=ref::text and entry @> '{"paid":false,"splitPayments":[{"slot":1,"amount":400.50,"receivedAt":null}]}')=1;
  ref:=gen_random_uuid();
  args:=args||jsonb_build_object('id',ref,'minute',960);
  perform pg_temp.checkout(args);
  result:=pg_temp.checkout(jsonb_build_object('id',ref,'action','deferHeld','providerUnavailable',true));
  assert result->>'paymentMode'='club';
  ref:=gen_random_uuid(); args:=args||jsonb_build_object('id',ref,'minute',1020); perform pg_temp.checkout(args);
  claim:=pg_temp.checkout(jsonb_build_object('id',ref,'action','startShare','index',0));
  perform pg_temp.checkout(jsonb_build_object('id',ref,'action','resetShare','index',0,'orderId',claim->>'orderId'));
  claim:=pg_temp.checkout(jsonb_build_object('id',ref,'action','startShare','index',1)); due:=(claim->>'amountMinor')::bigint;
  perform pg_temp.checkout(jsonb_build_object('id',ref,'action','bindShare','index',1,'orderId',claim->>'orderId',
    'transactionId','protected-charge','paymentUrl','https://example.test'));
  begin
    perform pg_temp.checkout(jsonb_build_object('id',ref,'action','deferHeld','providerUnavailable',true));
    raise exception 'Converted issued charge';
  exception when sqlstate 'PT409' then null; end;
  perform pg_temp.checkout(jsonb_build_object('action','settle','orderId',claim->>'orderId','transactionId','protected-charge',
    'amountMinor',due,'channel','creditcard'));
  begin
    perform pg_temp.checkout(jsonb_build_object('id',ref,'action','deferHeld','providerUnavailable',true));
    raise exception 'Converted partially paid booking';
  exception when sqlstate 'PT409' then null; end;
end;
$$;
-- Owner sees only captured funds with no confirmed booking, and a newly arrived
-- share reopens a previously reconciled checkout.
do $$
declare
  checkout uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid(); desk_id uuid:=gen_random_uuid();
  args jsonb; result jsonb; first_order text; other_order text; policy_rev int;
begin
  insert into auth.users(id) values(owner_id),(desk_id);
  insert into public.booking_staff_access(user_id,role) values(owner_id,'owner'),(desk_id,'front_desk');
  select revision into policy_rev from public.booking_checkout_policy where id=1;
  args:=jsonb_build_object('id',checkout,'date',(now() at time zone 'Asia/Bangkok')::date+12,'resource',2,
    'minute',720,'duration',60,'kind','play','name','Refund fixture','players',jsonb_build_array('Share guest'),
    'termsAccepted',true,'terms','Fixture','termsVersion',policy_rev::text,'requester',repeat('a',64),
    'channel','creditcard','expectedPrice',801,'split',true);
  result:=pg_temp.checkout(args||'{"action":"hold"}');
  first_order:=result->'shares'->0->>'orderId'; other_order:=result->'shares'->1->>'orderId';
  perform pg_temp.checkout(jsonb_build_object('action','startShare','id',checkout,'index',0));
  perform pg_temp.checkout(jsonb_build_object('action','startShare','id',checkout,'index',1));
  perform pg_temp.checkout(jsonb_build_object('action','settle','channel','creditcard','orderId',first_order,
    'transactionId','review-1','bankReference','fixture-bank-1','amountMinor',40050));
  update booking_guest.checkouts set expires_at=clock_timestamp()-interval '1 minute' where id=checkout;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',desk_id,'aal','aal2')::text,true);
  begin
    perform public.booking_checkout_reconciliation('{"action":"list"}');
    raise exception 'Front desk accessed owner queue';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'aal','aal1')::text,true);
  begin
    perform public.booking_checkout_reconciliation('{"action":"list"}');
    raise exception 'Unverified owner accessed queue';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'aal','aal2')::text,true);
  select item into result from jsonb_array_elements(public.booking_checkout_reconciliation('{"action":"list"}')) item
    where item->>'reference'=checkout::text;
  assert result->>'version'='1' and result->>'paidMinor'='40050' and result->'receipts'->0->>'bankReference'='fixture-bank-1';
  perform public.booking_checkout_reconciliation(jsonb_build_object('action','resolve','id',checkout,'version',1));
  assert not exists(select from jsonb_array_elements(public.booking_checkout_reconciliation('{"action":"list"}')) r where r->>'reference'=checkout::text);
  perform pg_temp.checkout(jsonb_build_object('action','settle','channel','creditcard','orderId',other_order,
    'transactionId','review-2','amountMinor',40050));
  select item into result from jsonb_array_elements(public.booking_checkout_reconciliation('{"action":"list"}')) item
    where item->>'reference'=checkout::text;
  assert result->>'version'='2' and result->>'paidMinor'='80100';
  begin
    perform public.booking_checkout_reconciliation(jsonb_build_object('action','resolve','id',checkout,'version',1));
    raise exception 'Stale exception marked resolved';
  exception when sqlstate 'PT409' then null; end;
  perform public.booking_checkout_reconciliation(jsonb_build_object('action','resolve','id',checkout,'version',2));
  assert (select count(*) from booking_guest.checkout_reconciliations where checkout_id=checkout and handled_by=owner_id)=2;
end;
$$;
rollback;
