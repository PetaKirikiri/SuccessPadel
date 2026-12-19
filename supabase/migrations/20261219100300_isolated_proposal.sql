begin;
-- Standalone proposal data. These codes cannot be used with the regular card RPC.
create table padel_rewards.demo_cards(id uuid primary key,player text,visits integer not null default 0,balance integer not null default 0);
alter table padel_rewards.demo_cards enable row level security;
create table padel_rewards.demo_codes (
 id uuid primary key default gen_random_uuid(),
 maker uuid not null, staff_note text, court smallint not null check(court between 1 and 4),
 hours smallint not null check(hours between 1 and 24),
 expires timestamptz not null default now()+interval '30 minutes',
 card uuid references padel_rewards.demo_cards, claimed timestamptz, earned smallint, redeemed boolean
);
alter table padel_rewards.demo_codes enable row level security;
create function public.demo_make_scan(desk uuid,court_no int,hours_played int,note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare k uuid;
begin
 perform pg_advisory_xact_lock(hashtext(desk::text));
 if (select count(*) from padel_rewards.demo_codes where maker=desk and expires>now())>=100 then raise exception 'Demo limit'; end if;
 insert into padel_rewards.demo_codes(maker,staff_note,court,hours)
 values(desk,nullif(left(trim(note),40),''),court_no,hours_played) returning id into k;
 return k;
end $$;
create function public.demo_scan_status(code uuid)
returns text language sql security definer set search_path='' as $$
 select case when claimed is not null then 'Claimed' when expires<=now() then 'Expired' else 'Open' end
 from padel_rewards.demo_codes where id=code
$$;
create function public.demo_card(holder uuid, code uuid default null, nickname text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 c padel_rewards.demo_cards;
 s padel_rewards.demo_codes;
 credits int:=0;
 used_reward boolean:=false;
 problem text;
begin
 if holder is null then raise exception 'Missing card'; end if;
 if code is not null then
   select * into s from padel_rewards.demo_codes where id=code for update;
   if not found or s.expires<=now() then
     problem:='QR expired. Ask for a new code.';
   elsif s.claimed is not null then
     problem:='Code already used';
   else
     insert into padel_rewards.demo_cards(id) values(holder) on conflict do nothing;
     select * into strict c from padel_rewards.demo_cards where id=holder for update;
     used_reward:=coalesce(c.balance,c.visits%11)>=10;
     credits:=s.hours-used_reward::int;
     update padel_rewards.demo_cards set visits=visits+1,
       balance=coalesce(balance,visits%11)+credits-10*used_reward::int where id=holder;
     update padel_rewards.demo_codes set card=holder,claimed=now(),earned=credits,redeemed=used_reward where id=code;
   end if;
 elsif nickname is not null then
   insert into padel_rewards.demo_cards(id,player) values(holder,nullif(left(trim(nickname),40),''))
   on conflict(id) do update set player=excluded.player;
 end if;
 select * into c from padel_rewards.demo_cards where id=holder;
 return jsonb_build_object('visit',coalesce(c.visits,0),'name',c.player,'balance',coalesce(c.balance,c.visits%11,0),
 'earned',credits,'redeemed',used_reward,'error',problem);
end $$;
revoke all on function public.demo_make_scan(uuid,int,int,text),public.demo_card(uuid,uuid,text),public.demo_scan_status(uuid) from public;
grant execute on function public.demo_make_scan(uuid,int,int,text),public.demo_card(uuid,uuid,text),public.demo_scan_status(uuid) to anon,authenticated;
create index demo_log on padel_rewards.demo_codes(maker,claimed desc);
create function public.demo_scan_log(desk uuid)
returns table (ref text,player_name text,note text,court_no smallint,hours_played smallint,added smallint,balance int,scanned timestamptz,redeemed boolean)
language sql security definer set search_path='' as $$
 select left(c.id::text,6),c.player,q.staff_note,q.court,q.hours,q.earned,c.balance,q.claimed,q.redeemed
 from padel_rewards.demo_codes q join padel_rewards.demo_cards c on c.id=q.card
 where q.maker=desk and q.claimed is not null order by q.claimed desc limit 50
$$;
revoke all on function public.demo_scan_log(uuid) from public;
grant execute on function public.demo_scan_log(uuid) to anon,authenticated;
commit;
