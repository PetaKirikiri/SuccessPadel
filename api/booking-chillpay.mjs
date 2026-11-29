import {chillPayConfiguration, checkCharge, verifiedResult} from '../server/booking/chillpay.mjs';
import {checkoutRpc} from '../server/booking/guest-checkout.mjs';

export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).end();
  if (req.query?.return === '1') {
    // A browser return is navigation only. Its payload is never proof of payment.
    res.setHeader('Location','/booking/?payment=returned');
    return res.status(303).end();
  }
  if (req.method !== 'POST') return res.status(405).end();
  const config = chillPayConfiguration();
  if (!config) return res.status(503).end();
  const type = req.headers['content-type'] || '';
  if (!/^application\/(?:x-www-form-urlencoded|json)(?:;|$)/i.test(type)) return res.status(415).end();
  const input = typeof req.body === 'string' && type.startsWith('application/x-www-form-urlencoded')
    ? Object.fromEntries(new URLSearchParams(req.body)) : req.body;
  const callback = verifiedResult(input,config);
  if (!callback) return res.status(403).end();
  if (!callback.paid) return res.status(200).end();
  try {
    const result = await checkCharge(config,callback);
    if (!result.paid || result.channel !== callback.channel) return res.status(409).end();
    await checkoutRpc('settle',result);
    return res.status(200).end();
  } catch {
    // Retryable response. The payment is also reconciled on the next owner status check.
    return res.status(503).end();
  }
}
