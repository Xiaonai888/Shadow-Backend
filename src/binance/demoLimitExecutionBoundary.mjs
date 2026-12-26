import {buildDemoLimitExecutionPayload} from './demoLimitExecutionPayload.mjs';
export function createDemoLimitExecutionBoundary({wireBuilder,normalize,match,enabled=()=>false}={}) {
 if([wireBuilder,normalize,match,enabled].some(x=>typeof x!=='function'))throw Error('INVALID_DEPENDENCY');
 const result=(status,payload)=>Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false,...(payload?{payload}:{})});
 return Object.freeze({inspect(input,row){try{
 if(enabled()!==true)return result('DISABLED');
 const draft=Object.freeze(normalize(structuredClone(input)));
 if(match(draft,structuredClone(row))!==true)return result('RESERVATION_MISMATCH');
 const payload=buildDemoLimitExecutionPayload(draft,wireBuilder);
 return enabled()===true?result('LIMIT_PAYLOAD_VERIFIED_HELD',payload):result('DISABLED');
 }catch{return result('RECONCILIATION_REQUIRED')}}});
}
