import assert from 'node:assert/strict';
import test from 'node:test';
import {applyLessonChanges} from '../server/booking/lesson-events.mjs';
import {validatePackageChanges, validatePilatesCredits} from '../server/booking/package-balances.mjs';
import {packageLimit, setPackageRemaining} from '../public/booking/package-balances.js';
import {bookingAccessReport} from '../supabase/functions/booking-front-desk-password/report.mjs';

const key = 'success-booking-packages-v1';
const members = [{id:'customer'}, {id:'second'}, {id:'archived',deleted:true}];
const course = {
  memberId:'customer', kind:'padel10', count:10, purchased:'2026-12-01', expires:'2027-03-01',
};
const opening = {
  ...course, id:'package-10eb50bd-8f95-493d-9204-a6eae1cd76cd', imported:true, previousSessionsUsed:7,
};
const receipt = {
  ...course, id:'27c67fb4-daf4-46e5-87b8-cb5da1503b32', amount:18000, paid:true,
  paymentMethod:'cash', paidBy:'Player', paymentConfirmedBy:'Desk',
  paidAt:'2026-12-01T10:00:00.000Z', recordedOn:course.purchased,
};

test('opening credits for all courses do not create sales or replace an earlier payment', () => {
  const archived = {id:'legacy',memberId:'archived',kind:'legacy-course',paid:9000};
  const packages = [archived,receipt];
  validatePackageChanges({[key]:[archived]},packages,members);
  for (const [kind,count] of [['padel5',5],['padel10',10],['group5',5],['private5',5]]) {
    const next = [...packages,{...opening,kind,count,previousSessionsUsed:count-2}];
    validatePackageChanges({[key]:packages},next,members);
    const report = bookingAccessReport({[key]:next},'accountant','2026-12-01','2026-12-31');
    assert.deepEqual(report.entries.map(row => row.amount),[receipt.amount]);
  }
});

test('available credits exclude both calendars and late cancellations, including future bookings', () => {
  const session = {packageId:receipt.id,date:'2027-01-10'};
  const records = {
    [key]:[receipt],
    'success-padel-bookings':[session,{...session,packageId:'different'}],
    'success-pilates-bookings':[session],
    lessonCancellations:[{...session,late:true},{...session,late:false}],
  };
  assert.equal(packageLimit(receipt,records),7);
  const edited = setPackageRemaining(receipt,records,2);
  assert.equal(edited.previousSessionsUsed,5);
  validatePackageChanges(records,[edited],members);
  for (const n of [0,7]) {
    validatePackageChanges(records,[setPackageRemaining(receipt,records,n)],members);
  }
  for (const n of [-1,8,0.5,'1',null]) {
    assert.throws(() => setPackageRemaining(receipt,records,n));
    assert.throws(() => validatePackageChanges(records,[{...receipt,previousSessionsUsed:n}],members));
  }
  assert.equal(records[key][0].previousSessionsUsed,undefined);
});

test('balance edits preserve paid receipts, package ownership and other existing packages', () => {
  const records = {[key]:[receipt,opening]};
  for (const patch of [
    {memberId:'second'},{kind:'padel5'},{count:11},{amount:0},{paid:false},{paidBy:'Other'},
    {expires:'2027-04-01'},{purchased:'2026-12-02'},{imported:true},
  ]) {
    assert.throws(() => validatePackageChanges(records,[{...receipt,previousSessionsUsed:1,...patch},opening],members));
  }
  assert.throws(() => validatePackageChanges(records,[opening],members));
  assert.throws(() => validatePackageChanges(records,[opening,receipt,opening],members));
  assert.throws(() => validatePackageChanges({},[{...receipt,previousSessionsUsed:1}],members));
  assert.throws(() => validatePackageChanges({},[{...receipt,paid:false}],members));
});

test('removing and restoring a single package preserves other packages, receipts and balances', () => {
  const original = [receipt,opening];
  const report = packages => bookingAccessReport({[key]:packages},'accountant','2026-12-01','2026-12-31');
  for (const target of original) {
    const removed = original.map(pack => pack === target ? {...pack,removed:true} : pack);
    validatePackageChanges({[key]:original},removed,members);
    assert.deepEqual(report(removed),report(original));
    validatePackageChanges({[key]:removed},original,members);
    const flagged = {...target,removed:true};
    assert.throws(() => validatePackageChanges({},[flagged],members));
    assert.throws(() => validatePackageChanges({[key]:removed},removed.filter(pack=>!pack.removed),members));
    assert.throws(() => validatePackageChanges({[key]:[flagged]},[{...target,removed:false}],members));
    for (const patch of [{previousSessionsUsed:0},{memberId:'second'},{amount:0},{expires:'2027-02-28'}]) {
      assert.throws(() => validatePackageChanges({[key]:[target]},[{...flagged,...patch}],members));
      assert.throws(() => validatePackageChanges({[key]:[flagged]},[{...flagged,...patch}],members));
      assert.throws(() => validatePackageChanges({[key]:[flagged]},[{...target,...patch}],members));
    }
  }
});

