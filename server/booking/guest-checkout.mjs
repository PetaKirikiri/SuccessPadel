import {createHmac, timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export const validId = id => typeof id === 'string' && uuid.test(id);
export const issue = (status, message) => Object.assign(Error(message), {httpStatus:status});
const sign = (key, value) => createHmac('sha256', key).update(value).digest('hex');

function key() {
  if (!process.env.BOOKING_GOOGLE_SESSION_KEY) throw issue(503,'Booking is temporarily unavailable.');
  return process.env.BOOKING_GOOGLE_SESSION_KEY;
}

export function ticket(purpose, value) {
  return sign(key(), 'booking-checkout-ticket:' + purpose + ':' + value);
}

export function guestRequester(ip) {
  return sign(key(), 'guest-address:' + ip);
}

export function hasTicket(purpose, value, token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return false;
  return timingSafeEqual(Buffer.from(ticket(purpose,value),'hex'),Buffer.from(token,'hex'));
}

export function address(req) {
  const raw = String(req.headers['x-vercel-forwarded-for'] || req.headers['x-real-ip'] ||
    req.socket?.remoteAddress || '').split(',')[0].trim();
  const ip = raw.replace(/^::ffff:(?=\d+\.)/i,'');
  return isIP(ip) ? ip : '';
}

const messages = {
  400:'Check the booking details and try again.',
  404:'This payment link is unavailable.',
  409:'This time is no longer available. Choose another slot.',
  410:'This payment link has expired.',
  412:'The price or terms changed. Review the booking again.',
  422:'Check the booking details and try again.',
  429:'Too many booking attempts. Try again later.',
};
export async function checkoutRpc(action, fields, fetcher = fetch) {
  const payload = JSON.stringify({...fields, action, issued:Math.floor(Date.now()/1000)});
  const signature = sign(key(), 'booking-checkout-v1:' + payload);
  const url = process.env.BOOKING_SUPABASE_URL;
  const publishable = process.env.BOOKING_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !publishable) throw issue(503,'Booking is temporarily unavailable.');
  const result = await fetcher(new URL('/rest/v1/rpc/booking_guest_checkout',url), {
    method:'POST', redirect:'error', headers:{'Content-Type':'application/json',apikey:publishable},
    body:JSON.stringify({payload,signature}), signal:AbortSignal.timeout(10000),
  });
  if (!result.ok) throw issue(messages[result.status] ? result.status : 503,
    messages[result.status] || 'Booking is temporarily unavailable.');
  return result.json();
}

export function selection(body) {
  const {date,resource,minute,kind,coach,duration} = body;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date ||
      !Number.isInteger(resource) || resource < 1 || resource > 4 ||
      !Number.isInteger(minute) || minute < 420 || minute + duration > 1320 ||
      !Number.isInteger(duration) || !['play','coaching'].includes(kind)) {
    throw issue(400,'Choose an available court and time.');
  }
  if (kind === 'play' && (minute % 60 || ![60,90,120].includes(duration))) {
    throw issue(400,'Choose an available duration.');
  }
  if (kind === 'coaching' && (resource < 3 || minute % 30 ||
      ![60,90].includes(duration) || typeof coach !== 'string' || !coach.trim() || coach.length > 60)) {
    throw issue(400,'Choose an available coaching session.');
  }
  const rackets = body.rentals?.rackets ?? 0;
  const balls = body.rentals?.balls ?? 0;
  if (![rackets,balls].every(n => Number.isInteger(n) && n >= 0 && n <= 4)) {
    throw issue(400,'Choose a valid rental quantity.');
  }
  return {date,resource,minute,kind,coach:kind === 'coaching' ? coach.trim() : null,duration,rentals:{rackets,balls}};
}

export function attendees(body) {
  const players = body.players ?? [];
  const validName = n => typeof n === 'string' && n.trim() && n.trim().length <= 80 && !/[<>&"\u0000-\u001f\u007f]/u.test(n);
  if (!validName(body.name) || !Array.isArray(players) || players.length > 3 || !players.every(validName)) {
    throw issue(400,'Enter a valid booking name and player names.');
  }
  const names = [body.name,...players].map(n => n.trim());
  if (new Set(names.map(n => n.toLowerCase())).size !== names.length) throw issue(400,'Each player needs a different name.');
  const split = body.split === true;
  if (split && !players.length) throw issue(400,'Add the other payer’s name.');
  return {name:names[0],players:names.slice(1),split};
}

export function checkoutView(hold, origin, providerUnavailable = false) {
  const {reference,status,totalMinor,expiresAt} = hold;
  const paymentMode = hold.channel === 'later' || hold.paymentMode === 'club' ? 'club' : 'online';
  const canDefer = status === 'pending' && (hold.canDefer === true ||
    (providerUnavailable && hold.canDeferIfUnavailable === true));
  const shares = hold.shares.map(({index,amountMinor,paid,name}) => {
    const result = {index,amountMinor,paid,name};
    if (!paid && !providerUnavailable && status === 'pending' && Date.parse(expiresAt) > Date.now()) {
      const subject = reference + '.' + index;
      const url = new URL('/api/booking-checkout',origin);
      url.searchParams.set('pay',subject + '.' + ticket('share', subject));
      result.paymentUrl = url.href;
    }
    return result;
  });
  return {reference,status,totalMinor,expiresAt,paymentMode,canDefer,shares,token:ticket('owner',reference)};
}
