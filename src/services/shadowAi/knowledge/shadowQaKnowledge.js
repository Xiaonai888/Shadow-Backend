import { cleanShadowText, shadowMatchKey } from '../local/shadowLocalText.js'
import { shadowAiError } from '../shadowAiPolicy.js'

export const SHADOW_QA_LIMITS = Object.freeze({ entries:500, bytes:524288, question:240, answer:2000, variants:5 })
export const SHADOW_QA_LANGUAGES = Object.freeze(['km','en','zh','ja','ko'])
export const SHADOW_QA_SCOPES = Object.freeze(['preorder','discover','support','reader','author','account','diamonds','pdf','general'])
export const SHADOW_QA_LIVE_TOPICS = Object.freeze(['books','price','stock','delivery','signature','schedule','requirements'])
const keys=['id','scope','language','question','variants','answer_kind','answer','live_topic']
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u
const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid Q&A knowledge',400)
const conflict=()=>shadowAiError('SHADOW_AI_QA_CONFLICT','Conflicting Q&A questions',409)
function text(value,max){
  const cleaned=cleanShadowText(value,max)
  if(!cleaned||!/[\p{L}\p{N}]/u.test(cleaned))throw invalid()
  return cleaned
}
export function shadowQaQuestionKey(value){
  return shadowMatchKey(text(value,SHADOW_QA_LIMITS.question)).replace(/[?？!！។.。]+$/u,'').trim()
}
export function normalizeShadowQaEntry(row){
  if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==keys.length||keys.some(k=>!Object.hasOwn(row,k)))throw invalid()
  if(typeof row.id!=='string'||!uuid.test(row.id)||!SHADOW_QA_SCOPES.includes(row.scope)||!SHADOW_QA_LANGUAGES.includes(row.language)||!Array.isArray(row.variants)||row.variants.length>SHADOW_QA_LIMITS.variants)throw invalid()
  const question=text(row.question,SHADOW_QA_LIMITS.question),primary=shadowQaQuestionKey(question)
  if(!primary)throw invalid()
  const seen=new Set([primary]),variants=[]
  for(const raw of row.variants){
    const variant=text(raw,SHADOW_QA_LIMITS.question),key=shadowQaQuestionKey(variant)
    if(!key)throw invalid()
    if(!seen.has(key)){seen.add(key);variants.push(variant)}
  }
  let answer=null,live_topic=null
  if(row.answer_kind==='informational'&&row.live_topic===null)answer=text(row.answer,SHADOW_QA_LIMITS.answer)
  else if(row.answer_kind==='live'&&row.scope==='preorder'&&row.answer===null&&SHADOW_QA_LIVE_TOPICS.includes(row.live_topic))live_topic=row.live_topic
  else throw invalid()
  return {id:row.id,scope:row.scope,language:row.language,question,variants,answer_kind:row.answer_kind,answer,live_topic}
}
export function shadowQaScopedKey(scope,language,question){
  if(!SHADOW_QA_SCOPES.includes(scope)||!SHADOW_QA_LANGUAGES.includes(language))throw invalid()
  return JSON.stringify([scope,language,shadowQaQuestionKey(question)])
}
export function shadowQaEntryKeys(entry){return [entry.question,...entry.variants].map(q=>shadowQaScopedKey(entry.scope,entry.language,q))}
export function normalizeShadowQaSnapshot(rows){
  if(!Array.isArray(rows)||rows.length>SHADOW_QA_LIMITS.entries)throw invalid()
  const entries=[],ids=new Set(),questions=new Set()
  for(const raw of rows){
    const row=normalizeShadowQaEntry(raw)
    if(ids.has(row.id))throw conflict()
    ids.add(row.id)
    for(const key of shadowQaEntryKeys(row)){
      if(questions.has(key))throw conflict()
      questions.add(key)
    }
    entries.push(row)
  }
  if(Buffer.byteLength(JSON.stringify(entries),'utf8')>SHADOW_QA_LIMITS.bytes)throw invalid()
  return entries
}
export function sameShadowQaAnswer(a,b){return a.answer_kind===b.answer_kind&&a.answer===b.answer&&a.live_topic===b.live_topic}
