import {equalDecimal} from './demoProtectedExecutionReview.mjs';

const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ORDER=/^shd_[a-f0-9]{32}$/;
const SYMBOL=/^[A-Z0-9]{2,16}USDT$/;
const deny=status=>Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false});

// Read-only global pending-order preflight using existing SQL 111.
// Never clears UNKNOWN, creates a reservation, or authorizes a POST.
export function createDemoLimitDispatchPendingGuard({store,enabled=()=>false}={}) {
 if(typeof store?.pending!=='function'||typeof enabled!=='function')
  throw Error('INVALID_PENDING_GUARD_DEPENDENCIES');
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 return Object.freeze({async inspect(intent){
  if(!active())return deny('DISABLED');
  if(!intent||!UUID.test(intent.accountId??'')||!ORDER.test(intent.id??'')||
     !SYMBOL.test(intent.symbol??'')||intent.side!=='BUY'||
     typeof intent.quantity!=='string'||!equalDecimal(intent.quantity,intent.quantity))
   return deny('INVALID_SCOPE');
  try{
   const rows=await store.pending();
   if(!active())return deny('DISABLED');
   if(!Array.isArray(rows)||rows.length!==1)return deny('RECOVERY_REQUIRED');
   const row=rows[0];
   if(!row||row.id!==intent.id||
      typeof row.account_id!=='string'||row.account_id.toLowerCase()!==intent.accountId.toLowerCase()||
      row.symbol!==intent.symbol||row.side!=='BUY'||row.state!=='RESERVED'||
      !equalDecimal(row.quantity,intent.quantity))return deny('RECOVERY_REQUIRED');
   return deny('PENDING_MATCH_ONLY');
  }catch{return deny('RECOVERY_REQUIRED');}
 }});
}
