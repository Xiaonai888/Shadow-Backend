// Recovery-only hook: scheduled observations cannot acquire dispatch claims.
export function createProtectiveSellWorkerHook({runtime,readCandidate,enabled=()=>false}={}){
 if(typeof runtime?.recover!=='function'||typeof runtime?.revoke!=='function'||typeof readCandidate!=='function'||typeof enabled!=='function')throw Error('INVALID_SELL_HOOK');
 let stopped=false,pending=null;
 const result=status=>Object.freeze({status,executionAllowed:false});
 const active=()=>{try{return !stopped&&enabled()===true;}catch{return false;}};
 return Object.freeze({async observe(time){if(!active()||pending)return result('DISABLED_OR_BUSY');const task=Promise.resolve().then(async()=>{if(!active())return result('DISABLED');const candidate=await readCandidate(time);if(!active()||!candidate)return result('NO_CANDIDATE');const r=await runtime.recover(candidate);return active()&&r?.executionAllowed===false&&typeof r.status==='string'?result(r.status):result('HELD_REVIEW_REQUIRED');}).catch(()=>result('HELD_REVIEW_REQUIRED'));pending=task;try{return await task;}finally{pending=null;}},revoke(){stopped=true;runtime.revoke();},async drain(){await pending;},diagnostics(){return Object.freeze({stopped,inFlight:pending!==null,executionAllowed:false});}});
}
