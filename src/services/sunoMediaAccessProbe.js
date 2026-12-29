// Read-only, bounded validation of a Suno-hosted audio candidate.
// Never follows redirects, downloads an audio body, or returns a signed URL.
const MEDIA_HOSTS = new Set(['cdn-o.suno.com', 'cdn1.suno.ai', 'cdn2.suno.ai']);
const DEFAULT_TIMEOUT_MS = 6000;
const MAX_TIMEOUT_MS = 10000;
const MAX_RESULTS = 2;
const audioType = /^(audio\/(?:mpeg|mp3|wav|x-wav|wave|ogg|aac|mp4|webm|flac)|application\/(?:octet-stream|x-mpegurl|vnd\.apple\.mpegurl))(?:\s*;|$)/i;
const mediaExtension = /\.(?:mp3|wav|ogg|aac|m4a|flac|webm)(?:$)/i;

function errorReport(code, details={}) {
  return {status:'fail',code,...details};
}

function mediaLocation(candidate) {
  if(typeof candidate!=='string'||candidate.length>4096)return null;
  let url;
  try {url=new URL(candidate);}catch{return null;}
  if(url.protocol!=='https:' || url.username || url.password || url.port || url.hash ||
    !MEDIA_HOSTS.has(url.hostname.toLowerCase()) || !mediaExtension.test(url.pathname) ||
    /\/(?:sil-100|silence|placeholder)(?:\.|\/)/i.test(url.pathname)) return null;
  return url;
}

function resultForResponse(response, method) {
  const code=response.status===401||response.status===403?'SUNO_MEDIA_ACCESS_DENIED':
    response.status===404?'SUNO_MEDIA_NOT_FOUND':
    response.status===429?'SUNO_MEDIA_RATE_LIMITED':
    !response.ok?'SUNO_MEDIA_HTTP_ERROR':null;
  const contentType=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
  const contentLengthText=response.headers.get('content-length');
  const length=contentLengthText && /^\d+$/.test(contentLengthText)?Number(contentLengthText):null;
  const range=response.headers.get('content-range')||'';
  let fileBytes=Number.isSafeInteger(length)?length:null;
  const total=range.match(/\/([0-9]+)$/);
  if(total)fileBytes=Number(total[1]);
  if(code)return errorReport(code,{httpStatus:response.status,method});
  if(!audioType.test(contentType))return errorReport('SUNO_MEDIA_CONTENT_TYPE_UNVERIFIED',{httpStatus:response.status,method,contentType:contentType.slice(0,60)});
  if(fileBytes!==null && fileBytes<32768)return errorReport('SUNO_MEDIA_TOO_SMALL',{httpStatus:response.status,method,fileBytes});
  // Header-only signals are never proof of authentic content, download rights or permission for another user.
  return {status:'warning',code:'SUNO_MEDIA_HEADERS_ONLY',httpStatus:response.status,method,
    contentType:contentType.slice(0,60),...(fileBytes===null?{}:{fileBytes})};
}

export function validateSunoMediaCandidate(candidate) {
  return mediaLocation(candidate)!==null;
}

export async function probeSunoMediaCandidates(candidates,{fetchImpl=globalThis.fetch,timeoutMs=DEFAULT_TIMEOUT_MS}={}) {
  const urls=[...new Set((Array.isArray(candidates)?candidates:[]).filter(validateSunoMediaCandidate))].slice(0,MAX_RESULTS);
  if(urls.length===0)return {status:'unknown',code:'SUNO_NO_APPROVED_MEDIA_CANDIDATE',checked:0,results:[]};
  const results=[];
  for(const candidate of urls) {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),Math.max(1000,Math.min(MAX_TIMEOUT_MS,Number(timeoutMs)||DEFAULT_TIMEOUT_MS)));
    try {
      let response;
      try {
        response=await fetchImpl(candidate,{method:'HEAD',redirect:'manual',signal:controller.signal,
          headers:{Accept:'audio/*, application/octet-stream'}});
      }catch {
        results.push(errorReport(controller.signal.aborted?'SUNO_MEDIA_TIMEOUT':'SUNO_MEDIA_NETWORK_FAILED',{method:'HEAD'}));
        continue;
      }
      // Never follow redirects to another host or issue a second request on HEAD failure.
      results.push(resultForResponse(response,'HEAD'));
      await response.body?.cancel().catch(()=>{});
    }finally{clearTimeout(timer);}
  }
  const hasHeaderCandidate=results.some(x=>x.code==='SUNO_MEDIA_HEADERS_ONLY');
  return {status:hasHeaderCandidate?'warning':'unknown',
    code:hasHeaderCandidate?'SUNO_MEDIA_HEADERS_ONLY':'SUNO_MEDIA_CANDIDATES_UNAVAILABLE',checked:results.length,results};
}
