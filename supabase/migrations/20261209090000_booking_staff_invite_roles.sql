alter table public.booking_staff_access
  drop constraint booking_staff_access_role_check,
  add constraint booking_staff_access_role_check
    check (role in ('owner', 'front_desk', 'accountant', 'partner', 'pending')),
  add column invited_role text,
  add constraint booking_staff_invited_role_check check (
    case when role = 'pending' then
      invited_role is not null and invited_role in ('front_desk', 'accountant', 'partner')
    else invited_role is null end
  );
