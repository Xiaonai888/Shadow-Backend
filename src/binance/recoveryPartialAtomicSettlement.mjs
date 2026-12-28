// Trusted-server-only, opt-in staging dispatcher for ALREADY RECORDED terminal
// partial fills. No exchange calls, no order creation, no fallback or retry.
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ID=/^shd_[0-9a-f]{32}$/;
const SYMBOL=/^[A-Z0-9]{2,16}USDT$/;
const denied=status=>Object.freeze({status,executionAllowed:false,safeToRelease:false});

export function createPartialAtomicSettlement({client,enabled=()=>false,sellEnabled=()=>false}={}){
 if(typeof client?.schema!=='function'||typeof enabled!=='function'||typeof sellEnabled!=='function')
  throw Error('INVALID_SETTLEMENT_CONFIG');
 const attempted=new Set();let busy=false;
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 return async ({reservation,ledger}={})=>{
  if(!active())return denied('DISABLED');
  if(busy)return denied('BUSY');
  if(!reservation||!UUID.test(reservation.account_id??'')||!ID.test(reservation.id??'')||
   !SYMBOL.test(reservation.symbol??'')||
   !['RESERVED','UNKNOWN'].includes(reservation.state)||
   !['BUY','SELL'].includes(reservation.side)||
   ledger?.status!=='PARTIAL_LEDGER_RECORDED_HELD'||
   ledger.executionAllowed!==false||ledger.safeToRelease!==false)
   return denied('RECONCILIATION_REQUIRED');
  const allowed=()=>{try{return active()&&(reservation.side!=='SELL'||sellEnabled()===true);}catch{return false;}};
  if(!allowed())return denied('PARTIAL_SELL_REVIEW_REQUIRED');
  const key=`${reservation.account_id.toLowerCase()}:${reservation.id}`;
  if(attempted.has(key)||attempted.size>=1000)return denied('RECONCILIATION_REQUIRED');
  attempted.add(key);busy=true; // before RPC; a timeout may mean committed.
  try{
   if(!allowed())return denied('RECONCILIATION_REQUIRED');
   const {data,error}=await client.schema('public').rpc(
    'binance_bot_settle_terminal_partial',{
     p_account:reservation.account_id.toLowerCase(),p_reservation:reservation.id
    });
   // SQL owns durable transaction/verification. A true RPC response never
   // independently grants trading permission, merely reports the settlement.
   return denied(!error&&data===true&&allowed()?'PARTIAL_SETTLED':'RECONCILIATION_REQUIRED');
  }catch{return denied('RECONCILIATION_REQUIRED');}
  finally{busy=false;}
 };
}
