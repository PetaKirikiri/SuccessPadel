import {after, beforeEach, test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, createHmac} from 'node:crypto';
import checkout from '../api/booking-checkout.mjs';
import chillpay from '../api/booking-chillpay.mjs';
import legacy from '../api/booking-guest.mjs';

const originalFetch = globalThis.fetch;
const originalEnv = {...process.env};
const id = '590a3a6f-a95f-4e88-9ddb-aa54a8f082e1';
const orderId = 'SPff00001';
const base = {date:'2027-01-02',resource:3,minute:840,kind:'play',coach:null,duration:90,
  rentals:{rackets:1,balls:0},name:'Guest',players:['Friend'],split:true};
const fields = ['TransactionId','Amount','OrderNo','CustomerId','BankCode','PaymentDate','PaymentStatus','BankRefCode',
  'CurrentDate','CurrentTime','PaymentDescription','CreditCardToken','Currency','CustomerName','MerchantCode','RouteNo'];
const digest = value => createHash('md5').update(value).digest('hex');
const signed = data => ({...data,CheckSum:digest(fields.map(k => data[k] ?? '').join('')+'merchantSecret')});
const success = () => signed({TransactionId:'20451',Amount:'50500',OrderNo:orderId,CustomerId:orderId,BankCode:'bank_qrcode',
  PaymentDate:'20270102140100',PaymentStatus:'0',BankRefCode:'BANK1234',Currency:'764',MerchantCode:'MERCHANT',
  RouteNo:'1',CurrentDate:'20270102',CurrentTime:'140100'});
const request = (body, query = {}) => ({method:'POST',query,body,headers:{host:'successpadel.app',origin:'https://successpadel.app',
  'content-type':'application/json','x-vercel-forwarded-for':'192.0.2.1'}});
function response() {
  return {headers:{},statusCode:200,setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},
    json(p){this.body=p;return this;},end(){return this;},send(p){this.body=p;return this;}};
}
async function run(handler, req) {
  const res=response();
  await handler(req,res);
  return res;
}
let hold, log, options, claimCount, probeCount, paymentCount;
beforeEach(() => {
  Object.assign(process.env,{BOOKING_GOOGLE_SESSION_KEY:'testSignature',BOOKING_SUPABASE_URL:'https://test.supabase.co',
    BOOKING_SUPABASE_PUBLISHABLE_KEY:'testPublishable',CHILLPAY_MODE:'sandbox',CHILLPAY_MERCHANT_CODE:'MERCHANT',
    CHILLPAY_API_KEY:'testApi',CHILLPAY_MD5_SECRET:'merchantSecret',CHILLPAY_ROUTE_NO:'1',CHILLPAY_CHANNELS:'bank_qrcode,creditcard'});
  delete process.env.VERCEL_ENV;
  log=[]; options={}; claimCount=0; probeCount=0; paymentCount=0;
  hold={reference:id,totalMinor:101000,status:'pending',expiresAt:new Date(Date.now()+600000).toISOString(),channel:'bank_qrcode',
    shares:[{index:0,name:'Guest',orderId,amountMinor:50500,paid:false},{index:1,name:'Friend',orderId:'SPff00002',amountMinor:50500,paid:false}]};
  globalThis.fetch=async (url,init) => {
    const pathname = new URL(url).pathname;
    if (pathname.endsWith('/booking_checkout_policy')) {
      if (options.policyError) return Response.json({}, {status:403});
      if (options.unpublished) return Response.json([]);
      return Response.json([{revision:2,notice_hours:12,early_outcome:'refund',late_outcome:'credit'}]);
    }
    if (pathname.endsWith('/booking_guest_checkout')) {
      const {payload,signature}=JSON.parse(init.body);
      assert.equal(signature,createHmac('sha256','testSignature').update('booking-checkout-v1:'+payload).digest('hex'));
      const data=JSON.parse(payload); log.push(data);
      const share=hold.shares[0];
      switch(data.action) {
        case 'quote':return Response.json({courtMinor:100000,racketUnitMinor:1000,ballUnitMinor:3000,totalMinor:101000});
        case 'hold':
          if (data.replayOnly && !options.held) return Response.json({}, {status:412});
          options.held=true;hold.canDeferIfUnavailable=true;return Response.json(hold);
        case 'status':return Response.json(hold);
        case 'defer':
          if (data.replayOnly && hold.channel!=='later') return Response.json({}, {status:412});
          Object.assign(hold,{channel:'later',status:'confirmed',shares:[]});return Response.json(hold);
        case 'deferHeld':
          if (!(hold.canDefer || (data.providerUnavailable && hold.canDeferIfUnavailable))) return Response.json({}, {status:409});
          Object.assign(hold,{channel:'later',status:'confirmed',shares:[]});return Response.json(hold);
        case 'startShare':
          hold.canDefer=false;hold.canDeferIfUnavailable=false;
          return Response.json({...share,claimed:claimCount++ === 0});
        case 'resetShare':claimCount=0;hold.canDefer=true;hold.canDeferIfUnavailable=true;return Response.json(hold);
        case 'bindShare':Object.assign(share,{paymentUrl:data.paymentUrl,transactionId:data.transactionId});return Response.json(hold);
        case 'settle':
          if (data.amountMinor!==share.amountMinor) return Response.json({}, {status:409});
          share.paid=true;return Response.json(hold);
        default:throw Error('Unexpected RPC action');
      }
    }
    if (pathname.endsWith('/Payment/')) {
      if (init.method==='HEAD') {
        probeCount++;assert.equal(init.body,undefined);
        return new Response(null,{status:options.unreachable ? 503 : 200});
      }
      paymentCount++;
      const p=Object.fromEntries(init.body);
      const order=['MerchantCode','OrderNo','CustomerId','Amount','PhoneNumber','Description','ChannelCode','Currency','LangCode','RouteNo',
        'IPAddress','ApiKey','TokenFlag','CreditToken','CreditMonth','ShopID','ProductImageUrl','CustEmail','CardType','CustName'];
      assert.equal(p.CheckSum,digest(order.map(k=>p[k]).join('')+'merchantSecret'));
      assert.equal(p.Amount,'50500');
      if (options.reject) return Response.json({Status:1,Code:2004});
      if (options.lost) throw new TypeError('Connection lost');
      return Response.json({Status:0,Code:200,OrderNo:orderId,TransactionId:20451,Amount:50500,CustomerId:orderId,ChannelCode:'bank_qrcode',
        PaymentUrl:options.providerUrl || 'https://sandbox-cdnv3.chillpay.co/payment/mock'});
    }
    if (pathname.endsWith('/PaymentStatus/')) return Response.json(options.providerStatus || success());
    throw Error('Unexpected network call to '+pathname);
  };
});
after(() => {
  globalThis.fetch=originalFetch;
  for (const key of Object.keys(process.env)) if (!(key in originalEnv)) delete process.env[key];
  Object.assign(process.env,originalEnv);
});

