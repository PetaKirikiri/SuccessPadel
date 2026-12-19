import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/booking-staff.mjs';
import {accessCookie, beginRemembered, rememberCookie, returningCookie, saveBrowserSession, ownerLifetime, staffLifetime} from '../server/booking/browser-session.mjs';
import {bookingAccessReport} from '../supabase/functions/booking-front-desk-password/report.mjs';

const now = Math.floor(Date.now()/1000);
const user = {id:'test-user', email:'test@example.invalid', app_metadata:{}};
const subject = 'booking-session-test';
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function session(signedIn) {
  const claims = {sub:user.id,session_id:subject,iat:now,exp:now+3600,aal:'aal1',
    amr:[{method:'password',timestamp:signedIn}]};
  return {access_token:[encode({alg:'HS256'}),encode(claims),'c2ln'].join('.'), refresh_token:'test-rotated', token_type:'bearer',expires_in:3600,user};
}
function response() {
  const headers = new Map();
  return {headers,setHeader:(k,v)=>headers.set(k,v), getHeader:k=>headers.get(k),
    status(status){this.statusCode=status; return this;}, json(payload){this.payload=payload;}};
}
function jar(res) {
  return Object.fromEntries(res.getHeader('Set-Cookie').map(c=>c.split(';')[0].split('=')));
}
function cookies(values) { return Object.entries(values).map(([key,value])=>key+'='+value).join('; '); }
async function probe(cookies, action='session', details={}) {
  const res=response();
  await handler({method:'POST',headers:{host:'test.example',origin:'https://test.example','content-type':'application/json',cookie:cookies},body:{action,...details}},res);
  return res;
}

test('public and remembered booking entry', async t => {
  process.env.BOOKING_SUPABASE_URL='https://booking-test.invalid';
  process.env.BOOKING_SUPABASE_PUBLISHABLE_KEY='test-key';
  process.env.BOOKING_GOOGLE_SESSION_KEY='booking-test-only';
  const guest = await probe('');
  assert.equal(guest.statusCode,401);
  assert.equal(guest.payload.returning,false);
  for(const [role,hours,active] of [['owner',4,true],['owner',5,false],['front_desk',24,true],['front_desk',720,false]]) {
    await t.test(role+' after '+hours+' hours',async t=>{
      const start=now-hours*3600;
      const provider=session(start);
      const remembered=beginRemembered(provider,role,role==='owner',start);
      assert.equal(remembered.until-start,role==='owner'?ownerLifetime:staffLifetime);
      const initial=response(); saveBrowserSession(initial, provider, remembered, start);
      const saved=jar(initial);
      // The access cookie has expired while the browser was closed.
      const calls=[];
      t.mock.method(globalThis,'fetch',async (input,options={})=>{
        const {pathname,search}=new URL(typeof input==='string'?input:input.url);
        calls.push(pathname+search);
        let body;
        if(pathname==='/auth/v1/token') body=provider;
        else if(pathname==='/auth/v1/user') body=user;
        else if(pathname==='/rest/v1/booking_staff_access') body=[{role}];
        else if(pathname==='/rest/v1/rpc/booking_accept_google_session' || pathname==='/rest/v1/rpc/booking_has_google_session') body=true;
        else throw new Error('Unexpected data request '+pathname);
        return Response.json(body);
      });
      const result=await probe(cookies({[rememberCookie]:saved[rememberCookie],[returningCookie]:'1'}));
      assert.equal(result.statusCode,active?200:401);
      if(active) {
        assert.deepEqual(result.payload,{role});
        assert.ok(calls.includes('/auth/v1/token?grant_type=refresh_token'));
        assert.ok(result.getHeader('Set-Cookie').every(value=>value.includes('Secure; HttpOnly; SameSite=Strict')));
        if(role==='owner') assert.equal(result.getHeader('X-Booking-Reauth-At'),String(start+ownerLifetime));
      } else {
        assert.equal(calls.length,0);
        assert.equal(result.payload.returning,true);
      }
    });
  }
  await t.test('sign-out clears browser recognition',async()=>{
    const result=await probe(cookies({[returningCookie]:'1'}),'logout');
    assert.equal(result.statusCode,200);
    assert.ok(result.getHeader('Set-Cookie').every(cookie=>cookie.includes('Max-Age=0')));
    assert.ok(Object.hasOwn(jar(result),returningCookie));
  });
});

test('customer notes round-trip only through the staff roster and are limited to 1,000 characters', async t => {
  process.env.BOOKING_SUPABASE_URL='https://booking-test.invalid';
  process.env.BOOKING_SUPABASE_PUBLISHABLE_KEY='test-key';
  const cookie=cookies({[accessCookie]:session(now).access_token});
  const customer={id:'c1',name:'Sam',membershipPayments:[{paid:true,amount:300,paidAt:'2026-12-19T03:00:00Z'}]};
  const note='Private staff note\n'.padEnd(1000,'ก');
  let role='front_desk', roster={members:[customer], revision:1};
  t.mock.method(globalThis,'fetch',async (input,options={})=>{
    const {pathname}=new URL(typeof input==='string'?input:input.url);
    if(pathname==='/auth/v1/user')return Response.json(user);
    if(pathname==='/rest/v1/booking_staff_access')return Response.json([{role}]);
    if(pathname==='/rest/v1/rpc/booking_has_google_session')return Response.json(true);
    if(pathname==='/rest/v1/booking_member_roster'){
      if(options.method==='PATCH'){
        roster=JSON.parse(options.body);
        return Response.json({revision:roster.revision});
      }
      return Response.json(roster);
    }
    throw new Error('Unexpected data request '+pathname);
  });
  const save=staffNote=>probe(cookie,'save',{members:[{...customer,staffNote}],revision:roster.revision});
  for(const invalid of [note+'a',{},false,12,null])assert.equal((await save(invalid)).statusCode,400);
  assert.equal(roster.revision,1);
  assert.equal((await save(note)).statusCode,200);
  role='owner';
  const saved=await probe(cookie,'roster');
  assert.equal(saved.payload.members[0].staffNote,note);
  assert.equal((await probe('','roster')).statusCode,401);
  for(const reportRole of ['accountant','partner']){
    role=reportRole;
    assert.equal((await probe(cookie,'roster')).statusCode,403);
    assert.equal((await save('overwrite')).statusCode,403);
    const workspace=await probe(cookie,'workspace');
    assert.equal(workspace.statusCode,200);
    assert.equal(workspace.payload.members,undefined);
    const report=bookingAccessReport({},role,'2026-12-01','2026-12-31',roster.members);
    assert.match(JSON.stringify(report),/300/);
    assert.doesNotMatch(JSON.stringify(report),/Private staff note/);
  }
  role='owner';
  assert.equal((await save('')).statusCode,200);
  assert.equal(roster.members[0].staffNote,'');
  assert.equal((await save(undefined)).statusCode,200);
  assert.equal(Object.hasOwn(roster.members[0],'staffNote'),false);
});
