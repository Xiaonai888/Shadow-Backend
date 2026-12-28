// Explicit server-side recovery; never authorizes execution or submits orders.
export function createCentralRecovery({store,accounting,ingest,verify,release,clock=Date.now}) {
 let pending,lastAt=-Infinity,last;
 const result=status=>({status,executionAllowed:false});
 async function recover(){
  try {
   const rows=await store.pending();
   if(!Array.isArray(rows)||rows.length>1)return result('RECONCILIATION_REQUIRED');
   if(!rows.length)return result('CLEAR');
   const row=rows[0];
   if(!row||!/^shd_[a-f0-9]{32}$/.test(row.id)||! /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(row.account_id)||! /^[A-Z0-9]{2,20}$/.test(row.symbol)||!['BUY','SELL'].includes(row.side))return result('INVALID_RESERVATION');
   const scope={accountId:row.account_id,reservationId:row.id};
   const accountingResult=await accounting.run(row);
   if(accountingResult?.status!=='ACCOUNTED'){
     // Whitelist only a bounded, non-executable diagnostic emitted by the
     // trusted accounting gate. A recorded partial ledger is NOT a release.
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
 return {run(){if(pending)return pending;if(clock()-lastAt<300000)return Promise.resolve(last);pending=recover().then(v=>{last=v;lastAt=clock();return v;}).finally(()=>{pending=null;});return pending;}};
}
