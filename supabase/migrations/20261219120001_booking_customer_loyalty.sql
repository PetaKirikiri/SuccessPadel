begin;

-- A legacy name or staff note isn't a reliable customer identifier. Keep those
-- device-only cards intact, and bind new codes to the saved customer at issue.
alter table padel_rewards.demo_cards
  add column customer_id text unique,
  add column version bigint not null default 0;
alter table padel_rewards.demo_codes add column customer_id text;
create index demo_codes_last_claim on padel_rewards.demo_codes(card, claimed desc, id desc)
  where booking_actor is not null and claimed is not null;

-- A browser token grants access only after a successful claim. The customer
-- card's internal ID is never a browser token and is never sent to the client.
create table padel_rewards.customer_devices (
  device uuid primary key,
  card uuid not null references padel_rewards.demo_cards(id)
);
create index customer_devices_card on padel_rewards.customer_devices(card);
create table padel_rewards.loyalty_adjustments (
  card uuid not null references padel_rewards.demo_cards(id),
  version bigint not null,
  actor uuid not null,
  adjusted_at timestamptz not null default now(),
  previous_balance integer not null,
  balance integer not null check (balance >= 0),
  primary key (card, version)
);
alter table padel_rewards.customer_devices enable row level security;
alter table padel_rewards.loyalty_adjustments enable row level security;
revoke all on padel_rewards.customer_devices, padel_rewards.loyalty_adjustments from public, anon, authenticated;

