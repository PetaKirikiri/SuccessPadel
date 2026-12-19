begin;
revoke execute on function public.demo_make_scan(uuid,int,int,text),public.demo_scan_log(uuid),
 public.demo_scan_status(uuid),public.make_court_scan(uuid,int,int,text),public.court_scan_status(uuid)
 from public,anon,authenticated;
update padel_rewards.demo_codes set expires=now() where booking_actor is null and claimed is null and expires>now();
commit;
