// Explicit server-side recovery; never authorizes execution or submits orders.
// Undefined retains the legacy global recovery path. Explicit scope is strict.
export function recoveryScope(input){
 if(input===undefined)return {key:'GLOBAL',scope:null};
 if(!input||typeof input.accountId!=='string'||! /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.accountId)||typeof input.reservationId!=='string'||!/^shd_[a-f0-9]{32}$/.test(input.reservationId))return null;
 const bound=input.symbol!==undefined||input.side!==undefined;
 if(bound&&(typeof input.symbol!=='string'||! /^[A-Z0-9]{2,16}USDT$/.test(input.symbol)||input.side!=='SELL'))return null;
 const scope=Object.freeze({accountId:input.accountId.toLowerCase(),reservationId:input.reservationId,...(bound?{symbol:input.symbol,side:input.side}:{})});
 return {key:JSON.stringify(bound?[scope.accountId,scope.reservationId,scope.symbol,scope.side]:[scope.accountId,scope.reservationId]),scope};
}
export function createCentralRecovery({store,accounting,ingest,verify,release,clock=Date.now}) {
 let pending,pendingKey,lastAt=-Infinity,last,lastKey;
 const result=status=>({status,executionAllowed:false});
 async function recover(expected){
  try {
   const rows=await store.pending();
   if(!Array.isArray(rows)||rows.length>1)return result('RECONCILIATION_REQUIRED');
   if(!rows.length)return result(expected?'RECONCILIATION_REQUIRED':'CLEAR');
   const row=rows[0];
   if(!row||!/^shd_[a-f0-9]{32}$/.test(row.id)||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(row.account_id)||! /^[A-Z0-9]{2,20}$/.test(row.symbol)||!['BUY','SELL'].includes(row.side))return result('INVALID_RESERVATION');
   if(expected&&(row.account_id.toLowerCase()!==expected.accountId||row.id!==expected.reservationId))return result('RECONCILIATION_REQUIRED');
   if(expected?.symbol!==undefined&&(row.symbol!==expected.symbol||row.side!==expected.side||!['RESERVED','UNKNOWN'].includes(row.state)))return result('RECONCILIATION_REQUIRED');
   const scope={accountId:row.account_id,reservationId:row.id};
   const accountingResult=await accounting.run(row);
   if(accountingResult?.status!=='ACCOUNTED'){
     if(accountingResult?.status==='RECONCILIATION_REQUIRED'&&
        ['TERMINAL_PARTIAL_EVIDENCE_HELD','PARTIAL_LEDGER_RECORDED_HELD',
         'PARTIAL_LEDGER_REVIEW_REQUIRED',
         'PARTIAL_SETTLEMENT_REVIEW_REQUIRED','PARTIAL_ATOMIC_SETTLED'].includes(accountingResult.reviewStatus)&&
        accountingResult.executionAllowed===false&&
        accountingResult.safeToRelease===false)
       return {...result('RECONCILIATION_REQUIRED'),reviewStatus:accountingResult.reviewStatus};
     return result('RECONCILIATION_REQUIRED');
   }
   if((await ingest.run(row))?.status!=='RECORDED')return result('RECONCILIATION_REQUIRED');
   if((await verify(scope))?.status!=='VERIFIED')return result('RECONCILIATION_REQUIRED');
   if((await release(scope))?.status!=='RELEASED')return result('RECONCILIATION_REQUIRED');
   return result('RELEASED');
  }catch{return result('RECONCILIATION_REQUIRED');}
 }
 return {run(input){
  const request=recoveryScope(input);
  if(!request)return Promise.resolve(result('RECONCILIATION_REQUIRED'));
  if(pending)return pendingKey===request.key?pending:Promise.resolve(result('RECONCILIATION_REQUIRED'));
  const now=clock();
  if(lastKey===request.key&&now>=lastAt&&now-lastAt<300000)return Promise.resolve(last);
  pendingKey=request.key;
  pending=recover(request.scope).then(v=>{last=Object.freeze(v);lastKey=request.key;lastAt=clock();return last;}).finally(()=>{pending=null;pendingKey=undefined;});
  return pending;
 }};
}
