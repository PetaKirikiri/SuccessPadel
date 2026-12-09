const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const bangkokDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Bangkok'});
const paymentMethods = new Set(['chillpay','test-card','test-qr','test-true','cash','package','later']);
const bookingSources = [
  ['success-padel-bookings','Padel'], ['success-pilates-bookings','Pilates'],
  ['courtCancellations','Padel'], ['lessonCancellations','Padel'],
];

export function bookingAccessReport(records, role, from, to, members = []) {
  const totals = new Map();
  const entries = [];
  const seen = new Set();
  const includes = date => typeof date === 'string' && datePattern.test(date) && date >= from && date <= to;
  const daily = date => {
    if (!totals.has(date)) totals.set(date, {date, received:0, courtMinutes:0});
    return totals.get(date);
  };
  function recordPayment(activity, payment) {
    if (!payment || !Number.isFinite(payment.amount)) return;
    const time = Date.parse(payment.receivedAt);
    if (!Number.isFinite(time)) return;
    const date = bangkokDate.format(time);
    if (!includes(date)) return;
    daily(date).received += payment.amount;
    if (role === 'accountant') {
      entries.push({
        date, activity, amount:payment.amount,
        method:paymentMethods.has(payment.method) ? payment.method : null,
        reference:typeof payment.reference === 'string' ? payment.reference.slice(0, 128) : null,
      });
    }
  }
  for (const [key, activity] of bookingSources) {
    for (const row of records[key] ?? []) {
      if (!row || row.eventId || row.preview || row.databaseSample || (row.id && seen.has(row.id))) continue;
      if (row.id) seen.add(row.id);
      if (key === 'success-padel-bookings' && includes(row.date) && Number.isFinite(row.duration)) {
        daily(row.date).courtMinutes += row.duration;
      }
      const confirmed = row.splitPayments ?? (row.paid ? [{
        amount:row.paidAmount ?? row.price, receivedAt:row.paidAt,
        method:row.paymentMethod, reference:row.paymentReference,
      }] : []);
      for (const payment of [...confirmed, ...(row.salesReceipts ?? [])]) recordPayment(activity, payment);
    }
  }
  for (const pack of records['success-booking-packages-v1'] ?? []) {
    if (pack?.paid === true || typeof pack?.paid === 'number') recordPayment('Package', {
      amount:typeof pack.paid === 'number' ? pack.paid : pack.amount,
      method:pack.paymentMethod, receivedAt:pack.paidAt,
    });
  }
  for (const member of members) {
    for (const payment of member?.membershipPayments ?? []) {
      if (payment?.paid === true) recordPayment('Membership', {
        amount:payment.amount, method:payment.paymentMethod, receivedAt:payment.paidAt,
      });
    }
  }
  return role === 'accountant'
    ? {entries:entries.sort((a,b) => b.date.localeCompare(a.date))}
    : {days:[...totals.values()].sort((a,b) => b.date.localeCompare(a.date))};
}