test('removed coaching credits cannot pay a new or unpaid booking, but historical sessions can be cancelled', () => {
  const courts = 'success-padel-bookings';
  const lesson = {
    id:'first', activity:'coaching', customerId:opening.memberId, packageId:opening.id, coach:'Coach',
    paid:true, paymentMethod:'package', price:0,
    court:'Court 3', date:'2026-12-20', time:'10:00', duration:60,
  };
  const next = {...lesson,id:'second',time:'11:00'};
  const unpaid = {...next,packageId:null,paymentMethod:'later',paid:false,price:2000};
  const removed = {...opening,removed:true};
  const records = {[key]:[removed,receipt],[courts]:[lesson],'success-coach-availability':[{...lesson,duration:120}]};
  assert.throws(() => applyLessonChanges(records,[lesson,next]),/Package unavailable/);
  assert.throws(() => applyLessonChanges({...records,[courts]:[lesson,unpaid]},[lesson,next]),/Package unavailable/);
  const legacy = {...lesson,id:undefined};
  assert.throws(() => applyLessonChanges({...records,[courts]:[legacy]},[legacy,legacy]),/Package unavailable/);
  const edited = {...lesson,coachingNote:'Serve'};
  const independent = {...next,packageId:receipt.id};
  const retained = applyLessonChanges(records,[edited,independent]);
  assert.deepEqual(retained.output[courts],[edited,independent]);
  for (const [time,expected] of [['2026-12-18T00:00Z',3],['2026-12-20T02:00Z',2]]) {
    const {changes,output} = applyLessonChanges(records,[],Date.parse(time));
    assert.equal(changes[0].remaining,null);
    assert.equal(output.lessonCancellations[0].packageId,opening.id);
    validatePackageChanges(output,[opening,receipt],members);
    assert.equal(packageLimit(opening,output) - opening.previousSessionsUsed,expected);
    const restored = applyLessonChanges({...output,[key]:[opening,receipt]},[next]);
    assert.equal(restored.changes[0].remaining,expected-1);
  }
});

test('imported date corrections must cover booked sessions and consumed cancellations', () => {
  const session = {packageId:opening.id,date:'2026-12-19'};
  const records = {
    [key]:[opening],
    'success-padel-bookings':[session],
    lessonCancellations:[{...session,late:true,date:'2026-12-22'}],
  };
  const changed = {...opening,purchased:'2026-12-19',expires:'2026-12-22',previousSessionsUsed:5};
  validatePackageChanges(records,[changed],members);
  assert.throws(() => validatePackageChanges(records,[{...changed,purchased:'2026-12-20'}],members));
  assert.throws(() => validatePackageChanges(records,[{...changed,expires:'2026-12-21'}],members));
});

test('invalid opening balances, unknown customers and payment fields are rejected', () => {
  for (const patch of [
    {memberId:'archived'},{memberId:'absent'},{kind:'unknown'},{kind:'constructor'},{count:99},
    {previousSessionsUsed:-1},{previousSessionsUsed:11},{previousSessionsUsed:'2'},
    {purchased:'2026-02-30'},{expires:'2026-11-01'},{expires:'2026-12'},{id:'bad-id'},
    {paid:true},{amount:0},{paidAt:'2026-12-01T12:00:00Z'},{paymentMethod:'cash'},
  ]) {
    assert.throws(() => validatePackageChanges({},[{...opening,...patch}],members));
  }
});

test('the last imported coaching credit is consumed exactly once', () => {
  const course = setPackageRemaining(opening,{},1);
  validatePackageChanges({},[course],members);
  const lesson = {
    id:'first', activity:'coaching', customerId:course.memberId, packageId:course.id, coach:'Coach',
    paid:true, paymentMethod:'package', price:0,
    court:'Court 3', date:'2026-12-20', time:'10:00', duration:60,
  };
  const data = {[key]:[course],'success-coach-availability':[{...lesson,duration:120}]};
  const {changes,output} = applyLessonChanges(data,[lesson]);
  assert.equal(changes[0].remaining,0);
  const second = {...lesson,id:'second',time:'11:00'};
  assert.throws(() => applyLessonChanges(output,[lesson,second]),/Package unavailable/);
  const corrected = setPackageRemaining(course,output,1);
  validatePackageChanges(output,[corrected],members);
  assert.equal(applyLessonChanges({...output,[key]:[corrected]},[lesson,second]).changes[0].remaining,0);
});

