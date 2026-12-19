import test from 'node:test';
import assert from 'node:assert/strict';
import {applyLessonChanges} from '../server/booking/lesson-events.mjs';
import {packageLimit} from '../public/booking/package-balances.js';
const key='success-padel-bookings';
const unpaid={id:'lesson',activity:'coaching',coach:'Peta',court:'Court 3',customerId:'customer',date:'2026-11-24',time:'21:00',duration:60,paid:false,price:2000};
const booking={...unpaid,packageId:'pack',paid:true,paymentMethod:'package',price:0};
const records={'success-coach-availability':[booking],'success-booking-packages-v1':[{id:'pack',memberId:'customer',kind:'padel10',count:10,previousSessionsUsed:8,purchased:'2026-11-24',expires:'2027-02-22'}]};
for(const [hour,late,left] of [['09:00',false,2],['09:01',true,1]]){
  test('Cancellation at '+hour,()=>{
    const created=applyLessonChanges(records,[booking]);
    assert.equal(created.changes[0].remaining,1);
    const cancelled=applyLessonChanges(created.output,[],Date.parse('2026-11-24T'+hour+':00+07:00'));
    assert.equal(cancelled.changes[0].remaining,left);
    assert.equal(cancelled.output.lessonCancellations[0].late,late);
    assert.equal(cancelled.output[key].length,0);
    assert.equal(applyLessonChanges(cancelled.output,[]).changes.length,0);
  });
}
test('Both recipients get the balance on booking and cancellation',async t=>{
  const {sendLessonNotices}=await import('../server/booking/lesson-events.mjs');
  const recipients=['U'+'1'.repeat(32),'U'+'2'.repeat(32)];
  const env={BOOKING_LINE_CHANNEL_ACCESS_TOKEN:'test',BOOKING_LINE_KET_USER_ID:recipients[0],BOOKING_LINE_PETA_USER_ID:recipients[1]};
  const previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  Object.assign(process.env,env);
  t.after(()=>{for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v});
  const sent=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{sent.push(JSON.parse(options.body));return {ok:true}});
  const b={...booking,customer:'Ket',customerId:'padel-card-012'};
  for(const kind of ['booked','cancelled']){
    assert.equal(await sendLessonNotices([{booking:b,kind,remaining:1}],true),true);
    assert.deepEqual(sent.splice(0).map(m=>[m.to,m.messages[0].text.includes(kind),m.messages[0].text.includes('1 lesson remaining')]),recipients.map(id=>[id,true,true]));
  }
});

test('Edits recheck availability and package ownership', () => {
  const current = applyLessonChanges(records, [booking]).output;
  assert.throws(() => applyLessonChanges(current, [{...booking, court:'Court 1'}]), /Lesson time unavailable/);
  assert.throws(() => applyLessonChanges(current, [{...booking, time:'20:00'}]), /Lesson time unavailable/);
  assert.throws(() => applyLessonChanges(current, [{...booking, customerId:'another-customer'}]), /Package unavailable/);
  assert.throws(() => applyLessonChanges(current, [{...booking, packageId:'unknown'}]), /Package unavailable/);
});

test('Payment and notes preserve unchanged historical lessons', () => {
  const historical = {...booking,paid:undefined,paymentMethod:undefined,price:undefined};
  const current = {...records,[key]:[historical],'success-coach-availability':[]};
  const updated = {...historical,coachingNote:'Follow up'};
  const result = applyLessonChanges(current, [updated]);
  assert.deepEqual(result.output[key], [updated]);
  assert.deepEqual(result.changes, []);
});

test('paying for an unpaid lesson with a credit and saving again uses exactly one session', () => {
  const pack = records['success-booking-packages-v1'][0];
  const left = state => packageLimit(pack,state) - pack.previousSessionsUsed;
  const open = applyLessonChanges(records,[unpaid]).output;
  assert.equal(left(open),2);
  const settled = applyLessonChanges(open,[booking]).output;
  assert.equal(left(settled),1);
  const edited = applyLessonChanges(settled,[{...booking,paidAmount:0,coachingNote:'Serve'}]);
  assert.equal(left(edited.output),1);
  assert.deepEqual(edited.changes,[]);
});

test('coaching credit payments require a single zero-price payment and a linked package', () => {
  for (const patch of [{packageId:null},{paid:false},{paymentMethod:'cash'},{price:2000},{paidAmount:10},
    {splitPayments:[{amount:1000}]},{salesReceipts:[{amount:2000}]}]) {
    assert.throws(() => applyLessonChanges(records,[{...booking,...patch}]),/Invalid package payment/);
  }
});

