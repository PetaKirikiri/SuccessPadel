-- Disposable local Bookings database with a front-desk fixture and signing key.
-- Run after migrations with psql -v ON_ERROR_STOP=1. Test rows are rolled back.
begin;
create function pg_temp.staff_loyalty(args jsonb)
returns jsonb language plpgsql as $$
declare
 payload text:=(args||jsonb_build_object('actor',auth.uid(),'issued',floor(extract(epoch from clock_timestamp()))))::text;
 signature text;
begin
 select encode(extensions.hmac('booking-loyalty-v1:'||payload,secret,'sha256'),'hex')
 into strict signature from booking_private.google_secret where singleton;
 return public.booking_loyalty(payload,signature);
end $$;

do $$
declare
 staff uuid;
 device uuid:=gen_random_uuid();
 other_device uuid:=gen_random_uuid();
 legacy uuid:=gen_random_uuid();
 customer text:=gen_random_uuid()::text;
 second text:=gen_random_uuid()::text;
 rev integer;
 args jsonb;
 data jsonb;
 card_id uuid;
 code uuid;
begin
 select user_id into strict staff from public.booking_staff_access where role='front_desk' limit 1;
 perform set_config('request.jwt.claim.sub',staff::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'aal','aal1')::text,true);
 update public.booking_member_roster set revision=revision+1,
   members=members||jsonb_build_array(jsonb_build_object('id',customer,'name','Sam','phone','0811111111'),
     jsonb_build_object('id',second,'name','Sam','phone','0822222222'))
   where id=1 returning revision into strict rev;
 args:=jsonb_build_object('customerId',customer,'rosterRevision',rev);
 insert into padel_rewards.demo_cards(id,player,balance) values(legacy,'Sam',7);
 insert into padel_rewards.demo_codes(maker,booking_actor,staff_note,court,hours,claimed,card,earned)
   values(staff,staff,'Sam',1,1,now(),legacy,1);

 if has_function_privilege('anon','public.booking_loyalty(text,text)','execute')
   or has_table_privilege('authenticated','padel_rewards.loyalty_adjustments','select')
   or has_table_privilege('anon','padel_rewards.customer_devices','select') then
   raise exception 'Direct staff data access';
 end if;
 begin
   perform public.booking_loyalty((args||jsonb_build_object('actor',staff,'action','loyalty-adjust',
     'issued',floor(extract(epoch from clock_timestamp()))))::text,'invalid');
   raise exception 'Unsigned change';
 exception when insufficient_privilege then null;
 end;

 data:=pg_temp.staff_loyalty(args||'{"action":"loyalty-customer"}');
 assert data @> '{"balance":0,"version":0,"ref":null,"visits":0}', 'Guessed identity or created a card on read';
 data:=pg_temp.staff_loyalty(args||'{"action":"loyalty-adjust","balance":8,"expectedVersion":0}');
 assert data @> '{"balance":8,"stamps":8,"freePlays":0,"version":1,"visits":0,"scanned":null}';
 select id into strict card_id from padel_rewards.demo_cards where customer_id=customer;
 assert exists(select from padel_rewards.loyalty_adjustments where card=card_id and actor=staff
    and previous_balance=0 and balance=8);
 data:=pg_temp.staff_loyalty('{"action":"loyalty-log"}');
 assert data->'cards' @> jsonb_build_array(jsonb_build_object('ref',left(card_id::text,6),'balance',8,'scanned',null));
 assert public.demo_card(card_id) @> '{"balance":0}', 'Internal card ID usable as browser token';
 code:=(pg_temp.staff_loyalty(args||'{"action":"loyalty-create","court":1,"hours":2,"name":"Sam"}')->>'code')::uuid;
 assert public.demo_card(device,code) @> '{"balance":10,"earned":2,"visit":1,"error":null,"name":null}';
 assert public.demo_card(other_device,code) @> '{"balance":0,"earned":0,"error":"Code already used"}';
 assert public.demo_card(other_device) @> '{"balance":0}';
 assert public.demo_card(device,code) @> '{"balance":10,"earned":0,"error":"Code already used"}';
 data:=pg_temp.staff_loyalty(args||'{"action":"loyalty-customer"}');
 assert data @> '{"balance":10,"stamps":0,"freePlays":1,"visits":1,"version":2}' and data->>'scanned' is not null;
 begin
   perform pg_temp.staff_loyalty(args||'{"action":"loyalty-adjust","balance":3,"expectedVersion":1}');
   raise exception 'Stale staff edit overwrote scan';
 exception when sqlstate 'PT409' then null;
 end;
 begin
   perform pg_temp.staff_loyalty(args||'{"action":"loyalty-adjust","balance":3,"expectedVersion":2,"rosterRevision":-1}');
   raise exception 'Stale roster accepted';
 exception when sqlstate 'PT409' then null;
 end;
 data:=pg_temp.staff_loyalty(args||'{"action":"loyalty-adjust","balance":13,"expectedVersion":2}');
 assert data @> '{"balance":13,"stamps":3,"freePlays":1,"visits":1,"version":3}';
 assert public.demo_card(device) @> '{"balance":13,"visit":1}';
 code:=(pg_temp.staff_loyalty(args||'{"action":"loyalty-create","court":2,"hours":1,"name":"Sam"}')->>'code')::uuid;
 assert public.demo_card(other_device,code) @> '{"balance":3,"earned":0,"redeemed":true,"visit":2}';
 assert public.demo_card(device) @> '{"balance":3,"visit":2}';
 assert public.demo_card(legacy) @> '{"balance":7,"name":"Sam"}', 'Unrelated legacy balance changed';
 assert pg_temp.staff_loyalty(args||jsonb_build_object('action','loyalty-customer','customerId',second))
   @> '{"balance":0,"version":0,"ref":null}', 'Matched another customer by name';
end $$;
rollback;
