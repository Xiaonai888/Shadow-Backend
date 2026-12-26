export function createProtectionExitGate({reserve,enabled=()=>false}={}){
 if(typeof reserve!=='function'||typeof enabled!=='function')throw Error('INVALID_DEPENDENCY');let busy=false;
 const result=status=>Object.freeze({status,executionAllowed:false,retryAllowed:false});
 const id=x=>typeof x==='string'&&/^[A-Za-z0-9:_-]{1,80}$/.test(x);
 return async input=>{if(busy)return result('BUSY');busy=true;try{
 if(enabled()!==true)return result('DISABLED');const d=Object.freeze(structuredClone(input));
 if(!id(d.positionId)||!id(d.accountId)||!['STOP_LOSS','TAKE_PROFIT'].includes(d.reason)||!Number.isSafeInteger(d.revision)||d.revision<0)return result('INVALID_SCOPE');
 if(enabled()!==true)return result('DISABLED');const claimed=await reserve(d);
 return result(enabled()===true&&claimed===true?'EXIT_RESERVED_HELD':'RECONCILIATION_REQUIRED');
 }catch{return result('RECONCILIATION_REQUIRED')}finally{busy=false}};
}
