import {chillPayAvailable, chillPayConfiguration, createCharge, checkCharge, validCheckoutUrl} from '../server/booking/chillpay.mjs';
import {address, attendees, checkoutRpc, checkoutView, guestRequester, hasTicket, issue, selection, ticket, validId} from '../server/booking/guest-checkout.mjs';
import {readCheckoutPolicy} from '../server/booking/checkout-policy.mjs';

function publicOrigin(req) {
  const host = req.headers.host;
  if (!process.env.VERCEL && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return 'http://' + host;
  if (process.env.VERCEL_ENV === 'preview' && host && [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL].includes(host)) {
    return 'https://' + host;
  }
  return 'https://successpadel.app';
}

async function reconcile(hold, config) {
  if (!config || hold.status === 'confirmed') return hold;
  let settled = false;
  await Promise.all(hold.shares.filter(s => !s.paid && s.transactionId).map(async share => {
    try {
      const charge = await checkCharge(config, share);
      if (charge.paid && charge.channel === hold.channel) {
        await checkoutRpc('settle',charge);
        settled = true;
      }
    } catch {
      // A status lookup is advisory. The signed background callback also settles the share.
    }
  }));
  return settled ? checkoutRpc('status',{id:hold.reference}) : hold;
}

async function heldProviderUnavailable(hold, config, ip) {
  if (hold.status !== 'pending') return false;
  return ip.length > 20 || !config?.channels.some(c => c.value === hold.channel) || !await chillPayAvailable(config);
}

async function openPayment(req,res,config) {
  const input = req.query?.pay;
  const parts = typeof input === 'string' ? input.split('.') : [];
  const [id,index,token] = parts;
  if (parts.length !== 3 || !validId(id) || !/^[0-3]$/.test(index) || !hasTicket('share',id+'.'+index,token)) {
    throw issue(404,'This payment link is unavailable.');
  }
  const hold = await checkoutRpc('status',{id});
  const share = hold.shares.find(s => s.index === Number(index));
  if (!share) throw issue(404,'This payment link is unavailable.');
  if (share.paid) throw issue(409,'This share has already been paid.');
  if (hold.status !== 'pending' || Date.parse(hold.expiresAt) <= Date.now()) throw issue(410,'This payment link has expired.');
  const ip = address(req);
  if (!ip) throw issue(422,'This payment service cannot use your network address. Try another connection.');
  if (await heldProviderUnavailable(hold,config,ip)) throw issue(503,'Online payment is unavailable. Return to the booking for payment options.');
  const claim = await checkoutRpc('startShare',{id,index:Number(index)});
  let target = claim.paymentUrl;
  if (!target) {
    if (!claim.claimed) throw issue(409,'Your payment link is being prepared. Try again shortly.');
    let charge;
    try {
      charge = await createCharge(config,claim,hold.channel,ip);
    } catch (error) {
      if (error.creationRejected) {
        await checkoutRpc('resetShare',{id,index:Number(index),orderId:claim.orderId});
        throw issue(503,'This payment could not be started. Return to the booking for payment options.');
      }
      throw issue(503,'The payment status is uncertain. Return to the booking to check it before paying again.');
    }
    const bound = await checkoutRpc('bindShare',{id,index:Number(index),orderId:claim.orderId,...charge});
    if (bound.status !== 'pending' || Date.parse(bound.expiresAt) <= Date.now()) throw issue(410,'This payment link has expired.');
    target = charge.paymentUrl;
  }
  const subject = id+'.'+index;
  const secure = publicOrigin(req).startsWith('https:') ? '; Secure' : '';
  res.setHeader('Set-Cookie','sp_payment_receipt='+subject+'.'+ticket('receipt',subject)+'; Path=/api/booking-checkout; Max-Age=172800; HttpOnly; SameSite=Lax'+secure);
  res.setHeader('Location',validCheckoutUrl(target,config));
  return res.status(303).end();
}

export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Robots-Tag','noindex, nofollow');
  const config = chillPayConfiguration();
  try {
    if (req.method === 'GET') return await openPayment(req,res,config);
    if (req.method !== 'POST') return res.status(405).end();
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '') ||
        !req.headers.host || ![publicOrigin(req),'https://'+req.headers.host].includes(req.headers.origin)) return res.status(403).end();
    const body = req.body ?? {};
    const {action,id} = body;
    if (action === 'receipt') {
      const cookie = /(?:^|;\s*)sp_payment_receipt=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
      const [reference,index,token] = cookie.split('.');
      if (!validId(reference) || !/^[0-3]$/.test(index) || !hasTicket('receipt', reference+'.'+index,token)) return res.status(404).end();
      const hold = await reconcile(await checkoutRpc('status',{id:reference}),config);
      const share = hold.shares.find(s => s.index === Number(index));
      if (!share) return res.status(404).end();
      return res.status(200).json({paid:share.paid,amountMinor:share.amountMinor,status:hold.status});
    }
    if (action === 'status' || action === 'deferHeld') {
      if (!validId(id) || !hasTicket('owner',id,body.token)) return res.status(404).end();
      const hold = await reconcile(await checkoutRpc('status',{id}),config);
      const unavailable = await heldProviderUnavailable(hold,config,address(req));
      if (action === 'deferHeld') {
        if (hold.status === 'confirmed' && hold.channel === 'later') return res.status(200).json(checkoutView(hold,publicOrigin(req)));
        if (!(hold.canDefer || (unavailable && hold.canDeferIfUnavailable))) {
          throw issue(409,'Check the payment status before changing how you pay.');
        }
        const confirmed = await checkoutRpc('deferHeld',{id,providerUnavailable:unavailable});
        return res.status(200).json(checkoutView(confirmed,publicOrigin(req)));
      }
      return res.status(200).json(checkoutView(hold,publicOrigin(req),unavailable));
    }
    if (!['quote','hold','defer'].includes(action)) return res.status(400).end();
    const data = selection(body);
    const policy = await readCheckoutPolicy().catch(() => { throw issue(503,'Could not load the booking terms. Try again.'); });
    const ip = address(req);
    const online = Boolean(policy.summary) && ip.length <= 20 && await chillPayAvailable(config);
    if (action === 'quote') {
      const quote = await checkoutRpc('quote',data);
      return res.status(200).json({...quote,terms:policy.summary,termsVersion:policy.version,
        checkoutMode:online?'online':'club',channels:online ? config.channels : []});
    }
    if (!validId(id)) throw issue(400,'Reopen the booking and try again.');
    const paymentRequested = action === 'hold';
    const replayOnly = paymentRequested !== online;
    if (paymentRequested && online && !config.channels.some(c => c.value === body.channel)) throw issue(400,'Choose an available payment method.');
    if (body.termsAccepted !== true) throw issue(400,'Accept the booking terms to continue.');
    if (body.termsVersion !== policy.version) throw issue(412,'The cancellation terms changed. Review them again.');
    if (!Number.isFinite(body.expectedPrice) || body.expectedPrice <= 0) throw issue(400,'Review the booking total.');
    if (!ip) throw issue(503,'We could not start checkout. Please try again.');
    let hold;
    try {
      hold = await checkoutRpc(action,{...data,...attendees(body),id,termsAccepted:true,terms:policy.summary || 'Court rules',
        termsVersion:policy.version,channel:paymentRequested ? body.channel : 'later',expectedPrice:body.expectedPrice,
        requester:guestRequester(ip),replayOnly});
    } catch (error) {
      if (replayOnly && error.httpStatus === 412) throw issue(412,'Payment options changed. Review your booking again.');
      throw error;
    }
    return res.status(200).json(checkoutView(hold,publicOrigin(req),paymentRequested && !online));
  } catch (err) {
    const status = err.httpStatus || 503;
    const message = err.httpStatus ? err.message : 'Payment is temporarily unavailable. Try again shortly.';
    if (req.method === 'GET') {
      res.setHeader('Content-Type','text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'");
      const safeMessage = message.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
      return res.status(status).send(`<!doctype html><html lang="en"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1"><title>Payment · Success Padel</title>
        <link rel="stylesheet" href="/booking/dialogs.css"><body><main><dialog id="editor" open aria-labelledby="payment-title">
        <h2 id="payment-title">Payment</h2><p>${safeMessage}</p><a href="/booking/">Back to booking</a></dialog></main></body></html>`);
    }
    return res.status(status).json({error:message});
  }
}
