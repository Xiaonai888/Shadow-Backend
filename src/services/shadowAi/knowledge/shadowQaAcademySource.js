import { createHash } from 'node:crypto'
import { normalizeShadowQaEntry, shadowQaQuestionKey, SHADOW_QA_SCOPES, SHADOW_QA_LANGUAGES } from './shadowQaKnowledge.js'
import { shadowAiError } from '../shadowAiPolicy.js'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid Academy knowledge selection',400)
const stale=()=>shadowAiError('SHADOW_AI_QA_CONFLICT','Academy source changed. Refresh and review again.',409)
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
function stableId(value){
  const hex=digest(value)
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-8${hex.slice(13,16)}-a${hex.slice(17,20)}-${hex.slice(20,32)}`
}
export function normalizeShadowQaSourceSelection(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['source_id','source_version','scope','language','chunk_no','question'].includes(k))||typeof input.source_id!=='string'||!uuid.test(input.source_id)||!Number.isInteger(input.source_version)||input.source_version<1||input.source_version>2147483647||!SHADOW_QA_SCOPES.includes(input.scope)||!SHADOW_QA_LANGUAGES.includes(input.language))throw invalid()
  if(input.chunk_no!==undefined&&(!Number.isInteger(input.chunk_no)||input.chunk_no<1||input.chunk_no>64))throw invalid()
  if(input.question!==undefined)shadowQaQuestionKey(input.question)
  return {...input,source_id:input.source_id.toLowerCase()}
}
export function prepareShadowQaAcademySource(source,input){
  const selection=normalizeShadowQaSourceSelection(input)
  if(!source||typeof source.id!=='string'||source.id.toLowerCase()!==selection.source_id||source.version!==selection.source_version||source.current_version!==selection.source_version||source.deleted!==false)throw stale()
  if(!['qa','document'].includes(source.kind)||!Array.isArray(source.chunks)||source.chunks.length<1||source.chunks.length>64||source.chunks.some(chunk=>typeof chunk!=='string'||!chunk.trim()||[...chunk].length>1600)||Buffer.byteLength(JSON.stringify(source.chunks),'utf8')>200000)throw invalid()
  if(source.language!==selection.language&&source.language!=='multi')throw invalid()
  let question,answer,chunkNo=null
  if(source.kind==='qa'){
    if(selection.chunk_no!==undefined||selection.question!==undefined||typeof source.question!=='string')throw invalid()
    question=source.question
    answer=source.chunks.join('\n\n')
  }else{
    if(source.question!==null||!selection.chunk_no||selection.chunk_no>source.chunks.length||typeof selection.question!=='string')throw invalid()
    question=selection.question;chunkNo=selection.chunk_no;answer=source.chunks[chunkNo-1]
  }
  const id=stableId(['academy',selection.source_id,selection.scope,selection.language,source.kind,chunkNo,source.kind==='document'?shadowQaQuestionKey(question):null])
  const entry=normalizeShadowQaEntry({id,scope:selection.scope,language:selection.language,question,variants:[],answer_kind:'informational',answer,live_topic:null})
  const provenance={source_type:'academy',source_id:selection.source_id,source_version:selection.source_version,source_kind:source.kind,chunk_no:chunkNo,content_sha256:digest([source.kind,source.language,source.question,source.chunks])}
  return {entry,provenance,review_required:true}
}