test('a credit cannot replace money already received for a lesson', () => {
  for (const patch of [{paid:true,paymentMethod:'cash'},{paidAmount:10},
    {splitPayments:[{amount:1000,receivedAt:'2026-11-24T12:00:00Z'}]},{salesReceipts:[{amount:500}]}]) {
    const current = {...records,[key]:[{...unpaid,...patch}]};
    assert.throws(() => applyLessonChanges(current,[booking]),/Payment already received/);
  }
});

test('Recurrence blocks future dates in either order without blocking preceding weeks', () => {
  const season = {
    eventId:'competition', activity:'event', weeklyOngoing:true,
    date:'2026-11-24', court:'Court 1', time:'21:00', duration:60,
  };
  const normalPlay = {
    id:'play', activity:'play', date:'2026-12-01', court:'Court 1', time:'21:00', duration:60,
  };
  const normalBooking = {[key]:[normalPlay]};
  assert.throws(() => applyLessonChanges({}, [normalPlay], undefined, undefined, [season]), /Court already booked/);
  assert.throws(() => applyLessonChanges(normalBooking, [normalPlay, season]), /Court already booked/);
  assert.doesNotThrow(() => applyLessonChanges({}, [{...normalPlay, date:'2026-11-17'}], undefined, undefined, [season]));
  assert.doesNotThrow(() => applyLessonChanges({}, [{...normalPlay, time:'20:00'}], undefined, undefined, [season]));
});

test('Coach overlap is shared across courts for changes to an existing lesson', () => {
  const original = {...unpaid, packageId:null};
  const occupied = {...original, id:'another-lesson', court:'Court 4', time:'20:00'};
  const availability = {...original, time:'20:00', duration:120};
  const saved = { [key]:[original, occupied], 'success-coach-availability':[availability] };
  assert.throws(() => applyLessonChanges(saved, [occupied, {...original, time:'20:00'}]), /Lesson time unavailable/);
  assert.doesNotThrow(() => applyLessonChanges(saved, [occupied, original]));
});

const checkoutPayments = [{paymentMethod:'chillpay',paid:true}, {requestedPaymentMethod:'later',paid:false}];
for (const payment of checkoutPayments) {
  test('public '+(payment.paid?'prepaid':'pay-at-club')+' bookings keep their cancellation cutoff for play and coaching', () => {
    const policy = {noticeHours:36,earlyOutcome:'credit',lateOutcome:'no_refund'};
    for (const activity of ['play','coaching']) {
      const slot = {...unpaid,activity,coach:activity==='coaching'?'Bia':null,packageId:null,
        bookedBy:'Online booking',cancellationPolicy:policy,...payment,date:'2026-12-05',time:'15:00'};
      const start = Date.parse(slot.date+'T15:00:00+07:00');
      for (const [hours,outcome] of [[36,'credit'],[35,'no_refund']]) {
        const result = applyLessonChanges({[key]:[slot]},[],start-hours*3600000,{id:slot.id,reason:'Schedule conflict'});
        const [cancelled] = activity==='play'?result.output.courtCancellations:result.output.lessonCancellations;
        assert.equal(cancelled.late,hours<36);
        assert.equal(cancelled.cancellationOutcome,outcome);
      }
    }
  });
}

test('staff can move a public booking at its existing duration; new staff play bookings keep the hourly rule', () => {
  const play = {id:'public-play',activity:'play',court:'Court 1',date:'2026-12-05',time:'15:00',bookedBy:'Online booking'};
  for (const payment of checkoutPayments) {
    for (const duration of [90,120]) {
      const original = {...play,...payment,duration};
      const moved = {...original,court:'Court 2',time:'16:00'};
      const stored = {[key]:[original]};
      assert.deepEqual(applyLessonChanges(stored,[moved]).output[key],[moved]);
      assert.throws(()=>applyLessonChanges(stored,[{...moved,duration:duration===90?120:90}]),/full hour/);
      assert.throws(()=>applyLessonChanges(stored,[{...moved,time:'16:30'}]),/full hour/);
      assert.throws(()=>applyLessonChanges({},[{...moved,bookedBy:'Staff'}]),/full hour/);
    }
  }
  assert.doesNotThrow(()=>applyLessonChanges({},[{...play,duration:60,bookedBy:'Staff'}]));
});
