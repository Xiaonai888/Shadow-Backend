import {createHmac} from 'node:crypto';
export function createOrderStatusProbe({fetcher=fetch,clock=Date.now}={}){
 return async ({order,credentials})=>{
  if(!/^shd_[a-f0-9]{32}$/.test(order.id)||! /^[A-Z0-9]{2,20}$/.test(order.symbol))throw Error('INVALID_ORDER');
  const q=new URLSearchParams({symbol:order.symbol,origClientOrderId:order.id,timestamp:String(clock()),recvWindow:'5000'}).toString();
  const signature=createHmac('sha256',credentials.secret).update(q).digest('hex');
  const r=await fetcher(`https://testnet.binance.vision/api/v3/order?${q}&signature=${signature}`,{headers:{'X-MBX-APIKEY':credentials.apiKey},redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!r.ok)return null;
  const v=await r.json();
  if(v.clientOrderId!==order.id||v.symbol!==order.symbol||v.side!==order.side)return null;
  return {status:v.status,executedQty:v.executedQty};
 };
}
