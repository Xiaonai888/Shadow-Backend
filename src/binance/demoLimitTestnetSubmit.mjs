import {createHmac} from 'node:crypto';

const ENDPOINT='https://testnet.binance.vision/api/v3/order';
const ORDER_ID=/^shd_[0-9a-f]{32}$/;
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SYMBOL=/^[A-Z0-9]{2,16}USDT$/;
const DECIMAL=/^(0|[1-9]\d{0,15})(\.\d{1,16})?$/;
const positiveDecimal=v=>typeof v==='string'&&DECIMAL.test(v)&&/[1-9]/.test(v);

// TESTNET ONLY; default OFF. The trusted authorizationFor adapter must first
// consume one durable, exact protected LIMIT authorization (SQL 193). SQL 192
// CLAIMED_HELD and read-only staging review never authorize an exchange POST.
export function createLimitTestnetSubmit({
  fetcher=fetch,clock=Date.now,enabled=()=>false,authorizationFor,accountId,
}={}) {
  if(typeof fetcher!=='function'||typeof clock!=='function'||
     typeof enabled!=='function'||
     (authorizationFor!==undefined&&typeof authorizationFor!=='function'))
    throw Error('INVALID_DEPENDENCY');
  const attempted=new Set();
  const active=()=>{try{return enabled()===true;}catch{return false;}};
  return async(payload,credentials)=>{
    if(!active())throw Error('DISABLED');
    if(typeof accountId!=='string'||!UUID.test(accountId))
      throw Error('DISPATCH_ACCOUNT_REQUIRED');
    if(payload?.type!=='LIMIT'||payload.side!=='BUY'||
       payload.timeInForce!=='GTC'||
       typeof payload.symbol!=='string'||!SYMBOL.test(payload.symbol)||
       typeof payload.newClientOrderId!=='string'||
       !ORDER_ID.test(payload.newClientOrderId))throw Error('INVALID_PAYLOAD');
    if(!positiveDecimal(payload.quantity)||!positiveDecimal(payload.price))
      throw Error('INVALID_DECIMAL');
    if(typeof credentials?.apiKey!=='string'||!credentials.apiKey||
       typeof credentials.secret!=='string'||!credentials.secret)
      throw Error('INVALID_CREDENTIALS');
    if(typeof authorizationFor!=='function')throw Error('DISPATCH_AUTHORIZATION_REQUIRED');
    if(attempted.has(payload.newClientOrderId))throw Error('RECONCILIATION_REQUIRED');

    // Check the clock before consuming the one-shot authorization. An invalid
    // local clock must not create an unusable durable dispatch claim.
    const preflightClock=clock();
    if(!Number.isSafeInteger(preflightClock)||preflightClock<=0)throw Error('INVALID_CLOCK');
    attempted.add(payload.newClientOrderId); // No retry after auth or network ambiguity.

    let authorization;
    try{authorization=await authorizationFor(Object.freeze({...payload}));}
    catch{throw Error('RECONCILIATION_REQUIRED');}
    if(authorization?.status!=='DURABLE_DISPATCH_AUTHORIZED'||
       authorization.dispatchAuthorized!==true||
       authorization.executionAllowed!==false||
       authorization.accountId!==accountId.toLowerCase()||
       authorization.orderId!==payload.newClientOrderId||
       authorization.symbol!==payload.symbol||
       authorization.quantity!==payload.quantity||
       authorization.price!==payload.price)
      throw Error('RECONCILIATION_REQUIRED');
    if(!active())throw Error('DISABLED');

    // A SQL claim/readback can take seconds. Sample a FRESH timestamp only
    // after authorization, immediately before signing the single POST.
    // A broken clock after a possibly committed claim must fail closed.
    let timestamp;
    try{timestamp=clock();}catch{throw Error('SUBMISSION_UNCERTAIN');}
    if(!Number.isSafeInteger(timestamp)||timestamp<=0)
      throw Error('SUBMISSION_UNCERTAIN');
    if(!active())throw Error('DISABLED');

    const body=new URLSearchParams({
      symbol:payload.symbol,side:'BUY',type:'LIMIT',timeInForce:'GTC',
      quantity:payload.quantity,price:payload.price,
      newClientOrderId:payload.newClientOrderId,
      newOrderRespType:'ACK',recvWindow:'5000',timestamp:String(timestamp),
    }).toString();
    const signature=createHmac('sha256',credentials.secret).update(body).digest('hex');
    if(!active())throw Error('DISABLED');
    try{
      const response=await fetcher(ENDPOINT,{
        method:'POST',
        headers:{'X-MBX-APIKEY':credentials.apiKey,'Content-Type':'application/x-www-form-urlencoded'},
        body:`${body}&signature=${signature}`,redirect:'error',
        signal:AbortSignal.timeout(8000),
      });
      if(response?.ok!==true||typeof response.json!=='function')
        throw Error('SUBMISSION_UNCERTAIN');
      const ack=await response.json();
      if(!active()||ack?.symbol!==payload.symbol||
         ack.clientOrderId!==payload.newClientOrderId||
         !Number.isSafeInteger(ack.orderId)||ack.orderId<=0)
        throw Error('SUBMISSION_UNCERTAIN');
      return Object.freeze({status:'ACKNOWLEDGED',exchangeOrderId:ack.orderId});
    }catch{
      throw Error('SUBMISSION_UNCERTAIN'); // Never retry POST.
    }
  };
}
