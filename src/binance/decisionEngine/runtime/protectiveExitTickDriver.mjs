/** One non-executing monitoring tick; no timer, reserve, submit or retry. */
import {normalizeProtectiveTickScope,classifyProtectiveTick,
  describeProtectiveExitSignal} from './protectiveExitTickBoundary.mjs';
const deny = status => Object.freeze({status,researchOnly:true,executionAllowed:false,
  reservationAllowed:false,submitAllowed:false,releaseAllowed:false,retryAllowed:false});

export function createProtectiveExitTickDriver({fixed,trailing,enabled=()=>false,
  isolatedStaging=()=>false,activeAccount=()=>null,clock=Date.now,maxDurationMs=3000}={}) {
  if(typeof fixed?.inspect!=='function'||typeof trailing?.inspect!=='function'||
     typeof enabled!=='function'||typeof isolatedStaging!=='function'||
     typeof activeAccount!=='function'||typeof clock!=='function'||
     !Number.isSafeInteger(maxDurationMs)||maxDurationMs<1||maxDurationMs>5000)
    throw Error('INVALID_PROTECTIVE_TICK_DEPENDENCIES');
  let busy=false,stopped=false,started=0,completed=0;
  const active=()=>{try{return !stopped&&enabled()===true&&isolatedStaging()===true;}catch{return false;}};
  const validTime=x=>Number.isSafeInteger(x)&&x>=0;
  return Object.freeze({
    async inspect(input,{trailingEnabled=false}={}) {
      if(!active())return deny('DISABLED');
      if(busy)return deny('BUSY');
      if(typeof trailingEnabled!=='boolean')return deny('INVALID_MODE');
      const scope=normalizeProtectiveTickScope(input);
      if(!scope)return deny('INVALID_SCOPE');
      busy=true;started++;
      try{
        const account=await activeAccount();
        if(!active()||account!==scope.accountId)return deny('ACCOUNT_SCOPE_BLOCKED');
        const start=clock();if(!validTime(start))return deny('CLOCK_UNAVAILABLE');
        const fixedEvidence=await fixed.inspect(scope);
        if(!active()||await activeAccount()!==scope.accountId)return deny('ACCOUNT_CHANGED');
        const fixedStop=clock();if(!active()||!validTime(fixedStop)||fixedStop<start||fixedStop-start>maxDurationMs)
          return deny('EVIDENCE_EXPIRED');
        let trailEvidence;
        if(trailingEnabled){
          trailEvidence=await trailing.inspect(scope);
          if(!active()||await activeAccount()!==scope.accountId)return deny('ACCOUNT_CHANGED');
        }
        const end=clock();
        if(!active())return deny('DISABLED');
        if(!validTime(end)||end<start||end-start>maxDurationMs)return deny('EVIDENCE_EXPIRED');
        const decision=classifyProtectiveTick({scope,fixed:fixedEvidence,
          trailing:trailEvidence,trailingEnabled});
        const signal=describeProtectiveExitSignal({scope,fixed:fixedEvidence,
          trailing:trailEvidence,trailingEnabled});
        // Do not publish a stale signal after a final account switch or revoke.
        if(!active()||await activeAccount()!==scope.accountId)return deny('ACCOUNT_CHANGED');
        return signal?Object.freeze({...decision,signal}):decision;
      }catch{return deny('MONITOR_UNAVAILABLE');}
      finally{completed++;busy=false;}
    },
    stop(){stopped=true;return deny('STOP_REQUESTED');},
    diagnostics(){return Object.freeze({running:busy,stopped,started,completed,
      researchOnly:true,executionAllowed:false});}
  });
}