const holdRequest=()=>request({...base,id,action:'hold',expectedPrice:1010,channel:'bank_qrcode',termsVersion:'2',termsAccepted:true});
const payerRequest=url=>{
  const req=request(null,Object.fromEntries(new URL(url).searchParams));
  req.method='GET';return req;
};

test('quote, split hold, hosted payment, verified callback and scoped receipt', async () => {
  const quote=await run(checkout,request({...base,action:'quote'}));
  assert.equal(quote.statusCode,200);
  assert.equal(quote.body.checkoutMode,'online');
  assert.equal(paymentCount,0);
  assert.equal(quote.body.termsVersion,'2');
  assert.equal(quote.body.totalMinor,101000);
  assert.deepEqual(quote.body.channels.map(c=>c.value),['bank_qrcode','creditcard']);
  const created=await run(checkout,holdRequest());
  assert.equal(created.statusCode,200);
  const [first,second]=created.body.shares;
  assert.notEqual(first.paymentUrl,second.paymentUrl);
  assert.doesNotMatch(first.paymentUrl,new RegExp(created.body.token));
  assert.equal(log.find(x=>x.action==='hold').terms,quote.body.terms);
  assert.equal(log.find(x=>x.action==='hold').split,true);
  const opened=await run(checkout,payerRequest(first.paymentUrl));
  assert.equal(opened.statusCode,303);
  assert.equal(opened.headers.Location,'https://sandbox-cdnv3.chillpay.co/payment/mock');
  const retried=await run(checkout,payerRequest(first.paymentUrl));
  assert.equal(retried.headers.Location,opened.headers.Location);
  assert.equal(log.filter(x=>x.action==='bindShare').length,1);
  const forged={...success(),Amount:'10000'};
  assert.equal((await run(chillpay,request(forged))).statusCode,403);
  assert.equal(log.filter(x=>x.action==='settle').length,0);
  const redirect = await run(chillpay,request({status:'Success'},{return:'1'}));
  assert.equal(redirect.statusCode,303);
  assert.equal(redirect.headers.Location,'/booking/?payment=returned');
  assert.equal(log.filter(x=>x.action==='settle').length,0);
  assert.equal((await run(chillpay,request(success()))).statusCode,200);
  assert.equal(log.find(x=>x.action==='settle').transactionId,'20451');
  const receipt=request({action:'receipt'});receipt.headers.cookie=opened.headers['Set-Cookie'].split(';')[0];
  assert.deepEqual((await run(checkout,receipt)).body,{status:'pending',paid:true,amountMinor:50500});
  const confirmed=await run(checkout,request({action:'status',id,token:created.body.token}));
  assert.equal(confirmed.body.shares[0].paid,true);
  assert.equal(confirmed.body.shares[0].paymentUrl,undefined);
});

