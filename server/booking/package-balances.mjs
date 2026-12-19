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
  if (previous.size) throw Error('Packages cannot be removed.');
}
