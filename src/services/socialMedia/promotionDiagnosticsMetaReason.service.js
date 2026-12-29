// Only numeric provider metadata. Never persist raw messages, tokens or URLs.
export function metaDiagnosticReason(code,error){
 if(code!=='SOCIAL_META_REQUEST_FAILED')return code;
 const number=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max?String(v):'UNKNOWN';
 return `${code}:HTTP_${number(error?.status,599)}:META_${number(error?.metaCode,2147483647)}`;
}
