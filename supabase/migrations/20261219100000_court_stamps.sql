begin;
alter table padel_rewards.cards add column balance integer;
create table padel_rewards.desks (token uuid primary key default gen_random_uuid());
alter table padel_rewards.desks enable row level security;
create table padel_rewards.court_codes (
 id uuid primary key default gen_random_uuid(),
 staff_note text, court smallint not null check(court between 1 and 4),
 hours smallint not null check(hours between 1 and 24),
 expires timestamptz not null default now()+interval '30 minutes',
 card uuid references padel_rewards.cards, claimed timestamptz, earned smallint, redeemed boolean
);
alter table padel_rewards.court_codes enable row level security;
create function public.make_court_scan(desk uuid,court_no int,hours_played int,note text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare k uuid;
begin
 if not exists(select 1 from padel_rewards.desks where token=desk) then raise exception 'Staff link required'; end if;
 insert into padel_rewards.court_codes(staff_note,court,hours)
 values(nullif(left(trim(note),40),''),court_no,hours_played) returning id into k;
 return k;
end $$;
create function public.court_scan_status(code uuid)
returns text language sql security definer set search_path='' as $$
 select case when claimed is not null then 'Claimed' when expires<=now() then 'Expired' else 'Open' end
 from padel_rewards.court_codes where id=code
$$;
create function public.court_card(holder uuid, code uuid default null, nickname text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 c padel_rewards.cards;
 s padel_rewards.court_codes;
 credits int:=0;
 used_reward boolean:=false;
 problem text;
begin
 if holder is null then raise exception 'Missing card'; end if;
 if code is not null then
   select * into s from padel_rewards.court_codes where id=code for update;
   if not found or s.expires<=now() then
     problem:='QR expired. Ask for a new code.';
   elsif s.claimed is not null then
     problem:='Code already used';
   else
     insert into padel_rewards.cards(id) values(holder) on conflict do nothing;
     select * into strict c from padel_rewards.cards where id=holder for update;
     used_reward:=coalesce(c.balance,c.visits%11)>=10;
     credits:=s.hours-used_reward::int;
     update padel_rewards.cards set visits=visits+1,
       balance=coalesce(balance,visits%11)+credits-10*used_reward::int where id=holder;
     update padel_rewards.court_codes set card=holder,claimed=now(),earned=credits,redeemed=used_reward where id=code;
   end if;
 elsif nickname is not null then
   insert into padel_rewards.cards(id,player) values(holder,nullif(left(trim(nickname),40),''))
   on conflict(id) do update set player=excluded.player;
 end if;
 select * into c from padel_rewards.cards where id=holder;
 return jsonb_build_object('visit',coalesce(c.visits,0),'name',c.player,'balance',coalesce(c.balance,c.visits%11,0),
 'earned',credits,'redeemed',used_reward,'error',problem);
end $$;
revoke all on function public.make_court_scan(uuid,int,int,text),public.court_card(uuid,uuid,text),public.court_scan_status(uuid) from public;
grant execute on function public.make_court_scan(uuid,int,int,text),public.court_card(uuid,uuid,text),public.court_scan_status(uuid) to anon,authenticated;
commit;
