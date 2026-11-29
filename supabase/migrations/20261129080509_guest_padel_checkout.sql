begin;

-- The booking calendar exposes availability only. Holds and provider receipts are private.
create table booking_guest.checkouts (
  id uuid primary key,
  requester text not null,
  fingerprint text not null,
  visit date not null,
  resource int not null check (resource between 1 and 4),
  minute int not null,
  duration int not null check (duration in (60,90,120)),
  coach text,
  channel text not null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  state text not null default 'pending' check (state in ('pending','confirmed','review')),
  total_minor bigint not null check (total_minor > 0),
  entry jsonb not null
);
create index checkouts_active_day on booking_guest.checkouts (visit,expires_at) where state='pending';
create index checkouts_requester_time on booking_guest.checkouts (requester,created_at);

create table booking_guest.checkout_shares (
  checkout_id uuid not null references booking_guest.checkouts(id),
  share_index int not null check (share_index between 0 and 3),
  payer text not null,
  order_id text unique not null default ('SP'||substr(replace(gen_random_uuid()::text,'-',''),1,18)),
  amount_minor bigint not null check (amount_minor > 0),
  started_at timestamptz,
  rejected_at timestamptz,
  payment_url text,
  transaction_id text unique,
  bank_reference text,
  paid_at timestamptz,
  primary key (checkout_id,share_index)
);
alter table booking_guest.checkouts enable row level security;
alter table booking_guest.checkout_shares enable row level security;
revoke all on booking_guest.checkouts, booking_guest.checkout_shares from public, anon, authenticated;

create or replace function booking_guest.unheld_offers(visit date, activity text, calendar jsonb)
returns table(resource int, minute int, duration int, kind text, coach text)
language sql stable set search_path='' as $$
  with bookings as materialized (
    select b from jsonb_array_elements(calendar->case activity when 'padel' then 'success-padel-bookings' else 'success-pilates-bookings' end) b
    union all
    select b from public.booking_demo_samples d, jsonb_array_elements(d.dataset->'bookings') b
    where d.id=1 and activity='padel' and b->>'eventType'='competition' and b->>'weeklyOngoing'='true'
  ), busy as materialized (
    select b->>case activity when 'padel' then 'court' else 'room' end place,
      b->>'service' service,b->>'coach' coach, (b->>'duration')::int length,
      (extract(epoch from (b->>'time')::time)/60)::int start
    from bookings where b->>'date'=visit::text or (b->>'weeklyOngoing'='true'
      and visit>=(b->>'date')::date and (visit-(b->>'date')::date)%7=0)
  ), windows as materialized (
    select w->>'coach' coach,(extract(epoch from (w->>'time')::time)/60)::int start,(w->>'duration')::int length
    from jsonb_array_elements(calendar->'success-coach-availability') w
    where activity='padel' and w->>'date'=visit::text and w->>'coach' in ('Peta','David','Bia','Tong','Neung')
  ), options as (
    select 'play' kind,null::text coach, length from (values(60),(90),(120)) lengths(length) where activity='padel'
    union all select 'coaching',coach,60 from (select distinct coach from windows) a
    union all select service,null,60 from (values('private'),('duo'),('group')) services(service) where activity='pilates'
  )
  select r,m,o.length,o.kind,o.coach
  from generate_series(1,4) r cross join generate_series(420,1290,30) m cross join options o
  where (visit + m * interval '1 minute') at time zone 'Asia/Bangkok' > now()
    and m+o.length<=1320
    and (o.kind<>'play' or m%60=0)
    and (o.kind<>'coaching' or (r>=3 and not exists (
      select from generate_series(m,m+o.length-15,15) q
      where not exists(select from windows w where w.coach=o.coach and w.start<=q and w.start+w.length>=q+15)
    )))
    and not exists (select from busy b where b.start<m+o.length and b.start+b.length>m
      and (b.coach=o.coach or (b.place=(case activity when 'padel' then 'Court ' else 'Room ' end ||r)
        and (o.kind<>'group' or b.service is distinct from 'group' or b.start<>m or b.length<>o.length))))
    and (o.kind<>'group' or (select count(*) from busy b where b.place='Room '||r and b.start=m and b.service='group')<3)
  order by m,r,o.kind;
