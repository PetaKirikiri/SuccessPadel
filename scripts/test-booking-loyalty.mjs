import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {bookingLoyalty} from '../server/booking/loyalty.mjs';

test('booking loyalty signs only allowed fields and renders the issued QR',async()=>{
  process.env.BOOKING_GOOGLE_SESSION_KEY='test-only';
  const db={rpc:async(name,{request,signature})=>{
    assert.equal(name,'booking_loyalty');
    const args=JSON.parse(request);
    assert.equal(args.actor,'staff-id');
    assert.equal(args.name,'Sam');
    assert.equal(args.hours,2);
    assert.equal(args.court,3);
    assert.equal(signature,createHmac('sha256','test-only').update('booking-loyalty-v1:'+request).digest('hex'));
    return {data:{code:'10000000-0000-4000-8000-000000000001'}};
  }};
  const result=await bookingLoyalty(db,'staff-id',{action:'loyalty-create',actor:'fake',name:' Sam ',hours:2,court:3},
    (status,data)=>({status,data}));
  assert.equal(result.status,200);
  assert.match(result.data.image,/^data:image\/png;base64,/);
});

test('invalid hours and court numbers never issue a QR',async()=>{
  for(const [court,hours] of [[0,1],[5,2],[2,0],[2,1.5],[1,25]]){
    assert.equal(await bookingLoyalty(null,'staff',{action:'loyalty-create',court,hours},status=>status),400);
  }
});
