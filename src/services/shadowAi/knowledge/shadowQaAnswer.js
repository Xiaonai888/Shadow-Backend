import { cleanShadowText } from '../local/shadowLocalText.js'
import { shadowAiError } from '../shadowAiPolicy.js'
import { shadowQaQuestionKey, SHADOW_QA_SCOPES, SHADOW_QA_LANGUAGES, SHADOW_QA_LIVE_TOPICS } from './shadowQaKnowledge.js'

const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid Q&A test question',400)
const unavailable=()=>shadowAiError('SHADOW_AI_QA_UNAVAILABLE','Invalid local answer contract',503)
export function normalizeShadowQaQuestion(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==3||!SHADOW_QA_SCOPES.includes(input.scope)||!SHADOW_QA_LANGUAGES.includes(input.language)||typeof input.question!=='string'||!shadowQaQuestionKey(input.question))throw invalid()
  return {scope:input.scope,language:input.language,question:cleanShadowText(input.question,240)}
}
export function normalizeShadowQaLocalAnswer(value,scope){
  if(!value||!['answer','live','unknown','blocked'].includes(value.kind)||typeof value.allow_knowledge!=='boolean')throw unavailable()
  const {kind}=value
  if(kind==='answer'){
    if(typeof value.answer!=='string'||!value.answer.trim()||value.answer.length>2000||value.allow_knowledge||value.live_topic!=null)throw unavailable()
    return {kind,answer:cleanShadowText(value.answer,2000),live_topic:null,allow_knowledge:false}
  }
  if(kind==='live'){
    if(scope!=='preorder'||!SHADOW_QA_LIVE_TOPICS.includes(value.live_topic)||value.allow_knowledge||value.answer!=null)throw unavailable()
    return {kind,answer:null,live_topic:value.live_topic,allow_knowledge:false}
  }
  if(value.answer!=null||value.live_topic!=null||kind==='blocked'&&value.allow_knowledge)throw unavailable()
  return {kind,answer:null,live_topic:null,allow_knowledge:value.allow_knowledge}
}
export async function resolveShadowQaAnswer({input,localAnswer,getIndex}={}){
  const query=normalizeShadowQaQuestion(input)
  if(typeof localAnswer!=='function'||getIndex!==undefined&&typeof getIndex!=='function')throw new TypeError('Invalid answer dependencies')
  const local=normalizeShadowQaLocalAnswer(await localAnswer(query),query.scope)
  const {allow_knowledge,...result}=local
  const fallback={...result,source:'local_rules',knowledge_version:null,knowledge_id:null}
  if(!allow_knowledge||getIndex===undefined)return fallback
  const index=await getIndex()
  if(!Number.isSafeInteger(index?.version)||index.version<1||typeof index.lookup!=='function')throw unavailable()
  const row=index.lookup(query)
  if(!row)return {...fallback,knowledge_version:index.version}
  if(row.answer_kind==='live')return {kind:'live',answer:null,live_topic:row.live_topic,source:'knowledge_live_route',knowledge_version:index.version,knowledge_id:row.id}
  return {kind:'answer',answer:row.answer,live_topic:null,source:'knowledge_exact',knowledge_version:index.version,knowledge_id:row.id}
}
