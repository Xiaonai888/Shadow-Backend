const endpoints=Object.freeze({photo:'/v2/post/publish/content/init/',video:'/v2/post/publish/inbox/video/init/',status:'/v2/post/publish/status/fetch/'})
const tokenValid=v=>typeof v==='string'&&/^[\x21-\x7e]{1,8192}$/.test(v)
const safeId=v=>typeof v==='string'&&/^[A-Za-z0-9_.~-]{1,64}$/.test(v)
const safeCode=v=>typeof v==='string'&&/^[a-zA-Z0-9_]{1,100}$/.test(v)?v:null
export class TikTokPostingError extends Error {
  constructor(code,{providerCode=null,logId=null,status=null,uncertain=false}={}){super(code);this.code=code;this.providerCode=providerCode;this.logId=logId;this.status=status;this.uncertain=uncertain}
}
async function read(response){
  if(!response?.body?.getReader)throw Error()
  const reader=response.body.getReader(),chunks=[];let n=0
  try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>65536){await reader.cancel();throw Error()}chunks.push(Buffer.from(value))}return JSON.parse(Buffer.concat(chunks).toString('utf8'))}finally{reader.releaseLock()}
}
export function createTikTokPostingTransport({fetchImpl=globalThis.fetch}={}) {
  if(typeof fetchImpl!=='function')throw TypeError('SOCIAL_TIKTOK_FETCH_REQUIRED')
  return async function request(operation,token,body){
    if(!Object.hasOwn(endpoints,operation)||!tokenValid(token))throw new TikTokPostingError('SOCIAL_TIKTOK_POST_REQUEST_INVALID')
    const mutation=operation!=='status'
    if(operation==='photo'&&(body?.post_mode!=='MEDIA_UPLOAD'||body.media_type!=='PHOTO'||body.source_info?.source!=='PULL_FROM_URL')||operation==='video'&&body?.source_info?.source!=='PULL_FROM_URL'||operation==='status'&&!safeId(body?.publish_id))throw new TikTokPostingError('SOCIAL_TIKTOK_POST_REQUEST_INVALID')
    let response,data
    try{response=await fetchImpl('https://open.tiktokapis.com'+endpoints[operation],{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json; charset=UTF-8',Accept:'application/json'},body:JSON.stringify(body),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});data=await read(response)}catch{throw new TikTokPostingError('SOCIAL_TIKTOK_POST_RESPONSE_UNKNOWN',{uncertain:mutation})}
    const providerCode=safeCode(data?.error?.code),logId=safeId(data?.error?.log_id)?data.error.log_id:null,status=response.status
    if(!response.ok||providerCode!=='ok')throw new TikTokPostingError('SOCIAL_TIKTOK_POST_REJECTED',{providerCode,logId,status,uncertain:mutation&&(status>=500||status===408||!providerCode||providerCode==='internal_error')})
    if(!data.data||typeof data.data!=='object'||Array.isArray(data.data))throw new TikTokPostingError('SOCIAL_TIKTOK_POST_RESPONSE_UNKNOWN',{logId,uncertain:mutation})
    return {data:data.data,logId}
  }
}
