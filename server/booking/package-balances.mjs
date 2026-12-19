import {isDeepStrictEqual} from 'node:util';
import {packageLimit, packageSpecs} from '../../public/booking/package-balances.js';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const packageFields = ['id','memberId','kind','count','purchased','expires'];
const importedFields = new Set([...packageFields,'imported','previousSessionsUsed']);
const receiptFields = new Set([...packageFields,'amount','paid','paymentMethod','paidBy','paymentConfirmedBy','paidAt','recordedOn']);

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
}

// Historical credits may have no receipt fields. An unrelated edit must not charge them again.
export function validateCreditPayment(row, previous) {
  if (previous && ['packageId','paymentMethod','paid','price','splitPayments','salesReceipts'].every(
    field => isDeepStrictEqual(row[field],previous[field])) && (row.paidAmount ?? 0) === (previous.paidAmount ?? 0)) return;
  if (previous?.packageId && previous.packageId !== row.packageId) throw Error('Package unavailable.');
  if (previous && !previous.packageId && (previous.paid || previous.paidAmount > 0 ||
      previous.splitPayments?.some(payment => payment.receivedAt) || previous.salesReceipts?.some(payment => payment.amount > 0))) {
    throw Error('Payment already received.');
  }
  if (!row.packageId || row.paid !== true || row.paymentMethod !== 'package' || row.price !== 0 ||
      (row.paidAmount ?? 0) !== 0 || row.splitPayments?.length || row.salesReceipts?.some(payment => payment.amount > 0)) {
    throw Error('Invalid package payment.');
  }
}

// Pilates bookings may lack IDs. Retain legacy credits on unrelated edits, matching each row only once.
function pilatesCreditKey(row) {
  return JSON.stringify([row.id,row.date,row.time,row.room,row.duration,row.service,row.customerId,
    row.packageId,row.paymentMethod,row.paid,row.price,row.paidAmount,row.splitPayments,row.salesReceipts]);
}

export function validatePilatesCredits(records, rows) {
  const prior = records['success-pilates-bookings'] ?? [];
  const stored = new Map();
  for (const row of prior) {
    if (!row.packageId && row.paymentMethod !== 'package') continue;
    const key = pilatesCreditKey(row);
    stored.set(key,(stored.get(key) ?? 0) + 1);
  }
  const packages = new Map((records['success-booking-packages-v1'] ?? []).map(pack => [pack.id,pack]));
  const affected = new Set();
  for (const row of rows) {
    if (!row.packageId && row.paymentMethod !== 'package') continue;
    const key = pilatesCreditKey(row);
    if (stored.get(key)) {
      stored.set(key,stored.get(key) - 1);
      continue;
    }
    const pack = packages.get(row.packageId);
    const kind = row.service === 'private' ? 'private5' : row.service === 'group' ? 'group5' : null;
    if (!pack || pack.removed || !row.packageId || !row.customerId || pack.memberId !== row.customerId ||
        !kind || pack.kind !== kind || !validDate(row.date) ||
        !(pack.purchased <= row.date && row.date <= pack.expires)) {
      throw Error('Package unavailable.');
    }
    const previous = prior.find(old => row.id ? old.id === row.id :
      !old.id && old.date === row.date && old.time === row.time && old.room === row.room && old.customerId === row.customerId);
    validateCreditPayment(row,previous);
    affected.add(pack);
  }

  // Count the proposed calendar once. packageLimit clamps overdrawn balances to zero.
  const otherSessions = {...records,'success-pilates-bookings':[]};
  for (const pack of affected) {
    const available = packageLimit(pack,otherSessions) - (pack.previousSessionsUsed ?? 0);
    if (!Number.isSafeInteger(available) || rows.filter(row => row.packageId === pack.id).length > available) {
      throw Error('Package unavailable.');
    }
  }
}

function validateDates(pack, records) {
  if (!validDate(pack.purchased) || !validDate(pack.expires) || pack.purchased > pack.expires) {
    throw Error('Check the package dates.');
  }
  for (const key of ['success-padel-bookings','success-pilates-bookings','lessonCancellations']) {
    if (records[key]?.some(row => row.packageId === pack.id && (key !== 'lessonCancellations' || row.late) &&
        !(pack.purchased <= row.date && row.date <= pack.expires))) {
      throw Error('Package dates must cover existing sessions.');
    }
  }
}

function validateNewPackage(pack) {
  if (typeof pack.kind !== 'string' || !Object.hasOwn(packageSpecs, pack.kind) || pack.count !== packageSpecs[pack.kind].count) {
    throw Error('Choose a valid package.');
  }
  if (pack.imported === true) {
    if (!pack.id.startsWith('package-') || !uuid.test(pack.id.slice(8)) ||
        Object.keys(pack).some(field => !importedFields.has(field))) {
      throw Error('Invalid opening balance.');
    }
  } else if (!uuid.test(pack.id) || Object.keys(pack).some(field => !receiptFields.has(field)) ||
      pack.paid !== true || !Number.isFinite(pack.amount) || pack.amount < 0 ||
      !['cash','test-card','test-qr','test-true'].includes(pack.paymentMethod) ||
      pack.recordedOn !== pack.purchased || typeof pack.paidAt !== 'string' || !Number.isFinite(Date.parse(pack.paidAt))) {
    throw Error('Invalid package payment.');
  }
}

export function validatePackageChanges(records, rows, members) {
  const stored = records['success-booking-packages-v1'] ?? [];
  const previous = new Map(stored.map(pack => [pack.id, pack]));
  if (stored.length !== previous.size) throw Error('Duplicate package on file.');
  const seen = new Set();
  for (const pack of rows) {
    if (!pack || seen.has(pack.id)) {
      throw Error('Invalid or duplicate package.');
    }
    seen.add(pack.id);
    const old = previous.get(pack.id);
    previous.delete(pack.id);
    // Historical purchases may predate the current catalog and receipt format.
    if (old && isDeepStrictEqual(old,pack)) continue;
    if (typeof pack.id !== 'string' || !pack.id) throw Error('Invalid package.');
    if (!pack.memberId || !members.some(member => member.id === pack.memberId && !member.deleted)) {
      throw Error('Select a current customer.');
    }
    // Removal and restoration change only the flag. Keep the original balance and receipt intact.
    if (old && (old.removed === true || pack.removed === true)) {
      const [active, removed] = old.removed === true ? [pack,old] : [old,pack];
      if (Object.hasOwn(active,'removed') || !isDeepStrictEqual({...active,removed:true},removed)) {
        throw Error('Package details cannot be changed.');
      }
      continue;
    }
    if (old) {
      const editable = {...old,previousSessionsUsed:pack.previousSessionsUsed};
      if (old.imported === true) {
        editable.purchased = pack.purchased;
        editable.expires = pack.expires;
      }
      if (!isDeepStrictEqual(editable,pack)) throw Error('Package details cannot be changed.');
    } else {
      validateNewPackage(pack);
    }
    if (!old || old.purchased !== pack.purchased || old.expires !== pack.expires) validateDates(pack,records);
    if (old || pack.imported === true) {
      if (!Number.isSafeInteger(pack.count) || !Number.isSafeInteger(pack.previousSessionsUsed) ||
          pack.previousSessionsUsed < 0 || pack.previousSessionsUsed > packageLimit(pack,records)) {
        throw Error('Check the remaining sessions.');
      }
    }
  }
  if (previous.size) throw Error('Package history cannot be deleted.');
}
