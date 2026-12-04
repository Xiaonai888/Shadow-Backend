// Uses only the existing receipt notice queue. No direct table grants or payment writes.
const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const fail=(code,statusCode)=>Object.assign(new Error(code),{code,statusCode})
const id=v=>{if(typeof v!=='string'||!UUID.test(v))throw fail('RECEIPT_INVALID_ID',400);return v.toLowerCase()}
export function createReceiptUnread({db}={}) {
  if(typeof db?.rpc!=='function')throw new TypeError('Database required')
  async function rpc(name,args){
    const {data,error}=await db.rpc(name,args).abortSignal(AbortSignal.timeout(5000))
    if(error)throw error.message==='RECEIPT_NOT_FOUND'?fail('RECEIPT_NOT_FOUND',404):fail('RECEIPT_NOTICE_UNAVAILABLE',503)
    return data
  }
  async function count(actor,chat){
    const n=await rpc('shadow_receipt_notice_unread_count_v1',{p_actor:id(actor),p_chat:id(chat)})
    if(!Number.isSafeInteger(n)||n<0)throw fail('RECEIPT_NOTICE_INVALID_RESPONSE',503)
    return n
  }
  async function markSeen(actor,chat,submission){
    const changed=await rpc('shadow_receipt_notice_seen_v1',{p_actor:id(actor),p_chat:id(chat),p_submission:id(submission)})
    if(typeof changed!=='boolean')throw fail('RECEIPT_NOTICE_INVALID_RESPONSE',503)
    return {changed}
  }
  // Optional badge never breaks receipt history if a notice migration is unavailable.
  async function appendCount(result,actor,chat){
    try{return {...result,unreadCount:await count(actor,chat)}}
    catch{return {...result,unreadCount:null}}
  }
  return {count,markSeen,appendCount}
}
