import {adminId,uuid,sendInput,chatError} from './shadowAdminChatInput.js'
export function createShadowAdminChatSend({store,reply,maxConcurrent=2}={}){
  if(typeof store?.context!=='function'||typeof store?.append!=='function'||typeof reply!=='function'||!Number.isInteger(maxConcurrent)||maxConcurrent<1)throw new TypeError('Chat send dependencies required')
  const active=new Set()
  return async function send(actor,chatId,raw,authenticatedAdmin=null){
    const owner=adminId(actor),id=uuid(chatId),input=sendInput(raw)
    let identity=null
    if(authenticatedAdmin!==null){
      if(authenticatedAdmin?.admin_id!==owner||!['owner','admin','staff'].includes(authenticatedAdmin.role))throw chatError('ADMIN_REQUIRED','Authenticated admin identity required.',403)
      identity=Object.freeze({admin_id:owner,role:authenticatedAdmin.role})
    }
    if(input.text.startsWith('/'))throw chatError('COMMAND_UNAVAILABLE','Chat commands are not enabled.',400)
    if(active.has(owner)||active.size>=maxConcurrent)throw chatError('BUSY','AI is busy. Try again.',429)
    active.add(owner)
    try{
      const context=await store.context(owner,id,input.client_request_id)
      if(context.existing.length){
        const [user,assistant]=context.existing
        if(context.existing.length!==2||user.role!=='user'||assistant.role!=='assistant'||user.text!==input.text||user.scope!==input.settings.scope||user.language!==input.settings.language)throw chatError('CONFLICT','Request ID already used.',409)
        return {chat:context.chat,messages:context.existing,test_only:true}
      }
      const answer=await reply(input,context.messages,identity)
      return await store.append(owner,id,input,context.lastSeq,answer)
    }finally{active.delete(owner)}
  }
}
