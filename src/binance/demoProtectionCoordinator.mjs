import {evaluateDemoProtection} from './demoProtectionTrigger.mjs';
const result=status=>({status,executionAllowed:false});
export function createDemoProtectionCoordinator({store,quoteFor,enabled=()=>false,now=Date.now}={}){
 if(!store||[store.getArmed,store.compareAndSet,store.reserveExitOnce,quoteFor,enabled,now].some(f=>typeof f!=='function'))throw Error('INVALID_PROTECTION_DEPENDENCIES');
 let busy=false;
 return Object.freeze({async inspect(positionId){
 if(busy)return result('BUSY');busy=true;
 try{if(enabled()!==true)return result('DISABLED');
 const raw=await store.getArmed(positionId);if(enabled()!==true)return result('DISABLED');
 if(!raw)return result('NOT_ARMED');const policy=Object.freeze(structuredClone(raw));
 if(policy.positionId!==positionId)return result('SCOPE_MISMATCH');
 const quote=await quoteFor(policy.symbol);if(enabled()!==true)return result('DISABLED');
 const decision=evaluateDemoProtection(policy,quote,{now:now()});
 if(decision.status==='BLOCKED')return {...decision,executionAllowed:false};
 if(decision.status==='WATCHING'){
 if(decision.peakPrice!==policy.peakPrice){if(enabled()!==true)return result('DISABLED');
 if(await store.compareAndSet(positionId,policy.revision,{peakPrice:decision.peakPrice,revision:policy.revision+1})!==true)return result('RETRY');}
 return enabled()===true?{...decision,executionAllowed:false}:result('DISABLED');}
 if(enabled()!==true)return result('DISABLED');
 const claimed=await store.reserveExitOnce({positionId,accountId:policy.accountId,symbol:policy.symbol,reason:decision.trigger,revision:policy.revision,quoteAt:decision.quoteAt,bid:decision.bid});
 return {...result(enabled()!==true?'RECONCILIATION_REQUIRED':claimed===true?'EXIT_RESERVED':claimed===false?'ALREADY_RESERVED':'RECONCILIATION_REQUIRED'),reason:decision.trigger};
 }catch{return result('RECONCILIATION_REQUIRED')}finally{busy=false}
 }});
}
