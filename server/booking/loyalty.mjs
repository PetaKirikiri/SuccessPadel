import {phoneKey,phoneMatches} from '../../public/booking/customer-phone.js';
import {createHmac} from 'node:crypto';
import QRCode from 'qrcode';

export async function bookingLoyalty(db, actor, body, send) {
  const {action,customerId}=body;
  const details={};
  if(action==='loyalty-log'){
    if(body.code && !/^[a-f0-9-]{36}$/.test(body.code))return send(400,{error:'Invalid code.'});
    details.code=body.code || null;
  }else{
    if(action==='loyalty-create'){
      if(![1,2,3,4].includes(body.court) || !Number.isInteger(body.hours)
        || body.hours<1 || body.hours>24)return send(400,{error:'Check court and hours.'});
      details.court=body.court;
      details.hours=body.hours;
    }else if(action==='loyalty-adjust'){
      const {stamps,freePlays,expectedVersion}=body;
      if(!Number.isInteger(stamps) || stamps<0 || stamps>9 || !Number.isSafeInteger(freePlays)
        || freePlays<0 || freePlays>999 || !Number.isSafeInteger(expectedVersion)
        || expectedVersion<0)return send(400,{error:'Check stamps and free plays.'});
      details.balance=freePlays*10+stamps;
      details.expectedVersion=expectedVersion;
    }else if(action!=='loyalty-customer')return send(400,{error:'Action unavailable.'});

    if(typeof customerId!=='string' || !customerId.trim())return send(400,{error:'Select a customer.'});
    const {data:roster,error:readError}=await db.from('booking_member_roster').select('members,revision').eq('id',1).single();
    if(readError || !roster)return send(503,{error:'Unable to check customer.'});
    const matches=roster.members.filter(m=>!m.deleted && m.id===customerId);
    if(matches.length!==1)return send(400,{error:'Select a current customer.'});
    const customer=matches[0];
    if(!customer.name?.trim() || !phoneKey(customer.phone)){
      return send(400,{error:'Add a name and phone number to the customer record.'});
    }
    if(phoneMatches(roster.members,customer.phone).length!==1)
      return send(409,{error:'Multiple customers share this phone. Check Customers.'});
    if((action==='loyalty-adjust' || body.phone) && phoneKey(body.phone)!==phoneKey(customer.phone))
      return send(409,{error:'Customer phone changed. Reload and try again.'});
    details.customerId=customerId;
    details.rosterRevision=roster.revision;
    if(action==='loyalty-create')details.name=customer.name.trim();
  }
  const request=JSON.stringify({actor,issued:Math.floor(Date.now()/1000),action,...details});
  const signature=createHmac('sha256',process.env.BOOKING_GOOGLE_SESSION_KEY)
    .update('booking-loyalty-v1:'+request).digest('hex');
  const {data,error}=await db.rpc('booking_loyalty',{request,signature});
  if(error?.code==='PT409')return send(409,{error:'Customer or loyalty balance changed. Reload and try again.'});
  if(error)return send(error.code==='42501'?403:503,{error:'Loyalty card unavailable. Try again.'});
  if(action==='loyalty-create')data.image=await QRCode.toDataURL('https://successpadel.app/loyalty-card/my-card#'+data.code,{width:640,margin:4});
  return send(200,data);
}
