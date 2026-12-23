import {createHmac} from 'node:crypto';
import {orderIntent} from './orderIntent.mjs';
// Fixed Spot Testnet endpoint. Never retry an ambiguous submission.
export function createDemoOrderSubmit({fetcher=fetch,clock=Date.now}={}){
 return async (input,credentials)=>{
  const intent=orderIntent(input);
  if(input.id!==intent.id||typeof credentials?.apiKey!=='string'||!credentials.apiKey||typeof credentials.secret!=='string'||!credentials.secret)throw Error('INVALID_SUBMISSION');
  const timestamp=clock();if(!Number.isSafeInteger(timestamp)||timestamp<=0)throw Error('INVALID_CLOCK');
  const query=new URLSearchParams({symbol:intent.symbol,side:intent.side,type:'MARKET',quantity:intent.quantity,newClientOrderId:intent.id,newOrderRespType:'ACK',recvWindow:'5000',timestamp:String(timestamp)}).toString();
  const signature=createHmac('sha256',credentials.secret).update(query).digest('hex');
  const response=await fetcher('https://testnet.binance.vision/api/v3/order',{method:'POST',headers:{'X-MBX-APIKEY':credentials.apiKey,'Content-Type':'application/x-www-form-urlencoded'},body:query+'&signature='+signature,redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('SUBMISSION_UNCERTAIN');
  const data=await response.json();
  if(data?.symbol!==intent.symbol||data.clientOrderId!==intent.id||!Number.isSafeInteger(data.orderId)||data.orderId<=0)throw Error('SUBMISSION_UNCERTAIN');
  return {status:'ACKNOWLEDGED'};
 };
}
