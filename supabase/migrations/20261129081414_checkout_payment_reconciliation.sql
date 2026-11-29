begin;

-- Each acknowledgement applies to the number of receipts the owner actually saw.
-- A later payment makes the checkout outstanding again without erasing the audit trail.
create table booking_guest.checkout_reconciliations (
  checkout_id uuid not null references booking_guest.checkouts(id),
  paid_shares smallint not null check (paid_shares between 1 and 4),
  handled_at timestamptz not null default clock_timestamp(),
  handled_by uuid not null,
  primary key (checkout_id,paid_shares)
);
alter table booking_guest.checkout_reconciliations enable row level security;
revoke all on booking_guest.checkout_reconciliations from public,anon,authenticated;
create index checkout_shares_received on booking_guest.checkout_shares(checkout_id,paid_at) where paid_at is not null;

create function booking_private.checkout_reconciliation(request jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=(select auth.uid());
  h booking_guest.checkouts;
  receipts_count int;
  result jsonb;
begin
  if actor is null or not exists (
    select from public.booking_staff_access staff where staff.user_id=actor and staff.role='owner'
  ) or (coalesce((select auth.jwt()->>'aal'),'')<>'aal2' and not coalesce(booking_private.has_google_session(),false)) then
    raise exception 'Owner access required' using errcode='42501';
  end if;
  case request->>'action'
    when 'list' then
      with received as (
        select c.id,c.entry->>'customer' name,c.visit,c.minute,c.resource,c.total_minor,
          count(*) paid_shares,sum(p.amount_minor) paid_minor,max(p.paid_at) paid_at,
          jsonb_agg(jsonb_build_object('payer',p.payer,'amountMinor',p.amount_minor,'transactionId',p.transaction_id,
            'bankReference',p.bank_reference,'orderId',p.order_id,'paidAt',p.paid_at) order by p.share_index) receipts
        from booking_guest.checkout_shares p join booking_guest.checkouts c on c.id=p.checkout_id
        where p.paid_at is not null and (c.state='review' or (c.state='pending' and c.expires_at<=clock_timestamp()))
        group by c.id
      )
      select coalesce(jsonb_agg(jsonb_build_object('reference',r.id,'name',r.name,'date',r.visit,
        'minute',r.minute,'resource',r.resource,'totalMinor',r.total_minor,'paidMinor',r.paid_minor,
        'paidAt',r.paid_at,'receipts',r.receipts,'version',r.paid_shares) order by r.paid_at desc,r.id),'[]'::jsonb)
      into result from received r where not exists (
        select from booking_guest.checkout_reconciliations handled
        where handled.checkout_id=r.id and handled.paid_shares=r.paid_shares
      );
    when 'resolve' then
      select * into h from booking_guest.checkouts where id=(request->>'id')::uuid for update;
      if not found or not(h.state='review' or (h.state='pending' and h.expires_at<=clock_timestamp())) then
        raise exception 'No outstanding payment' using errcode='PT409'; end if;
      select count(*) into receipts_count from booking_guest.checkout_shares where checkout_id=h.id and paid_at is not null;
      if receipts_count=0 or receipts_count is distinct from (request->>'version')::int then
        raise exception 'Payment changed. Refresh the receipts.' using errcode='PT409'; end if;
      insert into booking_guest.checkout_reconciliations(checkout_id,paid_shares,handled_by)
        values(h.id,receipts_count,actor) on conflict(checkout_id,paid_shares) do nothing;
      result:=jsonb_build_object('reference',h.id,'resolved',true);
    else raise exception 'Invalid action' using errcode='PT400';
  end case;
  return result;
end;
$$;

create function public.booking_checkout_reconciliation(request jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select booking_private.checkout_reconciliation(request); $$;
revoke all on function public.booking_checkout_reconciliation(jsonb),booking_private.checkout_reconciliation(jsonb) from public,anon,authenticated;
grant execute on function public.booking_checkout_reconciliation(jsonb),booking_private.checkout_reconciliation(jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
