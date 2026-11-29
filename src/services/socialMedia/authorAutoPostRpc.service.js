const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const states={invalid:400,not_found:404,disabled:403,suspended:403,premium_required:403,conflict:409,stale_settings:409,insufficient_credit:409,insufficient_diamonds:409,price_changed:409}
export const autoPostError=(suffix,status=400)=>Object.assign(new Error(`AUTHOR_AUTO_POST_${suffix}`),{code:`AUTHOR_AUTO_POST_${suffix}`,status})
export const autoPostId=(value,status=400)=>{
 if(typeof value!=='string'||!uuidPattern.test(value))throw autoPostError(status===401?'UNAUTHORIZED':'INVALID',status)
 return value.toLowerCase()
}
export function autoPostPage(value=1){
 const n=typeof value==='string'&&/^\d{1,6}$/.test(value)?Number(value):value
 if(!Number.isSafeInteger(n)||n<1||n>100000)throw autoPostError('INVALID_PAGE')
 return n
}
export function autoPostChoice(value,allowed){
 if(!allowed.includes(value))throw autoPostError('INVALID_FILTER')
 return value
}
export function createAuthorAutoPostRpc(db){
 if(typeof db?.rpc!=='function')throw new TypeError('AUTHOR_AUTO_POST_DB_REQUIRED')
 async function call(name,args){
  let result
  try{result=await db.rpc(name,args)}catch{throw autoPostError('DATABASE_ERROR',503)}
  if(result?.error||!result?.data||typeof result.data.state!=='string')throw autoPostError('DATABASE_ERROR',503)
  const data=result.data
  if(data.state!=='ok')throw autoPostError(Object.hasOwn(states,data.state)?data.state.toUpperCase():'DATABASE_ERROR',Object.hasOwn(states,data.state)?states[data.state]:503)
  return data
 }
 async function paged(name,args){
  const data=await call(name,args)
  if(data.page!==args.p_page||data.page_size!==10||!Number.isSafeInteger(data.total)||data.total<0||!Array.isArray(data.items)||data.items.length>10||data.items.length>data.total)throw autoPostError('RESPONSE_INVALID',503)
  return data
 }
 return {call,paged}
}
