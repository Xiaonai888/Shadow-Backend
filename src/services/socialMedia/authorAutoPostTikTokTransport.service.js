const endpoints={upload:'/v2/post/publish/content/init/',status:'/v2/post/publish/status/fetch/'}
export const tikTokError=(code,definite=true)=>Object.assign(new Error(code),{code,definite})
export const tikTokPublishId=v=>typeof v==='string'&&/^[A-Za-z0-9_.~:-]{1,128}$/.test(v)
export function createAuthorTikTokTransport({fetchImpl=globalThis.fetch}={}){
 if(typeof fetchImpl!=='function')throw new TypeError('AUTHOR_AUTO_POST_TIKTOK_FETCH_REQUIRED')
 return async function request({operation,token,body}={}){
  if(!Object.hasOwn(endpoints,operation)||typeof token!=='string'||!token||token.length>16384||/\s/.test(token)||!body||typeof body!=='object'||Array.isArray(body))throw tikTokError('AUTHOR_AUTO_POST_TIKTOK_INPUT_INVALID')
  let response,data
  try{response=await fetchImpl(`https://open.tiktokapis.com${endpoints[operation]}`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json; charset=UTF-8'},body:JSON.stringify(body),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});data=await response.json()}catch{throw tikTokError('AUTHOR_AUTO_POST_TIKTOK_RESPONSE_UNKNOWN',operation!=='upload')}
  if(!response.ok||data?.error?.code!=='ok'){
   const status=response.status,provider=data?.error?.code
   const definitive=operation!=='upload'||(typeof provider==='string'&&provider!=='ok'&&[400,401,403,429].includes(status))
   throw tikTokError(status===429?'AUTHOR_AUTO_POST_TIKTOK_RATE_LIMIT':status===401||status===403?'AUTHOR_AUTO_POST_TIKTOK_ACCESS_DENIED':definitive?'AUTHOR_AUTO_POST_TIKTOK_REJECTED':'AUTHOR_AUTO_POST_TIKTOK_RESPONSE_UNKNOWN',definitive)
  }
  if(!data.data||typeof data.data!=='object')throw tikTokError('AUTHOR_AUTO_POST_TIKTOK_RESPONSE_UNKNOWN',operation!=='upload')
  return data.data
 }
}
