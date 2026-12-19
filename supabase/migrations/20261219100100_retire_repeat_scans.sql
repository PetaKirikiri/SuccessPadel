begin;
-- Retire the reusable demo and legacy stamp endpoints.
do $$ begin
 if to_regprocedure('public.padel_daily_scan(uuid)') is not null then
  revoke execute on function public.padel_daily_scan(uuid) from public, anon,authenticated;
 end if;
 if to_regclass('padel_rewards.demo_window') is not null then
  update padel_rewards.demo_window set until_at=now();
 end if;
end $$;
revoke execute on function public.padel_visit(text,uuid,uuid,text) from public,anon,authenticated;
commit;
