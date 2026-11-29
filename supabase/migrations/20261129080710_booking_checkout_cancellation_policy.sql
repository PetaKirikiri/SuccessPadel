-- This singleton contains only terms intended for display at public checkout.
create table public.booking_checkout_policy (
  id smallint primary key check (id = 1),
  revision integer not null default 0 check (revision >= 0),
  notice_hours integer check (notice_hours between 0 and 8760),
  early_outcome text check (early_outcome in ('refund', 'credit', 'no_refund')),
  late_outcome text check (late_outcome in ('refund', 'credit', 'no_refund')),
  check ((revision = 0 and notice_hours is null and early_outcome is null and late_outcome is null)
      or (revision > 0 and notice_hours is not null and early_outcome is not null and late_outcome is not null))
);
insert into public.booking_checkout_policy (id) values (1);
alter table public.booking_checkout_policy enable row level security;
revoke all on public.booking_checkout_policy from public, anon, authenticated;
grant select on public.booking_checkout_policy to anon, authenticated;
grant update (notice_hours, early_outcome, late_outcome) on public.booking_checkout_policy to authenticated;

create policy read_published_checkout_policy on public.booking_checkout_policy
  for select to anon, authenticated using (revision > 0);
create policy owner_reads_checkout_settings on public.booking_checkout_policy
  for select to authenticated using (
    exists (select 1 from public.booking_staff_access where role = 'owner' and user_id = (select auth.uid()))
    and ((select auth.jwt()->>'aal') = 'aal2' or (select booking_private.has_google_session()))
  );
create policy owner_updates_checkout_settings on public.booking_checkout_policy
  for update to authenticated using (
    exists (select 1 from public.booking_staff_access where role = 'owner' and user_id = (select auth.uid()))
    and ((select auth.jwt()->>'aal') = 'aal2' or (select booking_private.has_google_session()))
  );

create function booking_private.version_checkout_policy() returns trigger
language plpgsql set search_path = '' as $$
begin
  if row(new.notice_hours, new.early_outcome, new.late_outcome)
      is distinct from row(old.notice_hours, old.early_outcome, old.late_outcome) then
    new.revision := old.revision + 1;
  end if;
  return new;
end;
$$;
revoke all on function booking_private.version_checkout_policy() from public, anon, authenticated;
create trigger version_checkout_policy before update on public.booking_checkout_policy
  for each row execute function booking_private.version_checkout_policy();
