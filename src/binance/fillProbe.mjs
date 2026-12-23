import {createHmac} from 'node:crypto';
export function createFillProbe({fetcher=fetch,clock=Date.now}={}){return async ({order,credentials})=>{
 if(!/^shd_[a-f0-9]{32}$/.test(order.id)||! /^[A-Z0-9]{2,20}$/.test(order.symbol))throw Error('INVALID_ORDER');
 async function get(path,params){const q=new URLSearchParams({...params,timestamp:String(clock()),recvWindow:'5000'}).toString();const sig=createHmac('sha256',credentials.secret).update(q).digest('hex');const r=await fetcher(`https://testnet.binance.vision/api/v3/${path}?${q}&signature=${sig}`,{headers:{'X-MBX-APIKEY':credentials.apiKey},redirect:'error',signal:AbortSignal.timeout(8000)});if(!r.ok)throw Error('EXCHANGE_UNAVAILABLE');return r.json();}
 const v=await get('order',{symbol:order.symbol,origClientOrderId:order.id});if(v.clientOrderId!==order.id||v.symbol!==order.symbol||v.side!==order.side||!Number.isSafeInteger(v.orderId)||v.orderId<0)throw Error('ORDER_MISMATCH');
 const trades=await get('myTrades',{symbol:order.symbol,orderId:String(v.orderId),limit:'1000'});if(!Array.isArray(trades)||trades.length>=1000)throw Error('PAGINATION_REQUIRED');return {order:v,trades};
};}
