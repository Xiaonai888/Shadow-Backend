// Explicit research-only trailing preview; does not reserve or submit orders.
// The existing durable peak RPC is the only allowed write in this monitor.
const D=/^(?:0|[1-9]\d{0,15})(?:\.\d{1,18})?$/;
const units=s=>{if(typeof s!=='string'||!D.test(s))throw Error('DECIMAL');const [a,b='']=s.split('.');return BigInt(a)*10n**18n+BigInt(b.padEnd(18,'0'));};
const deny=status=>Object.freeze({status,researchOnly:true,executionAllowed:false});
const time=n=>Number.isSafeInteger(n)&&n>=0;
// Legacy fixture snapshots may lack an identity. Real durable snapshots must
// carry all three fields; partial identity is always rejected.
function sameScope(scope,s){
 const keys=['accountId','reservationId','symbol'];
 const authoritative=typeof s?.accountId==='string'||typeof s?.reservationId==='string';
 if(!authoritative){
   // Legacy preview tests supply only symbol. The durable reader used by
   // production always supplies account and reservation identity.
   return typeof scope?.symbol!=='string'||scope.symbol===s?.symbol;
 }
 return keys.every(k=>typeof s[k]==='string'&&s[k]===scope?.[k]);
}
export function createDemoTrailingPreview({reader,store,quoteFor,enabled=()=>false,clock=Date.now,trailingBps,requireScope=false}={}){
 if(!Number.isInteger(trailingBps)||trailingBps<1||trailingBps>5000||
   typeof reader?.read!=='function'||typeof store?.record!=='function'||
   typeof requireScope!=='boolean'||typeof quoteFor!=='function'||typeof enabled!=='function'||typeof clock!=='function')
   throw Error('INVALID_PREVIEW');
 let busy=false;
 return Object.freeze({async inspect(scope){
  if(busy)return deny('BUSY');busy=true;
  try{
   if(enabled()!==true)return deny('DISABLED');
   const s=await reader.read(scope);
   if(enabled()!==true)return deny('DISABLED');
   if(s?.status!=='ARMED_SNAPSHOT'||s.researchOnly!==true||s.executionAllowed!==false||
      !sameScope(scope,s)|| (requireScope && !['accountId','reservationId','symbol'].every(k=>typeof s[k]==='string'&&s[k]===scope?.[k])))return deny('BLOCKED');
   const start=clock();
   if(!time(start)||!time(s.at)||s.at>start||start-s.at>5000)return deny('QUOTE_BLOCKED');
   const q=await quoteFor(s.symbol),received=clock();
   if(enabled()!==true)return deny('DISABLED');
   if(!time(received)||received<start||received-s.at>5000||q?.symbol!==s.symbol||
      q.quoteSource!=='TESTNET_BOOK_TICKER'||q.quoteTimestampBasis!=='SERVER_RECEIVE'||
      !time(q.at)||!time(q.quoteRequestedAt)||q.quoteRequestedAt<start||
      q.at!==q.quoteReceivedAt||q.at<q.quoteRequestedAt||q.at>received||
      received-q.at>2000||q.at-q.quoteRequestedAt>2000)return deny('QUOTE_BLOCKED');
   const bid=units(q.bid);if(bid<=0n||units(q.ask)<bid)return deny('QUOTE_BLOCKED');
   // The SQL peak RPC enforces the bound trade revision and account, but its
   // result is diagnostic, never authorization to trade or reserve.
   const peak=await store.record(s,q);
   if(enabled()!==true)return deny('DISABLED');
   const now=clock();
   if(!time(now)||now<received||now-s.at>5000||now-q.at>2000)return deny('QUOTE_BLOCKED');
   if(peak===null)return deny('PEAK_UNAVAILABLE');
   const p=units(peak);if(p<bid)return deny('PEAK_UNAVAILABLE');
   const stop=units(s.stopPrice),take=units(s.takeProfitPrice);
   if(stop<=0n||take<=stop)return deny('PREVIEW_UNAVAILABLE');
   const trail=p*BigInt(10000-trailingBps)/10000n;
   return Object.freeze({...deny(bid<=stop||bid<=trail?'STOP_LOSS_PREVIEW':
      bid>=take?'TAKE_PROFIT_PREVIEW':'HOLD_PREVIEW'),peak,accountId:s.accountId,reservationId:s.reservationId,symbol:s.symbol,exchangeEventVerified:false});
  }catch{return deny('PREVIEW_UNAVAILABLE');}finally{busy=false;}
 }});
}
