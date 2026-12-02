import {adminLlmEnabled} from './shadowAdminLlmTransport.service.js'
import {normalizeHybridModelReply,modelUnavailableReply} from './shadowAdminHybridReplyContract.js'
const protectedSources=new Set(['knowledge_scope_conflict','academy_protected_route','local_preorder_simulation','academy_reference'])
export function createShadowAdminHybridReply({localReply,llm,env=process.env}={}){
  if(typeof localReply!=='function'||typeof llm!=='function')throw new TypeError('Hybrid reply dependencies required')
  return async function reply(input,history=[],actor=null){
    const start=performance.now()
    const local=await localReply(input,history)
    if(actor?.role!=='owner'||typeof actor.admin_id!=='string'||!actor.admin_id.trim()||!adminLlmEnabled(env)||env.SHADOW_GEMINI_ENABLED!=='true'||env.SHADOW_GEMINI_FREE_PROJECT_CONFIRMED!=='true'||input?.settings?.mode!=='full_knowledge'||input.settings.scope==='preorder'||local?.kind!=='unknown'||protectedSources.has(local.source))return local
    let result
    try{result=await llm({actor,input,history,localReply:local})}catch{return modelUnavailableReply(local,input.settings.language)}
    if(result?.status==='ok'){
      const answer=normalizeHybridModelReply(result)
      if(answer)return {...answer,processing_ms:Math.max(0,Math.round(performance.now()-start))}
      return modelUnavailableReply(local,input.settings.language)
    }
    if(['unavailable','knowledge_unavailable'].includes(result?.status))return modelUnavailableReply(local,input.settings.language)
    return local
  }
}
