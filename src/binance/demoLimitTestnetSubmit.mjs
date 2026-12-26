import {createHmac} from 'node:crypto';
export function createLimitTestnetSubmit({fetcher=fetch,clock=Date.now,enabled=()=>false}={}) {
 return async (p,c)=>{
 if(enabled()!==true) throw Error('DISABLED');
 if(p?.type!=='LIMIT'||p.side!=='BUY'||p.timeInForce!=='GTC'||!/^shd_[a-f0-9]{32}$/.test(p.newClientOrderId)||!/^[A-Z0-9]{2,16}USDT$/.test(p.symbol))throw Error('INVALID_PAYLOAD');
 for(const v of [p.quantity,p.price])if(typeof v!=='string'||!/^(0|[1-9]\d{0,15})(\.\d{1,16})?$/.test(v)||!/[1-9]/.test(v))throw Error('INVALID_DECIMAL');
 if(typeof c?.apiKey!=='string'||!c.apiKey||typeof c.secret!=='string'||!c.secret)throw Error('INVALID_CREDENTIALS');
 const timestamp=clock();if(!Number.isSafeInteger(timestamp)||timestamp<=0)throw Error('INVALID_CLOCK');
 const body=new URLSearchParams({symbol:p.symbol,side:p.side,type:p.type,timeInForce:p.timeInForce,quantity:p.quantity,price:p.price,newClientOrderId:p.newClientOrderId,newOrderRespType:'ACK',recvWindow:'5000',timestamp:String(timestamp)}).toString();
 const signature=createHmac('sha256',c.secret).update(body).digest('hex');
 if(enabled()!==true)throw Error('DISABLED');
 const r=await fetcher('https://testnet.binance.vision/api/v3/order',{method:'POST',headers:{'X-MBX-APIKEY':c.apiKey,'Content-Type':'application/x-www-form-urlencoded'},body:body+'&signature='+signature,redirect:'error',signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error('SUBMISSION_UNCERTAIN');const a=await r.json();
 if(a?.symbol!==p.symbol||a.clientOrderId!==p.newClientOrderId||!Number.isSafeInteger(a.orderId)||a.orderId<=0)throw Error('SUBMISSION_UNCERTAIN');
 return Object.freeze({status:'ACKNOWLEDGED',exchangeOrderId:a.orderId});
 };
}