create or replace function public.booking_loyalty(request text,signature text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 args jsonb:=request::jsonb;
 expected text;
 actor_role text;
 k uuid;
 result jsonb;
 customer text:=nullif(args->>'customerId','');
 c padel_rewards.demo_cards;
 next_balance integer;
begin
 select role into actor_role from public.booking_staff_access where user_id=actor;
 if actor_role is null or actor_role not in ('owner','front_desk')
  or args->>'actor' is distinct from actor::text
  or (actor_role='owner' and coalesce(auth.jwt()->>'aal','')<>'aal2' and not coalesce(booking_private.has_google_session(),false))
  or coalesce(abs(extract(epoch from clock_timestamp())-(args->>'issued')::bigint)>60,true)
 then raise exception 'Staff access required' using errcode='42501'; end if;
 select encode(extensions.hmac('booking-loyalty-v1:'||request,secret,'sha256'),'hex')
 into expected from booking_private.google_secret where singleton;
 if signature is null or expected is null or extensions.digest(signature,'sha256')<>extensions.digest(expected,'sha256')
 then raise exception 'Invalid signature' using errcode='42501'; end if;

 if args->>'action' in ('loyalty-create','loyalty-customer','loyalty-adjust') then
   -- Reject a roster edit between the server's name/phone check and this
   -- operation. Old signed QR issue requests don't yet include a revision.
   perform 1 from public.booking_member_roster r
     where r.id=1 and (r.revision=(args->>'rosterRevision')::int
       or (args->>'action'='loyalty-create' and not args ? 'rosterRevision'))
       and exists (select 1 from jsonb_array_elements(r.members) m
         where m->>'id'=customer and not coalesce((m->>'deleted')::boolean,false))
     for share;
   if not found then raise exception 'Customer changed' using errcode='PT409'; end if;
 end if;

 case args->>'action'
 when 'loyalty-create' then
   insert into padel_rewards.demo_codes(maker,booking_actor,staff_note,court,hours,customer_id)
   values(actor,actor,nullif(left(trim(args->>'name'),40),''),(args->>'court')::int,(args->>'hours')::int,customer)
   returning id into k;
   return jsonb_build_object('code',k);
 when 'loyalty-customer','loyalty-adjust' then
   if args->>'action'='loyalty-adjust' then
     insert into padel_rewards.demo_cards(id,customer_id) values(gen_random_uuid(),customer)
       on conflict(customer_id) do nothing;
     select * into strict c from padel_rewards.demo_cards where customer_id=customer for update;
     if c.version is distinct from (args->>'expectedVersion')::bigint then
       raise exception 'Loyalty balance changed' using errcode='PT409';
     end if;
     next_balance:=(args->>'balance')::integer;
     insert into padel_rewards.loyalty_adjustments(card,version,actor,previous_balance,balance)
       values(c.id,c.version+1,actor,c.balance,next_balance);
     update padel_rewards.demo_cards set balance=next_balance,version=version+1
       where id=c.id returning * into c;
   else
     select * into c from padel_rewards.demo_cards where customer_id=customer;
   end if;
   return jsonb_build_object(
     'balance',coalesce(c.balance,0),'stamps',coalesce(c.balance,0)%10,'freePlays',coalesce(c.balance,0)/10,
     'version',coalesce(c.version,0),'visits',coalesce(c.visits,0),'ref',left(c.id::text,6),
     'scanned',(select q.claimed from padel_rewards.demo_codes q
       where q.card=c.id and q.booking_actor is not null and q.claimed is not null order by q.claimed desc limit 1)
   );
 when 'loyalty-log' then
   select coalesce(jsonb_agg(row_to_json(t) order by t.scanned desc),'[]'::jsonb) into result from (
    select left(d.id::text,6) ref,d.player,q.staff_note as note,q.court,q.hours,q.earned,d.balance,q.claimed scanned,q.redeemed
    from padel_rewards.demo_codes q join padel_rewards.demo_cards d on q.card=d.id
    where q.booking_actor is not null order by q.claimed desc limit 100
   ) t;
   return jsonb_build_object('rows',result,'cards',(
     select coalesce(jsonb_agg(to_jsonb(t) order by t.balance desc,t.scanned desc nulls last,t.ref),'[]'::jsonb)
     from (
       select left(d.id::text,6) ref,d.player,coalesce(m.name,q.staff_note) note,d.balance,q.claimed scanned
       from padel_rewards.demo_cards d
       left join lateral (
         select s.claimed,s.staff_note from padel_rewards.demo_codes s
         where s.card=d.id and s.booking_actor is not null and s.claimed is not null
         order by s.claimed desc,s.id desc limit 1
       ) q on true
       left join (
         select member->>'id' id,member->>'name' name from public.booking_member_roster r,
           jsonb_array_elements(r.members) member where r.id=1
       ) m on m.id=d.customer_id
       where d.customer_id is not null or q.claimed is not null
     ) t
   ),'status',(
    select case when claimed is not null then 'Claimed' when expires<=now() then 'Expired' else 'Open' end
    from padel_rewards.demo_codes where id=(args->>'code')::uuid and booking_actor=actor));
 else raise exception 'Unknown action';
 end case;
end $$;
revoke all on function public.booking_loyalty(text,text) from public,anon,authenticated;
grant execute on function public.booking_loyalty(text,text) to authenticated;

create or replace function public.demo_card(holder uuid, code uuid default null, nickname text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 c padel_rewards.demo_cards;
 s padel_rewards.demo_codes;
 linked uuid;
 credits int:=0;
 used_reward boolean:=false;
 problem text;
begin
 if holder is null then raise exception 'Missing card'; end if;
 select card into linked from padel_rewards.customer_devices where device=holder;
 if code is not null then
   select * into s from padel_rewards.demo_codes where id=code for update;
   if not found or s.expires<=clock_timestamp() or s.booking_actor is null then
     problem:='QR expired. Ask for a new code.';
   elsif s.claimed is not null then
     problem:='Code already used';
   elsif s.customer_id is null and linked is not null then
     problem:='Ask for a new code.';
   else
     if s.customer_id is null then
       -- Honour unexpired single-use codes issued before customer binding.
       insert into padel_rewards.demo_cards(id) values(holder) on conflict do nothing;
       select * into strict c from padel_rewards.demo_cards where id=holder and customer_id is null for update;
     else
       insert into padel_rewards.demo_cards(id,customer_id) values(gen_random_uuid(),s.customer_id)
         on conflict(customer_id) do nothing;
       select * into strict c from padel_rewards.demo_cards where customer_id=s.customer_id for update;
       insert into padel_rewards.customer_devices(device,card) values(holder,c.id)
         on conflict(device) do update set card=excluded.card;
     end if;
     used_reward:=c.balance>=10;
     credits:=s.hours-used_reward::int;
     update padel_rewards.demo_cards set visits=visits+1,version=version+1,
       balance=balance+credits-10*used_reward::int where id=c.id returning * into c;
     update padel_rewards.demo_codes set card=c.id,claimed=now(),earned=credits,redeemed=used_reward where id=code;
   end if;
 end if;
 if c.id is null then
   -- A failed or replayed claim can only display the caller's previous card.
   if code is null and nickname is not null then
     if linked is null then
       insert into padel_rewards.demo_cards(id) values(holder) on conflict do nothing;
     end if;
     update padel_rewards.demo_cards set player=nullif(left(trim(nickname),40),'')
       where id=coalesce(linked,holder) and (linked is not null or customer_id is null);
   end if;
   select * into c from padel_rewards.demo_cards
     where id=coalesce(linked,holder) and (linked is not null or customer_id is null);
 end if;
 return jsonb_build_object('visit',coalesce(c.visits,0),'name',c.player,'ref',left(c.id::text,6),
 'balance',coalesce(c.balance,0),'earned',credits,'redeemed',used_reward,'error',problem);
end $$;
revoke all on function public.demo_card(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.demo_card(uuid,uuid,text) to anon,authenticated;
commit;
