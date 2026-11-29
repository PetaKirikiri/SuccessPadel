import {createClient} from '@supabase/supabase-js';

const outcomes = {
  refund: 'a full refund',
  credit: 'full club credit',
  no_refund: 'no refund or credit',
};
const fields = 'revision,notice_hours,early_outcome,late_outcome';

export function checkoutPolicyView(row) {
  if (!row) throw new Error('Cancellation terms are unavailable.');
  const {revision, notice_hours:noticeHours, early_outcome:earlyOutcome, late_outcome:lateOutcome} = row;
  if (revision === 0) return {version:'0', noticeHours:null, earlyOutcome:null, lateOutcome:null, summary:''};
  if (!Number.isInteger(revision) || !Number.isInteger(noticeHours) ||
      !Object.hasOwn(outcomes, earlyOutcome) || !Object.hasOwn(outcomes, lateOutcome)) {
    throw new Error('Cancellation terms are unavailable.');
  }
  const onTime = noticeHours === 0 ? 'by the start time' :
    'at least ' + noticeHours + (noticeHours === 1 ? ' hour' : ' hours') + ' before the start';
  const summary = 'Cancellations ' + onTime + ' receive ' + outcomes[earlyOutcome] +
    '. Later cancellations receive ' + outcomes[lateOutcome] + '.';
  return {version:String(revision), noticeHours, earlyOutcome, lateOutcome, summary};
}

export async function readCheckoutPolicy(db) {
  const client = db ?? createClient(process.env.BOOKING_SUPABASE_URL, process.env.BOOKING_SUPABASE_PUBLISHABLE_KEY, {
    auth:{persistSession:false, autoRefreshToken:false, detectSessionInUrl:false},
  });
  const {data, error} = await client.from('booking_checkout_policy').select(fields).eq('id', 1).maybeSingle();
  if (error) throw new Error('Could not load cancellation terms.');
  // Public readers see no row until the owner publishes a policy. A read error above
  // must still block checkout so guests can't skip already-published terms.
  return checkoutPolicyView(data ?? (!db ? {revision:0} : null));
}

export async function saveCheckoutPolicy(db, body, send) {
  const {version, noticeHours, earlyOutcome, lateOutcome} = body;
  if (!/^(0|[1-9]\d{0,9})$/.test(String(version)) || Number(version) >= 2147483647 ||
      !Number.isInteger(noticeHours) || noticeHours < 0 || noticeHours > 8760 ||
      !Object.hasOwn(outcomes, earlyOutcome) || !Object.hasOwn(outcomes, lateOutcome)) {
    return send(400, {error:'Choose a cancellation cutoff and both outcomes.'});
  }
  const {data, error} = await db.from('booking_checkout_policy').update({
    notice_hours:noticeHours, early_outcome:earlyOutcome, late_outcome:lateOutcome,
  }).eq('id', 1).eq('revision', Number(version)).select(fields).maybeSingle();
  if (error) return send(503, {error:'Could not save cancellation terms.'});
  if (!data) return send(409, {error:'Settings have changed. Reload the settings and try again.'});
  return send(200, checkoutPolicyView(data));
}
