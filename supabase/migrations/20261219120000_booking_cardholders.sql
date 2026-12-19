begin;
create or replace function public.booking_loyalty(request text,signature text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 args jsonb:=request::jsonb;
 expected text;
 actor_role text;
 k uuid;
 result jsonb;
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
 case args->>'action'
 when 'loyalty-create' then
   insert into padel_rewards.demo_codes(maker,booking_actor,staff_note,court,hours)
   values(actor,actor,nullif(left(trim(args->>'name'),40),''),(args->>'court')::int,(args->>'hours')::int)
   returning id into k;
   return jsonb_build_object('code',k);
 when 'loyalty-log' then
   select coalesce(jsonb_agg(row_to_json(t) order by t.scanned desc),'[]'::jsonb) into result from (
    select left(c.id::text,6) ref,c.player,q.staff_note as note,q.court,q.hours,q.earned,c.balance,q.claimed scanned,q.redeemed
    from padel_rewards.demo_codes q join padel_rewards.demo_cards c on q.card=c.id
    where q.booking_actor is not null order by q.claimed desc limit 100
   ) t;
   -- One row per actual card, even when its last scan is outside the history window.
   return jsonb_build_object('rows',result,'cards',(
     select coalesce(jsonb_agg(to_jsonb(t) order by t.balance desc,t.scanned desc,t.ref),'[]'::jsonb)
     from (
       select distinct on (c.id) left(c.id::text,6) ref,c.player,q.staff_note note,c.balance,q.claimed scanned
       from padel_rewards.demo_cards c join padel_rewards.demo_codes q on q.card=c.id
       where q.booking_actor is not null and q.claimed is not null
       order by c.id,q.claimed desc,q.id desc
     ) t
   ),'status',(
    select case when claimed is not null then 'Claimed' when expires<=now() then 'Expired' else 'Open' end
    from padel_rewards.demo_codes where id=(args->>'code')::uuid and booking_actor=actor));
 else raise exception 'Unknown action';
 end case;
end $$;
revoke all on function public.booking_loyalty(text,text) from public,anon,authenticated;
grant execute on function public.booking_loyalty(text,text) to authenticated;
commit;
