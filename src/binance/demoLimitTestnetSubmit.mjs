import {createHmac} from 'node:crypto';

const ENDPOINT = 'https://testnet.binance.vision/api/v3/order';
const ORDER_ID = /^shd_[0-9a-f]{32}$/;
const SYMBOL = /^[A-Z0-9]{2,16}USDT$/;
const DECIMAL = /^(0|[1-9]\d{0,15})(\.\d{1,16})?$/;
const positiveDecimal = v => typeof v === 'string' && DECIMAL.test(v) && /[1-9]/.test(v);

// Low-level TESTNET-only primitive. No production route or worker should
// call it without a separately verified durable execution authorization.
// The staging dispatch CLAIMED_HELD state is NOT that authorization.
export function createLimitTestnetSubmit({
  fetcher=fetch,clock=Date.now,enabled=()=>false,
}={}) {
  if (typeof fetcher !== 'function' || typeof clock !== 'function' ||
      typeof enabled !== 'function') throw Error('INVALID_DEPENDENCY');
  const attempted = new Set();
  return async (payload,credentials) => {
    if (enabled() !== true) throw Error('DISABLED');
    if (payload?.type !== 'LIMIT' || payload.side !== 'BUY' ||
        payload.timeInForce !== 'GTC' ||
        typeof payload.symbol !== 'string' || !SYMBOL.test(payload.symbol) ||
        typeof payload.newClientOrderId !== 'string' ||
        !ORDER_ID.test(payload.newClientOrderId)) throw Error('INVALID_PAYLOAD');
    if (!positiveDecimal(payload.quantity) || !positiveDecimal(payload.price)) {
      throw Error('INVALID_DECIMAL');
    }
    if (typeof credentials?.apiKey !== 'string' || !credentials.apiKey ||
        typeof credentials.secret !== 'string' || !credentials.secret) {
      throw Error('INVALID_CREDENTIALS');
    }
    if (attempted.has(payload.newClientOrderId)) throw Error('RECONCILIATION_REQUIRED');
    const timestamp = clock();
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0) throw Error('INVALID_CLOCK');
    // One attempt per client ID even if any network response is ambiguous.
    attempted.add(payload.newClientOrderId);
    const body = new URLSearchParams({
      symbol:payload.symbol,side:'BUY',type:'LIMIT',timeInForce:'GTC',
      quantity:payload.quantity,price:payload.price,
      newClientOrderId:payload.newClientOrderId,
      newOrderRespType:'ACK',recvWindow:'5000',timestamp:String(timestamp),
    }).toString();
    const signature = createHmac('sha256',credentials.secret).update(body).digest('hex');
    if (enabled() !== true) throw Error('DISABLED');
    try {
      const response = await fetcher(ENDPOINT,{
        method:'POST',
        headers:{'X-MBX-APIKEY':credentials.apiKey,'Content-Type':'application/x-www-form-urlencoded'},
        body:`${body}&signature=${signature}`,redirect:'error',
        signal:AbortSignal.timeout(8000),
      });
      if (response?.ok !== true || typeof response.json !== 'function') {
        throw Error('SUBMISSION_UNCERTAIN');
      }
      const ack = await response.json();
      if (enabled() !== true || ack?.symbol !== payload.symbol ||
          ack.clientOrderId !== payload.newClientOrderId ||
          !Number.isSafeInteger(ack.orderId) || ack.orderId <= 0) {
        throw Error('SUBMISSION_UNCERTAIN');
      }
      // ACK does NOT prove filled quantity, settled position, or protection.
      return Object.freeze({status:'ACKNOWLEDGED',exchangeOrderId:ack.orderId});
    } catch {
      // Never resend on timeout, non-2xx, malformed ACK, or connection failure.
      throw Error('SUBMISSION_UNCERTAIN');
    }
  };
}
