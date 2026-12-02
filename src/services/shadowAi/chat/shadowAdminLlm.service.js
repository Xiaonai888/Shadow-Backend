import {buildAdminLlmPrompt,parseAdminLlmResponse,isShareableChatText} from './shadowAdminLlmPrompt.js'
import {rankAdminLlmEvidence} from './shadowAdminLlmEvidence.js'
import {adminLlmEnabled} from './shadowAdminLlmTransport.service.js'
const allowedScopes=new Set(['general','discover','support','reader','author','account','diamonds','pdf'])
const protectedSource=new Set(['knowledge_scope_conflict','academy_protected_route','local_preorder_simulation','academy_reference'])
const labels={km:'ចម្លើយបង្កើតដោយ AI ផ្អែកលើឯកសារយោងដែលបាន Publish (មិនទាន់បានពិនិត្យ)៖',en:'AI-generated answer based on published references (not reviewed):',zh:'基于已发布资料生成的 AI 回答（未经审核）：',ja:'公開資料に基づくAI生成回答（未確認）：',ko:'게시된 자료 기반 AI 생성 답변 (미검토):'}
const validReason=code=>/^SHADOW_AI_GEMINI_[A-Z_]+$/u.test(code??'')?code:'SHADOW_AI_GEMINI_UNAVAILABLE'
export function createShadowAdminLlm({generate,readPublished,env=process.env}={}){
  if(typeof generate!=='function'||typeof readPublished!=='function')throw new TypeError('LLM dependencies required')
  return async function respond({actor,input,history=[],localReply}={}){
    if(actor?.role!=='owner'||typeof actor.admin_id!=='string'||!actor.admin_id.trim())return {status:'not_authorized'}
    if(!adminLlmEnabled(env)||env.SHADOW_GEMINI_ENABLED!=='true'||env.SHADOW_GEMINI_FREE_PROJECT_CONFIRMED!=='true')return {status:'disabled'}
    if(input?.settings?.mode!=='full_knowledge'||!allowedScopes.has(input.settings.scope)||localReply?.kind!=='unknown'||protectedSource.has(localReply.source))return {status:'not_eligible'}
    if(!isShareableChatText(input.text)||input.text.startsWith('/'))return {status:'private_or_invalid'}
    const start=performance.now()
    let snapshot
    try{snapshot=await readPublished();if(!Number.isSafeInteger(snapshot?.version)||snapshot.version<1||!Array.isArray(snapshot.entries)||snapshot.entries.length>500)throw new Error()}
    catch{return {status:'knowledge_unavailable'}}
    try{
      const evidence=rankAdminLlmEvidence({entries:snapshot.entries,question:input.text,language:input.settings.language,scope:input.settings.scope})
      const body=buildAdminLlmPrompt({input,history,evidence})
      const answer=parseAdminLlmResponse(await generate(body),evidence)
      const grounded=answer.kind==='grounded'
      return {status:'ok',answer:{text:grounded?`${labels[answer.language]}\n\n${answer.text}`:answer.text,language:answer.language,kind:grounded||answer.kind==='unknown'?'unknown':'answer',source:grounded?'gemini_grounded_draft':'gemini_generated',knowledge_version:grounded?snapshot.version:null,processing_ms:Math.max(0,Math.round(performance.now()-start))},citations:answer.citations,knowledge_published:false}
    }catch(e){return {status:'unavailable',code:validReason(e?.code)}}
  }
}
