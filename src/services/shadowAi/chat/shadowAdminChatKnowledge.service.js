import {answerChatLanguageIntent} from './shadowAdminChatLanguageIntent.js'
const scopes=['general','discover','support','reader','author','account','diamonds','pdf']
const basicKinds=new Set(['greeting','thanks'])
const followupKinds=new Set(['recommendation','summary','search','support','payment_support'])
export function createShadowAdminChatKnowledge({qaCache,skillEngine,academyRuntime,understand}={}){
  if(typeof qaCache?.getIndex!=='function'||typeof skillEngine?.respond!=='function'||typeof academyRuntime?.respond!=='function'||typeof academyRuntime?.previewKnowledge!=='function'||typeof understand!=='function')throw new TypeError('Existing Academy and Knowledge V2 dependencies required')
  return Object.freeze({
    async conversation({question,language,phase}){
      const input={message:question,language}
      let intent
      try{intent=understand(input).intent}catch{return null}
      if(phase==='protected')return intent==='preorder'?{kind:'live'}:null
      if(phase==='basic'){
        const languageAnswer=answerChatLanguageIntent(question,language)
        if(languageAnswer)return languageAnswer
        if(!basicKinds.has(intent))return null
        const reply=skillEngine.respond(input)
        return reply?.kind===intent&&reply.requires_existing_handler===false&&reply.language===language?{kind:'answer',text:reply.text}:null
      }
      if(phase!=='followup')return null
      if(intent==='preorder')return {kind:'live'}
      if(!followupKinds.has(intent))return null
      const reply=await academyRuntime.respond(input)
      if(reply?.requires_existing_handler===true)return {kind:'live'}
      return reply?.kind===intent&&reply.language===language?{kind:'unknown',text:reply.text}:null
    },
    async findKnowledge({mode,scope,language,question}){
      if(mode!=='full_knowledge'||!scopes.includes(scope)||question.length>240)return null
      const index=await qaCache.getIndex()
      if(!Number.isSafeInteger(index?.version)||index.version<1||typeof index.lookup!=='function')throw new TypeError('Invalid published knowledge index')
      const candidates=scope==='general'?scopes.filter(s=>s!=='general'):['general']
      const rows=candidates.map(s=>({scope:s,row:index.lookup({scope:s,language,question})})).filter(x=>x.row!=null)
      if(!rows.length)return null
      if(rows.some(({scope:s,row})=>row.scope!==s||row.language!==language||row.answer_kind!=='informational'||row.live_topic!==null||typeof row.answer!=='string'||!row.answer.trim()||row.answer.length>2000)||new Set(rows.map(x=>x.row.answer)).size!==1)return {status:'conflict',version:index.version}
      return {status:'answer',text:rows[0].row.answer,version:index.version}
    },
    async academyReference({mode,scope,language,question}){
      if(mode!=='full_knowledge'||scope!=='general'||understand({message:question,language}).intent!=='unknown')return null
      const result=await academyRuntime.previewKnowledge({message:question,language})
      return result?.status==='exact_answer'&&Array.isArray(result.sources)&&result.sources.length===1?result:null
    }
  })
}
