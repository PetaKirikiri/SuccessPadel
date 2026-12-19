import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {bookingLoyalty} from '../server/booking/loyalty.mjs';

function roster(members){
  return {from:()=>({select:()=>({eq:()=>({single:async()=>({data:{members}})})})})};
}
for(const type of ['Regular','Member'])test('booking loyalty accepts '+type+' customers and signs only allowed fields',async()=>{
  process.env.BOOKING_GOOGLE_SESSION_KEY='test-only';
  const db={...roster([{id:'m1',name:'Sam',type,phone:'+66 812 345 678'}]),rpc:async(name,{request,signature})=>{
    assert.equal(name,'booking_loyalty');
    const args=JSON.parse(request);
    assert.equal(args.actor,'staff-id');
    assert.equal(args.name,'Sam');
    assert.equal(args.customerId,'m1');
    assert.equal(args.phone,undefined);
    assert.equal(args.hours,2);
    assert.equal(args.court,3);
    assert.equal(signature,createHmac('sha256','test-only').update('booking-loyalty-v1:'+request).digest('hex'));
    return {data:{code:'10000000-0000-4000-8000-000000000001'}};
  }};
  const result=await bookingLoyalty(db,'staff-id',{action:'loyalty-create',actor:'fake',name:'Untrusted',customerId:'m1',hours:2,court:3},
    (status,data)=>({status,data}));
  assert.equal(result.status,200);
  assert.match(result.data.image,/^data:image\/png;base64,/);
});

test('invalid hours and court numbers never issue a QR',async()=>{
  for(const [court,hours] of [[0,1],[5,2],[2,0],[2,1.5],[1,25]]){
    assert.equal(await bookingLoyalty(null,'staff',{action:'loyalty-create',court,hours},status=>status),400);
  }
});

test('loyalty requires a saved customer with name and phone',async()=>{
  for(const record of [null,{name:'Sam'},{name:'Sam',phone:'...'},{phone:'0812345678'},{name:'Sam',phone:'0812345678',deleted:true}]){
    const db=roster(record?[{id:'m1',type:'Member',...record}]:[]);
    assert.equal(await bookingLoyalty(db,'staff',{action:'loyalty-create',court:1,hours:2,customerId:'m1'},status=>status),400);
  }
  assert.equal(await bookingLoyalty(null,'staff',{action:'loyalty-create',court:1,hours:1,name:'Sam'},status=>status),400);
});

import {phoneKey,phoneMatches,duplicatePhones} from '../public/booking/customer-phone.js';
test('Thai local and international numbers identify one customer regardless of spelling',()=>{
  const sam={id:'1',name:'Sam',phone:'081 234 5678'};
  const typo={id:'2',name:'Samm',phone:'+66 (0)81-234-5678'};
  assert.equal(phoneKey(sam.phone),phoneKey(typo.phone));
  assert.equal(phoneKey('081abc2345678'),'');
  assert.deepEqual(phoneMatches([sam,{...typo,deleted:true}],'+66812345678'),[sam]);
  assert.deepEqual(duplicatePhones([sam,typo]),[['66812345678',['1','2']]]);
  assert.deepEqual(duplicatePhones([sam,{...typo,phone:'0890000000'}]),[]);
});
test('ambiguous and changed phone records cannot issue a QR',async()=>{
  const sam={id:'1',name:'Sam',phone:'0812345678'};
  for(const members of [[sam,{...sam,id:'2',phone:'+66812345678'}],[sam]]){
    const result=await bookingLoyalty(roster(members),'staff',{action:'loyalty-create',customerId:'1',court:1,hours:1,phone:members.length===1?'0890000000':sam.phone},status=>status);
    assert.equal(result,409);
  }
});