$$;

create or replace function booking_guest.offers(visit date, activity text, calendar jsonb)
returns table(resource int, minute int, duration int, kind text, coach text)
language sql stable set search_path='' as $$
  select slot.* from booking_guest.unheld_offers(visit,activity,calendar) slot
  where activity <> 'padel' or not exists (
    select 1 from booking_guest.checkouts h
    where h.visit=offers.visit and h.state='pending' and h.expires_at > now()
      and (h.resource=slot.resource or h.coach=slot.coach)
      and h.minute < slot.minute+slot.duration and slot.minute < h.minute+h.duration
  );
$$;

-- Legacy clients reserve the original one-hour offer during rollout. Only
-- the server can sign this route. Both protocols share IDs and a rate limit.
create function booking_guest.recent_attempts(requester_key text) returns bigint
language sql stable set search_path='' as $$
  select (select count(*) from booking_guest.confirmations where requester=requester_key
      and created_at>clock_timestamp()-interval '10 minutes')
    + (select count(*) from booking_guest.checkouts where requester=requester_key
      and created_at>clock_timestamp()-interval '10 minutes');
$$;
revoke all on function booking_guest.recent_attempts(text),booking_guest.unheld_offers(date,text,jsonb)
  from public,anon,authenticated;

create or replace function booking_guest.dispatch(payload text, signature text) returns jsonb
language plpgsql security definer set search_path='' as $$
<<dispatch>>
declare
  expected text; args jsonb; visit date; sport text; action text; calendar jsonb; offers jsonb;
  slot record; storage_key text; name text; entry jsonb; request_id uuid;
  fingerprint text; previous text; requester text; price numeric;