test('unconfigured merchant, stale terms and invalid attendees do not reserve a slot',async()=>{
  const stale=holdRequest();stale.body.termsVersion='1';
  assert.equal((await run(checkout,stale)).statusCode,412);
  const missing=holdRequest();missing.body.termsAccepted=false;
  assert.equal((await run(checkout,missing)).statusCode,400);
  const invalid=holdRequest();invalid.body.players=['guest'];
  assert.equal((await run(checkout,invalid)).statusCode,400);
  delete process.env.CHILLPAY_MD5_SECRET;
  assert.equal((await run(checkout,holdRequest())).statusCode,412);
  assert.equal(log.some(x=>x.action==='hold' && !x.replayOnly),false);
  assert.deepEqual((await run(checkout,request({...base,action:'quote'}))).body.channels,[]);
});

test('status and share links require their respective ticket; expired link never creates a charge',async()=>{
  const created=await run(checkout,holdRequest());
  const url=created.body.shares[0].paymentUrl;
  assert.equal((await run(checkout,request({action:'status',id,token:new URL(url).searchParams.get('pay').split('.')[2]}))).statusCode,404);
  assert.equal((await run(checkout,payerRequest(url.replace('.0.','.1.')))).statusCode,404);
  hold.status='expired';
  assert.equal((await run(checkout,payerRequest(url))).statusCode,410);
  assert.equal(log.some(x=>x.action==='startShare'),false);
});

test('invalid provider destination and mismatched status cannot receive money as a booking',async()=>{
  const created=await run(checkout,holdRequest());
  options.providerUrl='https://example.org/checkout';
  assert.equal((await run(checkout,payerRequest(created.body.shares[0].paymentUrl))).statusCode,503);
  assert.equal(log.some(x=>x.action==='bindShare'),false);
  const badStatus=signed({...success(),CustomerId:'another'});
  options.providerStatus=badStatus;
  assert.equal((await run(chillpay,request(success()))).statusCode,503);
  assert.equal(log.some(x=>x.action==='settle'),false);
});

test('legacy public endpoint cannot create an unpaid padel booking', async()=>{
  const res=await run(legacy,request({...base,activity:'padel',method:'later'}));
  assert.equal(res.statusCode,409);
  assert.equal(log.length,0);
});

test('only definite pre-issuance failure releases a share for another payment attempt',async()=>{
  const created=await run(checkout,holdRequest());
  const link=created.body.shares[0].paymentUrl;
  options.reject=true;
  const rejected=await run(checkout,payerRequest(link));
  assert.equal(rejected.statusCode,503);
  assert.equal(log.filter(x=>x.action==='resetShare').length,1);
  const status=await run(checkout,request({action:'status',id,token:created.body.token}));
  assert.equal(status.body.canDefer,true);
  assert.equal((await run(checkout,request({action:'deferHeld',id,token:'wrong'}))).statusCode,404);
  const confirmed=await run(checkout,request({action:'deferHeld',id,token:created.body.token}));
  assert.equal(confirmed.body.paymentMode,'club');
  assert.equal(confirmed.body.status,'confirmed');
});

