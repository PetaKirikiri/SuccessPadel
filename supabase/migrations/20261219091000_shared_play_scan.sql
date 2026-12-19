begin;
create index rewards_card_history on padel_rewards.tickets(card,claimed);
create function public.padel_daily_scan(holder uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c padel_rewards.cards;
  today date := (now() at time zone 'Asia/Bangkok')::date;
begin
  if holder is null then raise exception 'Missing card'; end if;
  insert into padel_rewards.cards(id) values(holder) on conflict do nothing;
  select * into strict c from padel_rewards.cards where id=holder for update;
  if not exists(select 1 from padel_rewards.tickets where card=holder
    and claimed >= (today::timestamp at time zone 'Asia/Bangkok')) then
    update padel_rewards.cards set visits=visits+1 where id=holder returning * into c;
    insert into padel_rewards.tickets(card,claimed,visit) values(holder,now(),c.visits);
  end if;
  return jsonb_build_object('visit',c.visits,'name',c.player);
end $$;
revoke all on function public.padel_daily_scan(uuid) from public;
grant execute on function public.padel_daily_scan(uuid) to anon,authenticated;
commit;
