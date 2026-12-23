import {createHmac} from 'node:crypto';
export function createDemoAccountProbe({fetcher=fetch,clock=Date.now}={}) {
 return async ({apiKey,secret})=>{
  try {
   const query=new URLSearchParams({timestamp:String(clock()),recvWindow:'5000'}).toString();
   const signature=createHmac('sha256',secret).update(query).digest('hex');
   const response=await fetcher(`https://testnet.binance.vision/api/v3/account?${query}&signature=${signature}`,{headers:{'X-MBX-APIKEY':apiKey},redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!response.ok)return false;
   const data=await response.json();
   return data?.accountType==='SPOT'&&data.canTrade===true&&Array.isArray(data.balances);
  }catch{return false;}
 };
}