test('an uncertain creation cannot defer, reset, or start a second charge',async()=>{
  const created=await run(checkout,holdRequest());
  const link=created.body.shares[0].paymentUrl;
  options.lost=true;
  assert.equal((await run(checkout,payerRequest(link))).statusCode,503);
  assert.equal((await run(checkout,payerRequest(link))).statusCode,409);
  delete process.env.CHILLPAY_MD5_SECRET;
  const forged=request({action:'deferHeld',id,token:created.body.token,providerUnavailable:true});
  assert.equal((await run(checkout,forged)).statusCode,409);
  assert.equal(log.some(x=>['deferHeld','resetShare'].includes(x.action)),false);
  assert.equal(paymentCount,1);
});

const deferRequest=(version='2')=>request({...base,id,action:'defer',termsAccepted:true,termsVersion:version,expectedPrice:1010});

test('unpublished policy allows booking with court rules; a failed policy read blocks checkout',async()=>{
  options.unpublished=true;
  const quote=await run(checkout,request({...base,action:'quote'}));
  assert.equal(quote.body.checkoutMode,'club');
  assert.equal(quote.body.termsVersion,'0');
  assert.deepEqual(quote.body.channels,[]);
  assert.equal((await run(checkout,deferRequest('0'))).body.paymentMode,'club');
  assert.equal(log.at(-1).terms,'Court rules');
  assert.equal(log.at(-1).termsVersion,'0');
  assert.equal(probeCount,0);assert.equal(paymentCount,0);
  options.policyError=true;
  assert.equal((await run(checkout,request({...base,action:'quote'}))).statusCode,503);
  assert.equal((await run(checkout,deferRequest('0'))).statusCode,503);
});

test('new bookings switch to club during a gateway outage; an online merchant rejects a forged defer',async()=>{
  const forged=deferRequest();Object.assign(forged.body,{checkoutMode:'club',providerUnavailable:true});
  assert.equal((await run(checkout,forged)).statusCode,412);
  assert.equal(log.at(-1).replayOnly,true);
  // Use a fresh transport (as in a cold instance) to check the updated service health.
  const transport=globalThis.fetch;
  globalThis.fetch=(...args)=>transport(...args);
  options.unreachable=true;
  const quote=await run(checkout,request({...base,action:'quote'}));
  assert.equal(quote.body.checkoutMode,'club');
  assert.equal(quote.body.termsVersion,'2');
  assert.equal(quote.body.totalMinor,101000);
  const deferred=await run(checkout,deferRequest());
  assert.equal(deferred.body.status,'confirmed');
  assert.equal(deferred.body.paymentMode,'club');
  assert.deepEqual(deferred.body.shares,[]);
  const rpc=log.at(-1);
  assert.equal(rpc.channel,'later');assert.equal(rpc.split,true);
  assert.deepEqual(rpc.rentals,base.rentals);
  assert.equal(rpc.requester,createHmac('sha256','testSignature').update('guest-address:192.0.2.1').digest('hex'));
  globalThis.fetch=transport;options.unreachable=false;
  assert.equal((await run(checkout,deferRequest())).body.paymentMode,'club');
  assert.equal(log.at(-1).replayOnly,true);
  assert.equal(paymentCount,0);
});

test('owner may change a clean hold after the merchant goes offline; caller cannot override readiness',async()=>{
  const created=await run(checkout,holdRequest());
  const body={action:'deferHeld',id,token:created.body.token,providerUnavailable:true};
  assert.equal((await run(checkout,request(body))).statusCode,409);
  delete process.env.CHILLPAY_API_KEY;
  assert.equal((await run(checkout,request({...body,action:'status'}))).body.canDefer,true);
  assert.equal((await run(checkout,request(body))).body.paymentMode,'club');
  assert.equal((await run(checkout,request(body))).body.paymentMode,'club');
});

test('addresses that exceed the provider IP limit can book at the club',async()=>{
  const visit = req => {
    req.headers['x-vercel-forwarded-for']='2001:db8:1234:5678:90ab:cdef:1234:5678';
    return req;
  };
  assert.equal((await run(checkout,visit(request({...base,action:'quote'})))).body.checkoutMode,'club');
  assert.equal((await run(checkout,visit(deferRequest()))).body.paymentMode,'club');
  assert.equal(paymentCount,0);
});

test('a verified status lookup reconciles a missed background callback',async()=>{
  const created=await run(checkout,holdRequest());
  await run(checkout,payerRequest(created.body.shares[0].paymentUrl));
  const recovered=await run(checkout,request({action:'status',id,token:created.body.token}));
  assert.equal(recovered.body.shares[0].paid,true);
  assert.equal(log.filter(x=>x.action==='settle').length,1);
});
