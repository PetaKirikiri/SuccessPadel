import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

const channels = new Map([
  ['bank_qrcode', 'QR code'], ['creditcard', 'Card'],
  ['epayment_linepay', 'LINE Pay'], ['epayment_truemoney', 'TrueMoney'],
]);

function digest(fields, secret) {
  // ChillPay merchant integration v1.2.9 requires MD5 over the ordered fields and secret.
  return createHash('md5').update(fields.join('') + secret, 'utf8').digest('hex');
}

export function chillPayConfiguration(env = process.env) {
  const mode = env.CHILLPAY_MODE;
  const merchantCode = env.CHILLPAY_MERCHANT_CODE;
  const apiKey = env.CHILLPAY_API_KEY;
  const secret = env.CHILLPAY_MD5_SECRET;
  const routeNo = env.CHILLPAY_ROUTE_NO;
  if (!['sandbox', 'production'].includes(mode) || !merchantCode || !apiKey || !secret ||
      !/^[1-9]\d?$/.test(routeNo ?? '') ||
      (env.VERCEL_ENV === 'production' && mode !== 'production')) return null;
  const enabled = new Set((env.CHILLPAY_CHANNELS ?? '').split(',').map(s => s.trim()));
  return {mode, merchantCode, apiKey, secret, routeNo,
    channels: Array.from(channels, ([value, label]) => ({value,label})).filter(c => enabled.has(c.value))};
}

export function validCheckoutUrl(address, config) {
  const origin = config.mode === 'sandbox' ? 'https://sandbox-cdnv3.chillpay.co' : 'https://cdn.chillpay.co';
  const url = new URL(address);
  if (url.origin !== origin || url.username || url.password) throw Error('Unexpected payment address.');
  return url.href;
}

const resultFields = [
  'TransactionId', 'Amount', 'OrderNo', 'CustomerId', 'BankCode', 'PaymentDate',
  'PaymentStatus', 'BankRefCode', 'CurrentDate', 'CurrentTime', 'PaymentDescription',
  'CreditCardToken', 'Currency', 'CustomerName', 'MerchantCode', 'RouteNo',
];

export function verifiedResult(raw, config) {
  if (!raw || typeof raw.CheckSum !== 'string' || !/^[a-f0-9]{32}$/i.test(raw.CheckSum) ||
      resultFields.some(k => raw[k] != null && !['string','number'].includes(typeof raw[k]))) return null;
  const expected = digest(resultFields.map(k => raw[k] ?? ''), config.secret);
  if (!timingSafeEqual(Buffer.from(expected,'hex'), Buffer.from(raw.CheckSum,'hex')) ||
      raw.MerchantCode !== config.merchantCode || String(raw.RouteNo) !== config.routeNo ||
      String(raw.Currency) !== '764' || !/^[a-zA-Z0-9]{1,20}$/.test(raw.OrderNo ?? '') ||
      raw.CustomerId !== raw.OrderNo || !/^[1-9]\d{0,19}$/.test(String(raw.TransactionId)) ||
      (typeof raw.TransactionId === 'number' && !Number.isSafeInteger(raw.TransactionId)) ||
      !/^[1-9]\d{0,11}$/.test(String(raw.Amount)) || !/^\d{1,2}$/.test(String(raw.PaymentStatus))) return null;
  return {orderId:raw.OrderNo, amountMinor:Number(raw.Amount), transactionId:String(raw.TransactionId),
    channel:raw.BankCode, paid:String(raw.PaymentStatus) === '0', bankReference:String(raw.BankRefCode ?? '').slice(0,100)};
}

function endpoint(config, action) {
  const origin = config.mode === 'sandbox' ? 'https://sandbox-appsrv2.chillpay.co' : 'https://appsrv.chillpay.co';
  return new URL('/api/v2/' + action + '/',origin);
}

let readiness;
function merchantKey(config) {
  return digest([config.mode,config.merchantCode,config.apiKey,config.routeNo],config.secret);
}

export function chillPayAvailable(config, fetcher = fetch) {
  if (!config?.channels.length) return false;
  const merchant = merchantKey(config);
  if (readiness?.merchant === merchant && readiness.fetcher === fetcher && readiness.until > Date.now()) {
    return readiness.available;
  }
  // Check reachability without creating an order, charging, or sending merchant credentials.
  const available = Promise.resolve().then(() => fetcher(endpoint(config,'Payment'), {
    method:'HEAD', redirect:'error', signal:AbortSignal.timeout(2500),
  })).then(response => response.ok).catch(() => false);
  readiness = {merchant,fetcher,until:Date.now()+20000,available};
  return available;
}

async function request(config, action, params, fetcher) {
  const response = await fetcher(endpoint(config,action), {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({...params,CheckSum:digest(Object.values(params),config.secret)}),
  });
  if (!response.ok) throw Error('Payment service unavailable.');
  return response.json();
}

export async function createCharge(config, share, channel, ip, fetcher = fetch) {
  if (!config.channels.some(c => c.value === channel) || !isIP(ip) || ip.length > 20 ||
      !/^[a-zA-Z0-9]{1,20}$/.test(share.orderId) || !Number.isSafeInteger(share.amountMinor) ||
      share.amountMinor <= 0 || share.amountMinor > 999999999999) throw Error('Invalid checkout details.');
  const params = {
    MerchantCode:config.merchantCode, OrderNo:share.orderId, CustomerId:share.orderId,
    Amount:String(share.amountMinor), PhoneNumber:'', Description:'Success Padel booking',
    ChannelCode:channel, Currency:'764', LangCode:'EN', RouteNo:config.routeNo,
    IPAddress:ip, ApiKey:config.apiKey, TokenFlag:'', CreditToken:'', CreditMonth:'',
    ShopID:'', ProductImageUrl:'', CustEmail:'', CardType:'', CustName:'',
  };
  const raw = await request(config, 'Payment', params, fetcher);
  // Only explicit validation/routing rejections guarantee no hosted transaction was issued.
  if ([1,2,3].includes(raw.Status) && !raw.TransactionId && !raw.PaymentUrl && Number.isInteger(raw.Code) &&
      ((raw.Code >= 1001 && raw.Code <= 1021) || (raw.Code >= 2001 && raw.Code <= 2006) || raw.Code === 3002)) {
    if ([1002,1003,1005,2001,2002,2003,2004,3002].includes(raw.Code)) {
      readiness = {merchant:merchantKey(config),fetcher,until:Date.now()+60000,available:false};
    }
    throw Object.assign(Error('Payment service rejected the request.'),{creationRejected:true});
  }
  if (raw.Status !== 0 || raw.Code !== 200 || raw.OrderNo !== share.orderId ||
      String(raw.Amount) !== params.Amount || raw.CustomerId !== params.CustomerId ||
      raw.ChannelCode !== channel || !/^[1-9]\d{0,19}$/.test(String(raw.TransactionId)) ||
      (typeof raw.TransactionId === 'number' && !Number.isSafeInteger(raw.TransactionId))) {
    throw Error('Payment service did not create the requested charge.');
  }
  return {transactionId:String(raw.TransactionId),paymentUrl:validCheckoutUrl(raw.PaymentUrl, config)};
}

export async function checkCharge(config, share, fetcher = fetch) {
  const params = {MerchantCode:config.merchantCode,TransactionId:String(share.transactionId),ApiKey:config.apiKey};
  const result = verifiedResult(await request(config, 'PaymentStatus', params, fetcher), config);
  if (!result || result.orderId !== share.orderId || result.transactionId !== params.TransactionId ||
      result.amountMinor !== share.amountMinor) throw Error('Payment status could not be verified.');
  return result;
}
