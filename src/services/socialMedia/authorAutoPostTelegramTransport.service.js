const methods=new Set(['getMe','getChat','getChatMember','sendMessage','sendPhoto','sendMediaGroup'])
export const telegramTokenValid=v=>typeof v==='string'&&/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(v)
export const telegramChatValid=v=>typeof v==='string'&&/^-[1-9]\d{0,19}$/.test(v)
export function authorTelegramError(code,definite=true){return Object.assign(new Error(code),{code,definite})}
export function createAuthorTelegramTransport({fetchImpl=globalThis.fetch}={}){
 if(typeof fetchImpl!=='function')throw new TypeError('AUTHOR_AUTO_POST_TELEGRAM_FETCH_REQUIRED')
 return async function request({token,method,body={}}={}){
  if(!telegramTokenValid(token)||!methods.has(method)||!body||typeof body!=='object'||Array.isArray(body))throw authorTelegramError('AUTHOR_AUTO_POST_TELEGRAM_INPUT_INVALID')
  const sending=method.startsWith('send')
  let response,data
  try{
   response=await fetchImpl(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)})
   data=await response.json()
  }catch{throw authorTelegramError('AUTHOR_AUTO_POST_TELEGRAM_RESPONSE_UNKNOWN',!sending)}
  if(!response.ok||data?.ok!==true){
   const status=response.status
   const definitive=!sending||(data?.ok===false&&[400,401,403,404,429].includes(status)&&data.error_code===status)
   const code=status===429?'AUTHOR_AUTO_POST_TELEGRAM_RATE_LIMIT':status===401||status===403?'AUTHOR_AUTO_POST_TELEGRAM_ACCESS_DENIED':definitive?'AUTHOR_AUTO_POST_TELEGRAM_REJECTED':'AUTHOR_AUTO_POST_TELEGRAM_RESPONSE_UNKNOWN'
   throw authorTelegramError(code,definitive)
  }
  if(data.result==null)throw authorTelegramError('AUTHOR_AUTO_POST_TELEGRAM_RESPONSE_UNKNOWN',!sending)
  return data.result
 }
}