const pilates = 'success-pilates-bookings';
const pilatesPack = {...opening,kind:'private5',count:5,previousSessionsUsed:2};
const privateSession = {
  customerId:pilatesPack.memberId,packageId:pilatesPack.id,service:'private',
  date:pilatesPack.purchased,time:'10:00',room:'Room 1',duration:60,
  paid:true,paymentMethod:'package',price:0,
};

test('removed Pilates credits retain earlier sessions and allow cancellations without letting staff spend them again', () => {
  for (const [service,kind] of [['private','private5'],['group','group5']]) {
    const pack = {...pilatesPack,kind};
    const session = {...privateSession,service};
    const records = {[key]:[{...pack,removed:true}],[pilates]:[session]};
    validatePilatesCredits(records,[{...session,salesBilled:true}]);
    validatePilatesCredits(records,[]);
    const next = {...session,time:'11:00'};
    assert.throws(() => validatePilatesCredits(records,[session,next]),/Package unavailable/);
    assert.throws(() => validatePilatesCredits(records,[session,session]),/Package unavailable/);
    validatePackageChanges(records,[pack],members);
    validatePilatesCredits({...records,[key]:[pack]},[session,next]);
  }
});

test('Pilates credits cover matching private and group sessions on both package boundaries', () => {
  const group = {...receipt,kind:'group5',count:5};
  const unpaid = {...privateSession,paid:false,price:1500,packageId:null,paymentMethod:undefined};
  const records = {[key]:[pilatesPack,group],[pilates]:[unpaid]};
  const next = [privateSession,{...privateSession,service:'group',packageId:group.id,date:group.expires}];
  validatePilatesCredits(records,next);
  assert.equal(packageLimit(pilatesPack,{...records,[pilates]:next}) - pilatesPack.previousSessionsUsed,2);
  assert.equal(packageLimit(group,{...records,[pilates]:next}),4);
});

test('Pilates credits reject mismatched customers, services, dates and payment amounts', () => {
  const records = {[key]:[pilatesPack,receipt],[pilates]:[privateSession]};
  for (const patch of [
    {customerId:'second'},{customerId:null},{packageId:receipt.id},{packageId:null},{packageId:'missing'},
    {service:'group'},{service:'duo'},{date:'2026-11-30'},{date:'2027-03-02'},{date:'2027-02-30'},
    {paid:false},{paymentMethod:'cash'},{price:1500},{paidAmount:1},
  ]) {
    assert.throws(() => validatePilatesCredits(records,[{...privateSession,...patch}]),/Package unavailable|Invalid package payment/);
  }
});

test('Pilates credits cannot replace confirmed cash or a partial payment', () => {
  for (const payment of [{paid:true,paymentMethod:'cash'}, {paid:false,paidAmount:500}]) {
    const paid = {...privateSession,packageId:null,price:1500,...payment};
    const records = {[key]:[pilatesPack],[pilates]:[paid]};
    assert.throws(() => validatePilatesCredits(records,[privateSession]),/Payment already received/);
  }
});

test('Pilates checks the complete proposed balance, including existing sessions and late cancellations', () => {
  const records = {
    [key]:[pilatesPack],[pilates]:[privateSession],
    lessonCancellations:[{packageId:pilatesPack.id,late:true},{packageId:pilatesPack.id,late:false}],
  };
  const second = {...privateSession,time:'11:00'};
  validatePilatesCredits(records,[privateSession,second]);
  assert.throws(() => validatePilatesCredits(records,[privateSession,second,{...second,time:'12:00'}]),/Package unavailable/);
  records['success-padel-bookings'] = [{packageId:pilatesPack.id}];
  validatePilatesCredits(records,[second]);
  assert.throws(() => validatePilatesCredits(records,[privateSession,second]),/Package unavailable/);
});

test('historical Pilates credits survive unrelated changes but cannot be reused', () => {
  const legacy = {...privateSession,packageId:'retired',paid:undefined};
  const records = {[pilates]:[legacy]};
  const cash = {...privateSession,packageId:null,paymentMethod:'cash',price:1500};
  validatePilatesCredits(records,[cash,{...legacy,salesBilled:true}]);
  assert.throws(() => validatePilatesCredits(records,[legacy,{...legacy}]),/Package unavailable/);
});
