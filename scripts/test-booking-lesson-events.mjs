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

const play = {id:'play',activity:'play',court:'Court 3',date:'2026-12-05',time:'19:00',bookedBy:'Staff',duration:60};
const playDurations = [30,60,90,120];

test('staff can create and resize unpaid normal play in 30-minute steps through two hours', () => {
  for (const duration of playDurations) {
    const original = {...play,duration,price:1000*duration/60};
    const created = applyLessonChanges({},[original]);
    assert.deepEqual(created.output[key],[original]);
    assert.deepEqual(created.changes,[]);
    for (const next of playDurations) {
      const updated = {...original,duration:next,price:1000*next/60};
      assert.deepEqual(applyLessonChanges(created.output,[updated]).output[key],[updated]);
    }
  }
});

test('staff normal play starts every half hour and ends by 22:00', () => {
  for (const duration of [15,45,75,105,150,180]) {
    assert.throws(()=>applyLessonChanges({},[{...play,duration}]),/Choose 30, 60, 90 or 120/);
  }
  for (const duration of playDurations) {
    assert.doesNotThrow(()=>applyLessonChanges({},[{...play,time:'19:30',duration}]));
    for(const time of ['19:15','19:45'])assert.throws(()=>applyLessonChanges({},[{...play,time,duration}]),/:00 or :30/);
    assert.doesNotThrow(()=>applyLessonChanges({},[{...play,time:'20:00',duration}]));
  }
  assert.doesNotThrow(()=>applyLessonChanges({},[{...play,time:'21:30',duration:30}]));
  assert.throws(()=>applyLessonChanges({},[{...play,time:'21:30',duration:60}]),/valid court, date and time/);
  for (const duration of [90,120]) {
    assert.throws(()=>applyLessonChanges({},[{...play,time:'21:00',duration}]),/valid court, date and time/);
  }
  assert.doesNotThrow(()=>applyLessonChanges({},[{...play,time:'21:00'}]));
});

test('normal play checks the whole duration for conflicts and permits back-to-back bookings', () => {
  const adjacent = {...unpaid,id:'adjacent',date:play.date,time:'20:30'};
  const saved = {[key]:[adjacent,play]};
  const extend = duration => applyLessonChanges(saved,[adjacent,{...play,duration}]);
  assert.doesNotThrow(()=>extend(90));
  assert.throws(()=>extend(120),/Court already booked/);
  const halfHourGap = {...adjacent,time:'19:30'};
  const gap = {[key]:[halfHourGap]};
  assert.doesNotThrow(()=>applyLessonChanges(gap,[halfHourGap,{...play,duration:30}]));
  assert.throws(()=>applyLessonChanges(gap,[halfHourGap,play]),/Court already booked/);
  const event = {...adjacent,activity:'event',coach:null,eventId:'event'};
  assert.throws(()=>applyLessonChanges({},[{...play,duration:120}],undefined,undefined,[event]),/Court already booked/);
  assert.doesNotThrow(()=>applyLessonChanges({},[{...play,duration:90}],undefined,undefined,[event]));
  assert.doesNotThrow(()=>applyLessonChanges({},[{...play,duration:120}],undefined,undefined,[{...event,court:'Court 1'}]));
});

test('normal play durations do not extend the allowed coaching products', () => {
  const lesson = {...unpaid,time:'19:00'};
  const available = {'success-coach-availability':[{...lesson,duration:120}]};
  for (const duration of [30,120]) {
    assert.throws(()=>applyLessonChanges(available,[{...lesson,duration}]),/Lesson time unavailable/);
  }
  for (const duration of [60,90]) {
    assert.doesNotThrow(()=>applyLessonChanges(available,[{...lesson,duration}]));
  }
});

test('staff can move an online booking without resizing its checkout quote', () => {
  for (const payment of checkoutPayments) {
    for (const duration of [60,90,120]) {
      const original = {...play,...payment,bookedBy:'Online booking',duration};
      const moved = {...original,court:'Court 2',time:'16:00'};
      const stored = {[key]:[original]};
      assert.deepEqual(applyLessonChanges(stored,[moved]).output[key],[moved]);
      for (const next of playDurations.filter(value=>value!==duration)) {
        assert.throws(()=>applyLessonChanges(stored,[{...moved,duration:next}]),/original booking duration/);
      }
      assert.doesNotThrow(()=>applyLessonChanges(stored,[{...moved,time:'16:30'}]));
    }
  }
});

test('a saved payment or split locks the duration while still allowing same-length moves', () => {
  for (const payment of [{paid:true},{paidAmount:50},{paymentMethod:'chillpay'},
    {splitPayments:[{amount:500}]},{salesReceipts:[{amount:100}]}]) {
    const original = {...play,...payment};
    const stored = applyLessonChanges({},[original]).output;
    assert.doesNotThrow(()=>applyLessonChanges(stored,[{...original,time:'20:00'}]));
    assert.throws(()=>applyLessonChanges(stored,[{...play,duration:90}]),/original booking duration/);
  }
  assert.doesNotThrow(()=>applyLessonChanges({[key]:[play]},[{...play,duration:90,paid:true}]));
});
