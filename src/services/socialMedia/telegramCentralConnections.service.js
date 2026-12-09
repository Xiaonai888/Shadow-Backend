const languages=new Set(['km','en','zh','ko','ja'])
const kinds=new Set(['channel','group'])
const chatId=v=>typeof v==='string'&&/^-[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v))
const username=v=>typeof v==='string'&&/^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(v)
const title=v=>typeof v==='string'&&v.trim().length>0&&Array.from(v.trim()).length<=200
const timestamp=v=>v===null||(typeof v==='string'&&Number.isFinite(Date.parse(v)))
export class TelegramCentralConnectionError extends Error{
  constructor(code,status=400){super(code);this.code=code;this.status=status}
}
const fail=(code,status)=>{throw new TelegramCentralConnectionError(code,status)}
const botIdentityErrors=new Set(['TELEGRAM_DESTINATION_BOT_NOT_CONFIGURED','TELEGRAM_DESTINATION_BOT_INVALID','EVENT_BOT_DISABLED'])
const botErrorCodes=new Set([...botIdentityErrors,'TELEGRAM_DESTINATION_VERIFY_UNAVAILABLE','TELEGRAM_DESTINATION_VERIFY_REJECTED','TELEGRAM_DESTINATION_CHAT_UNSUPPORTED','TELEGRAM_DESTINATION_BOT_PERMISSION_REQUIRED','EVENT_DESTINATION_UNAVAILABLE','EVENT_DESTINATION_NOT_VERIFIED','EVENT_DESTINATION_WRONG_TYPE','EVENT_DESTINATION_PERMISSION','EVENT_DESTINATION_INVALID'])
function validateList(value){
  if(!Array.isArray(value?.items))fail('TELEGRAM_CONNECTION_RESPONSE_INVALID',503)
  const keys=new Set()
  const items=value.items.map(row=>{
    if(!languages.has(row?.language)||!chatId(row.chat_id)||(row.kind!==null&&!kinds.has(row.kind))||
      (row.title!==null&&!title(row.title))||
      !['registered','promotion_assigned','promotion_enabled','event_assigned','event_enabled'].every(k=>typeof row[k]==='boolean')||
      !timestamp(row.promotion_verified_at)||!timestamp(row.event_verified_at)||
      (row.promotion_enabled&&!row.promotion_assigned)||(row.event_enabled&&!row.event_assigned)||
      (!row.registered&&!row.promotion_assigned&&!row.event_assigned))fail('TELEGRAM_CONNECTION_RESPONSE_INVALID',503)
    const key=`${row.language}:${row.chat_id}`
    if(keys.has(key))fail('TELEGRAM_CONNECTION_RESPONSE_INVALID',503)
    keys.add(key)
    const {language,chat_id,kind,title:displayTitle,registered,promotion_assigned,promotion_enabled,event_assigned,event_enabled,promotion_verified_at,event_verified_at}=row
    return {language,chat_id,kind,title:displayTitle,registered,promotion_assigned,promotion_enabled,event_assigned,event_enabled,promotion_verified_at,event_verified_at}
  })
  return {items}
}

