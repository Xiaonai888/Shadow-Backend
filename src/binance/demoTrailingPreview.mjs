// Explicit research-only invocation; no scheduler or order adapter.
const D=/^(?:0|[1-9]\d{0,15})(?:\.\d{1,18})?$/;
const units=s=>{if(typeof s!=='string'||!D.test(s))throw Error('DECIMAL');const [a,b='']=s.split('.');return BigInt(a)*10n**18n+BigInt(b.padEnd(18,'0'));};
const deny=status=>Object.freeze({status,researchOnly:true,executionAllowed:false});
export function createDemoTrailingPreview({reader,store,quoteFor,enabled=()=>false,clock=Date.now,trailingBps}={}){
 if(!Number.isInteger(trailingBps)||trailingBps<1||trailingBps>5000||typeof reader?.read!=='function'||typeof store?.record!=='function'||typeof quoteFor!=='function')throw Error('INVALID_PREVIEW');
 let busy=false;
 return Object.freeze({async inspect(scope){
  if(busy)return deny('BUSY');busy=true;
  try{
   if(enabled()!==true)return deny('DISABLED');
   const s=await reader.read(scope);
   if(enabled()!==true)return deny('DISABLED');
   if(s?.status!=='ARMED_SNAPSHOT'||s.researchOnly!==true||s.executionAllowed!==false)return deny('BLOCKED');
   const start=clock();const q=await quoteFor(s.symbol);const now=clock();
   if(enabled()!==true)return deny('DISABLED');
   if(!Number.isSafeInteger(now)||!Number.isSafeInteger(start)||!Number.isSafeInteger(s.at)||s.at>start||now<start||now-s.at>5000||q?.symbol!==s.symbol||q.quoteSource!=='TESTNET_BOOK_TICKER'||q.quoteTimestampBasis!=='SERVER_RECEIVE'||!Number.isSafeInteger(q.at)||!Number.isSafeInteger(q.quoteRequestedAt)||q.quoteRequestedAt<start||q.at!==q.quoteReceivedAt||q.at<q.quoteRequestedAt||q.at>now||now-q.at>2000||q.at-q.quoteRequestedAt>2000)return deny('QUOTE_BLOCKED');
   const bid=units(q.bid);if(bid<=0n||units(q.ask)<bid)return deny('QUOTE_BLOCKED');
   const peak=await store.record(s,q);if(enabled()!==true)return deny('DISABLED');
   if(peak===null)return deny('PEAK_UNAVAILABLE');
   const p=units(peak);if(p<bid)return deny('PEAK_UNAVAILABLE');
   const stop=units(s.stopPrice),take=units(s.takeProfitPrice),trail=p*BigInt(10000-trailingBps)/10000n;
   return Object.freeze({...deny(bid<=stop||bid<=trail?'STOP_LOSS_PREVIEW':bid>=take?'TAKE_PROFIT_PREVIEW':'HOLD_PREVIEW'),peak,exchangeEventVerified:false});
  }catch{return deny('PREVIEW_UNAVAILABLE');}finally{busy=false;}
 }});
}
