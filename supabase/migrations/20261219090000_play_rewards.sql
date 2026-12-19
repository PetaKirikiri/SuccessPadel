begin;
create schema if not exists padel_rewards;
revoke all on schema padel_rewards from public, anon, authenticated;
create table padel_rewards.cards (
  id uuid primary key, player text, visits integer not null default 0
);
create table padel_rewards.tickets (
  id uuid primary key default gen_random_uuid(), issuer uuid,
  expires timestamptz not null default now()+interval '3 minutes',
  card uuid references padel_rewards.cards, claimed timestamptz, visit integer
);
alter table padel_rewards.cards enable row level security;
alter table padel_rewards.tickets enable row level security;
create function public.padel_visit(action text, holder uuid default null, ticket uuid default null, nickname text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
 t padel_rewards.tickets;
 c padel_rewards.cards;
 problem text;
begin
 if action in ('issue','check') then
   if not coalesce(public.is_admin(),false) then raise exception 'Staff only'; end if;
   if action='issue' then
     insert into padel_rewards.tickets(issuer) values(auth.uid()) returning * into t;
   else
     select * into strict t from padel_rewards.tickets where id=ticket and issuer=auth.uid();
     select * into c from padel_rewards.cards where id=t.card;
   end if;
   return jsonb_build_object('code',t.id,'expired',t.expires<=now(),'visit',t.visit,'name',c.player,'ref',left(t.card::text,6));
 end if;
 if holder is null or action is null or action not in ('read','name','scan') then raise exception 'Invalid card'; end if;
 if action='scan' then
   select * into t from padel_rewards.tickets where id=ticket for update;
   if not found or t.expires<=now() or t.card is not null then
     problem:='Code used or expired';
   else
     insert into padel_rewards.cards as a(id,visits) values(holder,1)
       on conflict(id) do update set visits=a.visits+1 returning * into c;
     update padel_rewards.tickets set card=holder,claimed=now(),visit=c.visits where id=ticket;
   end if;
 elsif action='name' then
   insert into padel_rewards.cards(id,player) values(holder,nullif(left(trim(nickname),40),''))
     on conflict(id) do update set player=excluded.player;
 end if;
 select * into c from padel_rewards.cards where id=holder;
 return jsonb_build_object('visit',coalesce(c.visits,0),'name',c.player,'error',problem);
end $$;
revoke all on function public.padel_visit(text,uuid,uuid,text) from public;
grant execute on function public.padel_visit(text,uuid,uuid,text) to anon,authenticated;
commit;
