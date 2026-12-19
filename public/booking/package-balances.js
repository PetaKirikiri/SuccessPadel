// Opening balances use the existing package kinds and never create a payment.
export const packageSpecs = {
  padel5: {count:5}, padel10: {count:10}, private5: {count:5}, group5: {count:5},
};

export function packageLimit(pack, records) {
  const linked = key => (records[key] ?? []).filter(row => row.packageId === pack.id).length;
  const late = (records.lessonCancellations ?? []).filter(row => row.packageId === pack.id && row.late).length;
  return Math.max(0, pack.count - linked('success-padel-bookings') - linked('success-pilates-bookings') - late);
}

export function setPackageRemaining(pack, records, remaining) {
  const limit = packageLimit(pack, records);
  if (!Number.isInteger(remaining) || remaining < 0 || remaining > limit) {
    throw new Error('Enter 0–' + limit + ' sessions.');
  }
  return {...pack, previousSessionsUsed:limit - remaining};
}
