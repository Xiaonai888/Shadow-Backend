import {createHash} from 'node:crypto';
// Only structured, bounded identifiers; never accept raw provider payloads or messages.
const identifier=(v,max=100)=>typeof v==='string' && /^[a-zA-Z0-9_.:-]+$/.test(v) && v.length<=max?v:null;
export function diagnosticEvent(input, now=Date.now()) {
  if(input?.source!=='update_today') return null;
  const stage=identifier(input.stage), code=identifier(input.code), reason=identifier(input.reason), status=input.status;
  if(!stage||!code||!reason||!['success','failed','skipped','disabled','unknown'].includes(status)) return null;
  const file=identifier(input.file), fn=identifier(input.function), language=identifier(input.language), destination=identifier(input.destinationId);
  const key=createHash('sha256').update(JSON.stringify([stage,code,reason,status,file,fn,input.destinationDependent===true?destination:null,input.languageDependent===true?language:null])).digest('hex');
  return {key,stage,code,reason,status,file,function:fn,language,destinationId:destination,traceId:identifier(input.traceId),jobId:identifier(input.jobId),at:new Date(now).toISOString()};
}