// Inject existing Telegram parsers/verifiers at the API assembly boundary.
// A verifier returns {chatId,kind,title} or rejects; no token is returned to the UI.
export function createTelegramCentralConnections({db,parseDestination,verifyPromotion,verifyEvent}={}){
  if(typeof db?.rpc!=='function'||![parseDestination,verifyPromotion,verifyEvent].every(fn=>typeof fn==='function'))throw new TypeError('TELEGRAM_CONNECTION_DEPENDENCIES')
  async function rpc(name,args){
    let result
    try{result=await db.rpc(name,args)}catch{fail('TELEGRAM_CONNECTION_DATABASE_FAILED',503)}
    if(result?.error)fail('TELEGRAM_CONNECTION_DATABASE_FAILED',503)
    return validateList(result?.data)
  }
  function parse(value){
    if(typeof value!=='string'||value.length>512)fail('TELEGRAM_CONNECTION_INPUT_INVALID')
    if(!value.trim())return null
    let parsed
    try{parsed=parseDestination(value)}catch{fail('TELEGRAM_CONNECTION_INPUT_INVALID')}
    if(!chatId(parsed)&&!username(parsed))fail('TELEGRAM_CONNECTION_INPUT_INVALID')
    return parsed
  }
  async function verify(language,kind,input,observeBots){
    const request={language,kind,chat:input}
    const results=await Promise.allSettled([
      Promise.resolve().then(()=>verifyPromotion({...request})),
      Promise.resolve().then(()=>verifyEvent({...request}))
    ])
    const verified=results.map(result=>{
      if(result.status==='rejected'||result.value==null)return null
      const value=result.value
      if(!chatId(value.chatId)||!kinds.has(value.kind)||!title(value.title))fail('TELEGRAM_CONNECTION_VERIFY_INVALID',502)
      if(value.kind!==kind||(chatId(input)&&input!==value.chatId))fail('TELEGRAM_CONNECTION_CHAT_MISMATCH',422)
      return value
    })
    observeBots?.(verified,results)
    const [promotion,event]=verified
    if(!promotion&&!event)fail('TELEGRAM_CONNECTION_VERIFY_FAILED',422)
    if(promotion&&event&&promotion.chatId!==event.chatId)fail('TELEGRAM_CONNECTION_CHAT_MISMATCH',422)
    const chosen=promotion||event
    return {chat_id:chosen.chatId,kind,title:chosen.title.trim(),promotion_verified:!!promotion,event_verified:!!event}
  }
  return Object.freeze({
    list(){return rpc('telegram_connections_list_v1',{})},
    async register(language,body,{observeStage=null}={}){
      // Request-scoped summaries only; no bot token, chat ID, URL or raw error.
      const emit=(stage,status,source,started,errorCode,httpStatus)=>{
        try{observeStage?.({stage,status,source,durationMs:Math.max(0,Math.round(performance.now()-started)),errorCode,httpStatus})}catch{}
      }
      let inputs
      const inputStarted=performance.now()
      try{
        if(!languages.has(language)||!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!kinds.has(k)))fail('TELEGRAM_CONNECTION_INPUT_INVALID')
        inputs=[...kinds].filter(kind=>Object.hasOwn(body,kind)).map(kind=>({kind,input:parse(body[kind])})).filter(x=>x.input!==null)
        if(!inputs.length)fail('TELEGRAM_CONNECTION_INPUT_INVALID')
        if(inputs.length===2&&inputs[0].input.toLowerCase()===inputs[1].input.toLowerCase())fail('TELEGRAM_CONNECTION_DUPLICATE')
      }catch(error){
        emit('verify_destination','failed','admin',inputStarted,error instanceof TelegramCentralConnectionError?error.code:undefined,error instanceof TelegramCentralConnectionError?error.status:undefined)
        throw error
      }
      const rows=[], started=performance.now()
      let verifiedCount=0,botChecks=0
      const failures=[]
      function observeBots(verified,results){
        botChecks+=results.length
        verifiedCount+=verified.filter(Boolean).length
        for(const result of results){
          if(result.status==='rejected'){
            const code=result.reason?.code
            // Only known stable codes from existing server-side verifiers.
            failures.push(botErrorCodes.has(code)?code:null)
          }else if(result.value==null)failures.push(null)
        }
      }
      function reportBots(){
        const exact=failures.length&&failures.every(x=>x===failures[0])?failures[0]:null
        if(verifiedCount>0){
          const all=verifiedCount===inputs.length*2
          emit('verify_bot',all?'success':'partial','provider',started,all?undefined:exact||'TELEGRAM_CONNECTION_VERIFY_PARTIAL')
        }else if(botChecks>0&&failures.length===botChecks&&failures.every(code=>botIdentityErrors.has(code))){
          emit('verify_bot','failed','provider',started,exact||'TELEGRAM_CONNECTION_BOT_VERIFY_FAILED')
        }
        // No bot result is inferred when failures were destination/network errors.
      }
      try{
        for(const {kind,input} of inputs)rows.push(await verify(language,kind,input,observeBots))
        if(new Set(rows.map(x=>x.chat_id)).size!==rows.length)fail('TELEGRAM_CONNECTION_DUPLICATE')
      }catch(error){
        reportBots()
        const exact=failures.length&&failures.every(x=>x===failures[0])?failures[0]:null
        const code=error instanceof TelegramCentralConnectionError?error.code:undefined
        emit('verify_destination','failed','provider',started,code==='TELEGRAM_CONNECTION_VERIFY_FAILED'&&exact?exact:code)
        throw error
      }
      reportBots()
      const partial=rows.some(row=>!row.promotion_verified||!row.event_verified)
      emit('verify_destination',partial?'partial':'success','provider',started,partial?'TELEGRAM_CONNECTION_VERIFY_PARTIAL':undefined)
      // One atomic RPC. No change to existing Event or Promotion settings.
      const saveStarted=performance.now()
      try{
        const result=await rpc('telegram_connections_register_v1',{p_language:language,p_rows:rows})
        if(rows.some(row=>!result.items.some(item=>item.language===language&&item.chat_id===row.chat_id&&item.registered&&item.kind===row.kind)))fail('TELEGRAM_CONNECTION_SAVE_NOT_CONFIRMED',503)
        emit('save_connections','success','database',saveStarted)
        return result
      }catch(error){
        emit('save_connections','failed','database',saveStarted,error instanceof TelegramCentralConnectionError?error.code:undefined,error instanceof TelegramCentralConnectionError?error.status:undefined)
        throw error
      }
    }
  })
}
