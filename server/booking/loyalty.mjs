import {phoneKey,phoneMatches} from '../../public/booking/customer-phone.js';
import {createHmac} from 'node:crypto';
import QRCode from 'qrcode';

export async function bookingLoyalty(db, actor, body, send) {
  const create = body.action === 'loyalty-create';
  const details = create
    ? {court:body.court, hours:body.hours, customerId:body.customerId}
    : {code:body.code || null};
  if (create && (![1,2,3,4].includes(details.court) || !Number.isInteger(details.hours)
    || details.hours < 1 || details.hours > 24)) return send(400,{error:'Check court and hours.'});
  if (create) {
    if (typeof details.customerId !== 'string' || !details.customerId.trim()) return send(400,{error:'Select a customer.'});
    const {data:roster,error:readError}=await db.from('booking_member_roster').select('members').eq('id',1).single();
    if (readError || !roster) return send(503,{error:'Unable to check customer.'});
    const matches=roster.members.filter(m=>!m.deleted && m.id===details.customerId);
    if (matches.length!==1) return send(400,{error:'Select a current customer.'});
    const customer=matches[0];
    if (!customer.name?.trim() || !phoneKey(customer.phone)) {
      return send(400,{error:'Add a name and phone number to the customer record.'});
    }
    if(phoneMatches(roster.members,customer.phone).length!==1)
      return send(409,{error:'Multiple customers share this phone. Check Customers.'});
    if(body.phone && phoneKey(body.phone)!==phoneKey(customer.phone))
      return send(409,{error:'Customer phone changed. Reload and try again.'});
    details.name=customer.name.trim();
  }
  if (!create && details.code && !/^[a-f0-9-]{36}$/.test(details.code)) return send(400,{error:'Invalid code.'});
  const request = JSON.stringify({actor, issued:Math.floor(Date.now()/1000),action:body.action,...details});
  const signature = createHmac('sha256',process.env.BOOKING_GOOGLE_SESSION_KEY)
    .update('booking-loyalty-v1:'+request).digest('hex');
  const {data,error} = await db.rpc('booking_loyalty',{request,signature});
  if (error) return send(error.code==='42501'?403:503,{error:'Loyalty card unavailable. Try again.'});
  if (create) data.image = await QRCode.toDataURL('https://successpadel.app/loyalty-card/my-card#'+data.code,{width:640,margin:4});
  return send(200,data);
}