begin
  if octet_length(payload)>4096 then raise exception 'Invalid request'; end if;
  select encode(extensions.hmac('booking-guest-v1:'||payload,secret,'sha256'),'hex') into expected
    from booking_private.google_secret where singleton;
  if signature is null or expected is null or extensions.digest(signature,'sha256')<>extensions.digest(expected,'sha256')
    then raise exception 'Invalid signature' using errcode='42501'; end if;
  args:=payload::jsonb;
  if abs(extract(epoch from clock_timestamp())-(args->>'issued')::bigint)>90 or not args?'issued'
    then raise exception 'Expired request'; end if;
  visit:=(args->>'date')::date; sport:=args->>'activity'; action:=args->>'action';
  if visit is null or sport is null or sport not in ('padel','pilates') then raise exception 'Invalid calendar'; end if;
  if action in ('slots','calendar') then
    select records into strict calendar from public.booking_calendar_records where id=1;
    select coalesce(jsonb_agg(to_jsonb(o)),'[]') into offers from booking_guest.offers(visit,sport,calendar) o;
    if action='slots' then return offers; end if;
    -- Publish only the occupied interval and its non-identifying display category.
    return jsonb_build_object('slots',offers,'rates',(
      select jsonb_object_agg(r.code,r.amount) from public.booking_rates r
      where r.code in ('outdoorRegular','indoorRegular','coaching','privatePilates','duoPilates','groupPilates') or (sport='padel' and r.code in ('racketRental','ballRental'))
    ),'occupied',(
      with entries as (
        select b from jsonb_array_elements(calendar->('success-'||sport||'-bookings')) b
        union all
        select b from public.booking_demo_samples d, jsonb_array_elements(d.dataset->'bookings') b
        where d.id=1 and sport='padel' and b->>'eventType'='competition' and b->>'weeklyOngoing'='true'
      ), positions as (
        select distinct r resource,(extract(epoch from (b->>'time')::time)/60)::int as minute,(b->>'duration')::int duration,
          case
            when sport='pilates' then 'pilates'
            when b->>'eventType'='competition' then 'competition'
            when nullif(b->>'eventId','') is not null then 'event'
            when b->>'product'='coaching-match' then 'coaching-match'
            when nullif(b->>'coach','') is not null or b->>'activity'='coaching' then 'lesson'
            else 'play'
          end kind
        from entries cross join generate_series(1,4) r
        where b->>case sport when 'padel' then 'court' else 'room' end =
          (case sport when 'padel' then 'Court ' else 'Room ' end || r)
          and (b->>'date'=visit::text or (b->>'weeklyOngoing'='true' and visit>=(b->>'date')::date and (visit-(b->>'date')::date)%7=0))
      ) select coalesce(jsonb_agg(to_jsonb(p)),'[]') from positions p
    ));
  end if;
  if action is distinct from 'reserve' then raise exception 'Invalid action'; end if;
  name:=btrim(args->>'name'); request_id:=(args->>'id')::uuid; requester:=args->>'requester';
  if request_id is null or name is null or length(name) not between 1 and 80 or name ~ '[[:cntrl:]<>&"]'
     or requester is null or requester !~ '^[0-9a-f]{64}$' then raise exception 'Invalid guest'; end if;
  if coalesce(args->>'method','later') not in ('later','test-card','test-qr','test-true','cash') then raise exception 'Invalid method'; end if;
  if args?'players' then
    if jsonb_typeof(args->'players')<>'array' or jsonb_array_length(args->'players')>3 then raise exception 'Invalid players'; end if;
    if exists(select from jsonb_array_elements(args->'players') p where jsonb_typeof(p)<>'string'
      or length(btrim(p#>>'{}')) not between 1 and 80 or (p#>>'{}') ~ '[[:cntrl:]<>&"]') then raise exception 'Invalid player'; end if;
  end if;
  -- Staff also compare this row's revision when saving. Serialize both court and coach assignment.
  select records into strict calendar from public.booking_calendar_records where id=1 for update;
  fingerprint:=encode(extensions.digest((args-array['issued','requester','expectedPrice'])::text,'sha256'),'hex');
  select c.fingerprint into previous from booking_guest.confirmations c where c.id=request_id;
  if found then
    if previous<>fingerprint then raise exception 'Slot unavailable' using errcode='PT409'; end if;
    return jsonb_build_object('reference',request_id);
  end if;
  if exists(select from booking_guest.checkouts h where h.id=request_id) then
    raise exception 'Reservation conflict' using errcode='PT409'; end if;
  if booking_guest.recent_attempts(requester)>=6
    then raise exception 'Try again later' using errcode='PT429'; end if;
  select * into slot from booking_guest.offers(visit,sport,calendar) o where o.resource=(args->>'resource')::int
    and o.duration=60 and o.minute=(args->>'minute')::int and o.kind=args->>'kind' and o.coach is not distinct from (args->>'coach');
  if not found then raise exception 'Slot unavailable' using errcode='PT409'; end if;
  storage_key:=case sport when 'padel' then 'success-padel-bookings' else 'success-pilates-bookings' end;
  select r.amount into strict price from public.booking_rates r
  where r.code = case slot.kind
    when 'play' then case when slot.resource<=2 then 'outdoorRegular' else 'indoorRegular' end
    when 'coaching' then 'coaching'
    when 'private' then 'privatePilates'
    when 'duo' then 'duoPilates'
    when 'group' then 'groupPilates'
  end;
  if slot.kind='play' then price:=round(price*slot.duration/60.0,2); end if;
  if args?'expectedPrice' and (args->>'expectedPrice')::numeric is distinct from price
    then raise exception 'Price changed' using errcode='PT412'; end if;
  entry:=jsonb_build_object('id',request_id,'createdAt',now(),'bookedBy','Online booking','date',visit,
    'time',to_char(time '00:00'+slot.minute*interval '1 minute','HH24:MI'),'duration',slot.duration,
    'customer',name,'customerId',null,'paid',false,'requestedPaymentMethod',coalesce(args->>'method','later'),'price',price);
  if sport='padel' then
    entry:=entry||jsonb_build_object('court','Court '||slot.resource,'activity',slot.kind,'coach',slot.coach,
      'product',case when slot.kind='coaching' then 'normal-coaching' end,'membership','Non-member','players',coalesce(args->'players','[]'::jsonb));
  else
    entry:=entry||jsonb_build_object('room','Room '||slot.resource,'service',slot.kind);
  end if;
  update public.booking_calendar_records set records=jsonb_set(calendar,array[storage_key],
    coalesce(calendar->storage_key,'[]'::jsonb)||jsonb_build_array(entry)), revision=revision+1 where id=1;
  insert into booking_guest.confirmations values(request_id,fingerprint,requester,now());
  return jsonb_build_object('reference',request_id);
end;
$$;

-- Staff persist a revisioned document. Reject a concurrent change which would
-- take the court or coach during a customer's active checkout.
create function booking_guest.protect_held_slots() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  h booking_guest.checkouts;
begin
  if new.records->'success-padel-bookings' is not distinct from old.records->'success-padel-bookings'
    and new.records->'success-coach-availability' is not distinct from old.records->'success-coach-availability'
  then return new; end if;
  for h in select * from booking_guest.checkouts where state='pending' and expires_at>clock_timestamp() loop
    if not exists (
      select from booking_guest.unheld_offers(h.visit,'padel',new.records) s
      where s.resource=h.resource and s.minute=h.minute and s.duration=h.duration and s.coach is not distinct from h.coach
    ) then raise exception 'A checkout is holding this time' using errcode='PT409'; end if;
  end loop;
  return new;
end;
$$;
revoke all on function booking_guest.protect_held_slots() from public,anon,authenticated;
create trigger protect_guest_checkouts before update of records on public.booking_calendar_records
  for each row execute function booking_guest.protect_held_slots();

create function booking_guest.checkout_projection(checkout_id uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('reference',h.id,'expiresAt',h.expires_at,'channel',h.channel,
    'status',case when h.state='pending' and h.expires_at<=clock_timestamp() then
      case when exists(select from booking_guest.checkout_shares p where p.checkout_id=h.id and p.paid_at is not null)
        then 'review' else 'expired' end else h.state end,
    'totalMinor',h.total_minor,'paymentMode',case when h.channel='later' then 'club' else 'online' end,
    'canDeferIfUnavailable',h.state='pending' and h.expires_at>clock_timestamp() and shares.clean,
    'canDefer',h.state='pending' and h.expires_at>clock_timestamp() and shares.clean and shares.rejected,
    'shares',coalesce(shares.items,'[]'::jsonb))
  from booking_guest.checkouts h cross join lateral (
    select coalesce(bool_and(s.started_at is null and s.payment_url is null and s.transaction_id is null
        and s.paid_at is null),false) clean,
      coalesce(bool_or(s.rejected_at is not null),false) rejected,
      jsonb_agg(jsonb_build_object('index',s.share_index,'name',s.payer,'orderId',s.order_id,
        'amountMinor',s.amount_minor,'paid',s.paid_at is not null,'transactionId',s.transaction_id,
        'paymentUrl',s.payment_url) order by s.share_index) items
    from booking_guest.checkout_shares s where s.checkout_id=h.id
  ) shares where h.id=checkout_projection.checkout_id;
$$;
revoke all on function booking_guest.checkout_projection(uuid) from public,anon,authenticated;

-- Validate the actual duration and all charge components against the current
-- court offers and owner-managed prices. Public prices are in satang.
create function booking_guest.checkout_quote(args jsonb,calendar jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare
  slot record;
  racket_count int := coalesce((args#>>'{rentals,rackets}')::int,0);
  ball_sets int := coalesce((args#>>'{rentals,balls}')::int,0);
  court_minor bigint; racket_minor bigint; ball_minor bigint;
begin
  if racket_count not between 0 and 4 or ball_sets not between 0 and 4 then
    raise exception 'Invalid rentals' using errcode='PT400'; end if;
  select * into slot from booking_guest.offers((args->>'date')::date,'padel',calendar) s
  where s.resource=(args->>'resource')::int and s.minute=(args->>'minute')::int
    and s.duration=(args->>'duration')::int and s.kind=args->>'kind' and s.coach is not distinct from args->>'coach';
  if not found then raise exception 'Slot unavailable' using errcode='PT409'; end if;
  select amount::bigint*100 into strict court_minor from public.booking_rates
  where code=case when slot.kind='coaching' then 'coaching'
    when slot.resource <= 2 then 'outdoorRegular' else 'indoorRegular' end;
  if slot.kind='play' then court_minor:=court_minor*slot.duration/60; end if;
  select amount::bigint*100 into strict racket_minor from public.booking_rates where code='racketRental';
  select amount::bigint*100 into strict ball_minor from public.booking_rates where code='ballRental';
  return jsonb_build_object('courtMinor',court_minor,'racketUnitMinor',racket_minor,'ballUnitMinor',ball_minor,
    'totalMinor',court_minor+racket_count*racket_minor+ball_sets*ball_minor);
end;
$$;
revoke all on function booking_guest.checkout_quote(jsonb,jsonb) from public,anon,authenticated;

-- The caller holds the calendar and checkout locks in that order. A deferred
-- split records the amount owed by each payer, never a receipt.
create function booking_guest.confirm_at_club(h booking_guest.checkouts,calendar jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  unpaid_entry jsonb:=h.entry||jsonb_build_object('requestedPaymentMethod','later','paid',false);
  dues jsonb;
begin
  if not exists(select from booking_guest.unheld_offers(h.visit,'padel',calendar) s
      where s.resource=h.resource and s.minute=h.minute and s.duration=h.duration
        and s.kind=h.entry->>'activity' and s.coach is not distinct from h.coach) then
    raise exception 'Slot unavailable' using errcode='PT409'; end if;
  select jsonb_agg(jsonb_build_object('slot',share_index,'payer',payer,'amount',amount_minor/100.0,
    'method','','receivedAt',null) order by share_index) into dues
    from booking_guest.checkout_shares where checkout_id=h.id;
  if jsonb_array_length(dues)>1 then unpaid_entry:=unpaid_entry||jsonb_build_object('splitPayments',dues); end if;
  delete from booking_guest.checkout_shares where checkout_id=h.id;
  update booking_guest.checkouts set state='confirmed',channel='later',entry=unpaid_entry where id=h.id;
  update public.booking_calendar_records set records=jsonb_set(calendar,'{success-padel-bookings}',
    coalesce(calendar->'success-padel-bookings','[]'::jsonb)||jsonb_build_array(unpaid_entry)),revision=revision+1 where id=1;
  return booking_guest.checkout_projection(h.id);
end;
$$;
revoke all on function booking_guest.confirm_at_club(booking_guest.checkouts,jsonb) from public,anon,authenticated;

create function booking_guest.hold_checkout(args jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  request_id uuid:=(args->>'id')::uuid;
  visit_date date:=(args->>'date')::date;
  start_minute int:=(args->>'minute')::int;
  deferred boolean:=args->>'action'='defer';
  split boolean:=coalesce((args->>'split')::boolean,false);
  players jsonb:=coalesce(args->'players','[]'::jsonb);
  customer text:=btrim(args->>'name');
  payer_count int;
  existing booking_guest.checkouts;
  digest text;
  calendar jsonb; quote jsonb; entry jsonb;
  total bigint; current_policy record;
begin
  if request_id is null or coalesce(args->>'requester','') !~ '^[0-9a-f]{64}$'
    or coalesce(length(customer),0) not between 1 and 80 or customer ~ '[[:cntrl:]<>&"]'
    or jsonb_typeof(players) is distinct from 'array'
    or jsonb_array_length(players)>3 or (split and jsonb_array_length(players)=0)
    or args->'termsAccepted' is distinct from 'true'::jsonb or coalesce(length(args->>'terms'),0)=0
    or nullif(args->>'termsVersion','') is null or nullif(args->>'channel','') is null
    or deferred<>(args->>'channel'='later') then
    raise exception 'Invalid checkout' using errcode='PT400'; end if;
  if exists(select from jsonb_array_elements(players) p where jsonb_typeof(p)<>'string'
    or length(btrim(p#>>'{}')) not between 1 and 80 or (p#>>'{}') ~ '[[:cntrl:]<>&"]')
    or exists(select from jsonb_array_elements_text(jsonb_build_array(customer)||players) p
      group by lower(btrim(p)) having count(*)>1)
  then raise exception 'Invalid players' using errcode='PT400'; end if;
  digest:=encode(extensions.digest((args-array['issued','terms','replayOnly'])::text,'sha256'),'hex');
  -- Take the same row lock as the staff revision check before checking occupancy.
  select records into strict calendar from public.booking_calendar_records where id=1 for update;
  select * into existing from booking_guest.checkouts where id=request_id;
  if found then
    if existing.fingerprint<>digest then raise exception 'Checkout conflict' using errcode='PT409'; end if;
    return booking_guest.checkout_projection(request_id);
  end if;
  if args->'replayOnly'='true'::jsonb then raise exception 'Refresh payment method' using errcode='PT412'; end if;
  if exists(select from booking_guest.confirmations c where c.id=request_id) then
    raise exception 'Reservation conflict' using errcode='PT409'; end if;
  if booking_guest.recent_attempts(args->>'requester')>=6
    then raise exception 'Try again later' using errcode='PT429'; end if;
  select revision,notice_hours,early_outcome,late_outcome into current_policy
  from public.booking_checkout_policy where id=1 for share;
  if not found or (not deferred and current_policy.revision<=0) or args->>'termsVersion' is distinct from current_policy.revision::text then
    raise exception 'Cancellation policy changed' using errcode='PT412'; end if;
  quote:=booking_guest.checkout_quote(args,calendar);
  total:=(quote->>'totalMinor')::bigint;
  if total is distinct from (args->>'expectedPrice')::numeric*100 then
    raise exception 'Price changed' using errcode='PT412'; end if;
  payer_count:=case when split then 1+jsonb_array_length(players) else 1 end;
  if total<payer_count then raise exception 'Amount unavailable for payment' using errcode='PT422'; end if;
  entry:=jsonb_build_object('id',request_id,'createdAt',clock_timestamp(),'bookedBy','Online booking',
    'date',visit_date,'time',to_char(time '00:00'+start_minute*interval '1 minute','HH24:MI'),
    'duration',(args->>'duration')::int,'court','Court '||(args->>'resource'),'activity',args->>'kind',
    'product',case when args->>'kind'='coaching' then 'normal-coaching' end,'coach',args->>'coach',
    'customer',customer,'customerId',null,'membership','Non-member','players',players,
    'rentals',coalesce(args->'rentals','{}'::jsonb),'priceBreakdown',quote,
    'termsAcceptedAt',clock_timestamp(),'termsVersion',args->>'termsVersion','acceptedTerms',args->>'terms',
    'price',total/100.0,'requestedPaymentMethod',case when deferred then 'later' else 'chillpay' end);
  if current_policy.revision>0 then
    entry:=entry||jsonb_build_object('cancellationPolicy',jsonb_build_object('noticeHours',current_policy.notice_hours,
      'earlyOutcome',current_policy.early_outcome,'lateOutcome',current_policy.late_outcome));
  end if;
  insert into booking_guest.checkouts(id,requester,fingerprint,visit,resource,minute,duration,coach,channel,
    expires_at,total_minor,entry)
    values(request_id,args->>'requester',digest,visit_date,(args->>'resource')::int,start_minute,
      (args->>'duration')::int,args->>'coach',args->>'channel',
      least(clock_timestamp()+interval '10 minutes',(visit_date + start_minute*interval '1 minute') at time zone 'Asia/Bangkok'),total,entry)
    returning * into existing;
  insert into booking_guest.checkout_shares(checkout_id,share_index,payer,amount_minor)
    select request_id,i,case when i=0 then customer else btrim(players->>(i-1)) end,
      total/payer_count+case when i<total%payer_count then 1 else 0 end
    from generate_series(0,payer_count-1) i;
  if deferred then return booking_guest.confirm_at_club(existing,calendar); end if;
  return booking_guest.checkout_projection(request_id);
end;
$$;

create function booking_guest.checkout_payment(args jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
  action text:=args->>'action'; h booking_guest.checkouts; s booking_guest.checkout_shares;
  checkout_id uuid; claimed boolean:=false; txn text:=args->>'transactionId';
  calendar jsonb; receipts jsonb; entry jsonb; view_status jsonb;
begin
  if action='settle' then
    select p.checkout_id into checkout_id from booking_guest.checkout_shares p where p.order_id=args->>'orderId';
  else checkout_id:=(args->>'id')::uuid; end if;
  if action in ('settle','deferHeld') then
    -- Follow the same lock ordering as hold creation and staff calendar writes.
    select records into strict calendar from public.booking_calendar_records where id=1 for update;
  end if;
  select * into h from booking_guest.checkouts where id=checkout_id for update;
  if not found then raise exception 'Unknown checkout' using errcode='PT404'; end if;
  if action='status' then return booking_guest.checkout_projection(h.id); end if;
  if action='deferHeld' then
    if h.state='confirmed' and h.channel='later' then return booking_guest.checkout_projection(h.id); end if;
    view_status:=booking_guest.checkout_projection(h.id);
    if not ((view_status->>'canDefer')::boolean or (coalesce(args->'providerUnavailable'='true'::jsonb,false)
      and (view_status->>'canDeferIfUnavailable')::boolean)) then
      raise exception 'Payment already in progress or slot expired' using errcode='PT409'; end if;
    return booking_guest.confirm_at_club(h,calendar);
  end if;
  select * into s from booking_guest.checkout_shares p where p.checkout_id=h.id and
    case when action='settle' then p.order_id=args->>'orderId' else p.share_index=(args->>'index')::int end for update;
  if not found then raise exception 'Unknown payment' using errcode='PT404'; end if;
  if action='startShare' then
    if s.paid_at is not null or h.state<>'pending' or h.expires_at<=clock_timestamp() then
      raise exception 'Checkout ended' using errcode='PT409'; end if;
    if s.started_at is null then
      update booking_guest.checkout_shares set started_at=clock_timestamp() where order_id=s.order_id;
      claimed:=true;
    end if;
    return jsonb_build_object('claimed',claimed,'orderId',s.order_id,'amountMinor',s.amount_minor,
      'transactionId',s.transaction_id,'paymentUrl',s.payment_url);
  end if;
  if action='resetShare' then
    if s.order_id is distinct from args->>'orderId' or s.started_at is null or s.transaction_id is not null
      or s.paid_at is not null or h.state<>'pending' or h.expires_at<=clock_timestamp()
    then raise exception 'Payment cannot be reset' using errcode='PT409'; end if;
    update booking_guest.checkout_shares set started_at=null, rejected_at=clock_timestamp(), order_id=default where order_id=s.order_id;
    return booking_guest.checkout_projection(h.id);
  end if;
  if coalesce(length(txn),0) not between 1 and 120 or s.started_at is null
    or (s.transaction_id is not null and txn<>s.transaction_id)
  then raise exception 'Payment mismatch' using errcode='PT409'; end if;
  if action='bindShare' then
    if s.order_id is distinct from args->>'orderId' or coalesce(args->>'paymentUrl','') !~ '^https://'
      or (s.payment_url is not null and s.payment_url<>args->>'paymentUrl')
      then raise exception 'Payment mismatch' using errcode='PT409'; end if;
    update booking_guest.checkout_shares set transaction_id=txn,payment_url=args->>'paymentUrl' where order_id=s.order_id;
  elsif action='settle' then
    if s.amount_minor is distinct from (args->>'amountMinor')::bigint or h.channel is distinct from args->>'channel' then
      raise exception 'Amount mismatch' using errcode='PT409'; end if;
    if s.paid_at is not null then return booking_guest.checkout_projection(h.id); end if;
    update booking_guest.checkout_shares set transaction_id=txn,bank_reference=nullif(left(args->>'bankReference',160),''),paid_at=clock_timestamp() where order_id=s.order_id;
    if h.expires_at<=clock_timestamp() or h.state='review' then
      -- Funds may arrive after the hold has already been released or rebooked.
      update booking_guest.checkouts set state='review' where id=h.id;
    elsif not exists(select from booking_guest.checkout_shares p where p.checkout_id=h.id and p.paid_at is null) then
      select jsonb_agg(jsonb_build_object('slot',p.share_index,'payer',p.payer,'amount',p.amount_minor/100.0,
        'method','chillpay','reference',p.transaction_id,'bankReference',p.bank_reference,'receivedAt',p.paid_at,'confirmedBy','ChillPay') order by p.share_index)
      into receipts from booking_guest.checkout_shares p where p.checkout_id=h.id;
      entry:=h.entry||jsonb_build_object('paid',true,'paidAmount',h.total_minor/100.0,'paidAt',clock_timestamp(),
        'paidBy',h.entry->>'customer','paymentMethod','chillpay','paymentConfirmedBy','ChillPay',
        'paymentReference',receipts->0->>'reference','bankReference',receipts->0->>'bankReference','paymentChannel',h.channel);
      if jsonb_array_length(receipts)>1 then entry:=entry||jsonb_build_object('splitPayments',receipts); end if;
      -- If the staff calendar or recurring competitions changed outside a normal
      -- save, retain the payment for reconciliation instead of double booking.
      if not exists(select from booking_guest.unheld_offers(h.visit,'padel',calendar) o where o.resource=h.resource
        and o.minute=h.minute and o.duration=h.duration and o.coach is not distinct from h.coach) then
        update booking_guest.checkouts set state='review' where id=h.id;
      else
        update booking_guest.checkouts set state='confirmed' where id=h.id;
        update public.booking_calendar_records set records=jsonb_set(calendar,'{success-padel-bookings}',
          coalesce(calendar->'success-padel-bookings','[]'::jsonb)||jsonb_build_array(entry)),revision=revision+1 where id=1;
      end if;
    end if;
  else raise exception 'Invalid action' using errcode='PT400'; end if;
  return booking_guest.checkout_projection(h.id);
end;
$$;

create function booking_guest.checkout_dispatch(payload text,signature text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  args jsonb; expected text; calendar jsonb;
begin
  if octet_length(payload)>8192 then raise exception 'Invalid request' using errcode='PT400'; end if;
  select encode(extensions.hmac('booking-checkout-v1:'||payload,secret,'sha256'),'hex') into expected
    from booking_private.google_secret where singleton;
  if expected is null or signature is null or extensions.digest(signature,'sha256')<>extensions.digest(expected,'sha256') then
    raise exception 'Invalid signature' using errcode='42501'; end if;
  args:=payload::jsonb;
  if coalesce(abs(extract(epoch from clock_timestamp())-(args->>'issued')::bigint)>90,true) then
    raise exception 'Expired request' using errcode='42501'; end if;
  case args->>'action'
    when 'quote' then
      select records into strict calendar from public.booking_calendar_records where id=1;
      return booking_guest.checkout_quote(args,calendar);
    when 'hold','defer' then return booking_guest.hold_checkout(args);
    when 'deferHeld','startShare','resetShare','bindShare','settle','status' then return booking_guest.checkout_payment(args);
    else raise exception 'Invalid action' using errcode='PT400';
  end case;
end;
$$;
create function public.booking_guest_checkout(payload text,signature text) returns jsonb
language sql security invoker set search_path='' as $$ select booking_guest.checkout_dispatch(payload,signature); $$;
revoke all on function booking_guest.hold_checkout(jsonb),booking_guest.checkout_payment(jsonb),
  booking_guest.checkout_dispatch(text,text),public.booking_guest_checkout(text,text) from public,anon,authenticated;
grant execute on function booking_guest.checkout_dispatch(text,text),public.booking_guest_checkout(text,text) to anon;
notify pgrst,'reload schema';
commit;
