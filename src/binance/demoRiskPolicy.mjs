// Conservative Spot Demo policy. All monetary values are exact fixed-point integers.
export function units(value){
 if(typeof value!=='string'||!/^\d{1,16}(\.\d{1,16})?$/.test(value))throw Error('INVALID_DECIMAL');
 const [a,b='']=value.split('.');return BigInt(a)*10n**16n+BigInt(b.padEnd(16,'0'));
}
const SCALE=10n**16n;
export function checkDemoRisk(intent,snapshot,policy,now=Date.now()){
 try{
  if(!policy||policy.enabled!==true||!Array.isArray(policy.symbols)||policy.symbols.length>20||!policy.symbols.includes(intent.symbol))return false;
  if(snapshot?.accountId!==intent.accountId||snapshot.symbol!==intent.symbol||snapshot.mode!=='SPOT_DEMO'||snapshot.trading!==true||!Number.isSafeInteger(snapshot.at)||snapshot.at>now||now-snapshot.at>15000)return false;
  const q=units(intent.quantity),step=units(snapshot.step),price=units(snapshot.price),min=units(snapshot.minQty),max=units(snapshot.maxQty);
  if(q<=0n||step<=0n||price<=0n||q%step!==0n||q<min||q>max)return false;
  const value=q*price;const cap=units(policy.maxOrderQuote)*SCALE;
  if(value<units(snapshot.minNotional)*SCALE||value>cap||cap<=0n)return false;
  if(intent.side==='BUY')return value*105n<=units(snapshot.freeQuote)*SCALE*100n&&value+units(snapshot.exposureQuote)*SCALE<=units(policy.maxExposureQuote)*SCALE;
  if(intent.side==='SELL')return q<=units(snapshot.freeBase)&&q<=units(snapshot.ownedBase);
  return false;
 }catch{return false;}
}
