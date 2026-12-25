// Read fresh server-owned policy AFTER ledger observation, never restamp it.
export function createDemoAsyncPolicyRefresh({accountId,readLedger,readPolicy,normalize,publish,revoke,enabled=()=>false,clock=Date.now}={}) {
 if (![readLedger,readPolicy,normalize,publish,revoke,enabled,clock].every(f=>typeof f==='function')) throw Error('INVALID_AUTHORITY');
 let epoch=0, pending=null, closed=false;
 const result=status=>Object.freeze({status,researchOnly:true,executionAllowed:false});
 const active=()=>!closed&&enabled()===true;
 const fresh=(at,now)=>Number.isSafeInteger(at)&&Number.isSafeInteger(now)&&at>=0&&now>=at&&now-at<=15000;
 function invalidate(){epoch++;revoke();}
 function refresh(){if(closed)return Promise.resolve(result('CLOSED'));if(pending)return Promise.resolve(result('BUSY'));
 pending=Promise.resolve().then(async()=>{try{invalidate();const generation=epoch;if(!active())return result('DISABLED');const start=clock();const ledger=await readLedger();if(generation!==epoch||!active()||ledger?.accountId!==accountId||ledger.status!=='LEDGER_READY'||ledger.databaseEnabled!==true||ledger.pending!==false||ledger.researchOnly!==true||ledger.executionAllowed!==false||!fresh(ledger.at,clock()))return result('UNAVAILABLE');
 const raw=await readPolicy(Object.freeze({accountId,ledgerAt:ledger.at}));const now=clock();if(generation!==epoch||!active()||!fresh(start,now)||!fresh(ledger.at,now))return result('UNAVAILABLE');const policy=normalize({expectedAccountId:accountId,policy:raw,nowMs:now});if(policy.controlsAt<ledger.at||!fresh(policy.controlsAt,now))return result('UNAVAILABLE');return result(publish({selectedAccountId:accountId,databaseEnabled:true,pending:false,observedAt:policy.controlsAt,policy})===true?'READY':'PUBLISH_DENIED');}catch{return result('UNAVAILABLE');}}).finally(()=>{pending=null;});return pending;}
 return Object.freeze({refresh,revoke:invalidate,async close(){closed=true;invalidate();await pending;}});
}
