import { normalizeShadowQaEvaluation, SHADOW_QA_EVAL_LIMIT } from './shadowQaEvaluation.js'
import { readShadowQaProtectedCases } from './shadowQaProtectedCases.js'
import { shadowAiError } from '../shadowAiPolicy.js'

const maxCases=SHADOW_QA_EVAL_LIMIT-readShadowQaProtectedCases().length
const maxBytes=131072
const version=v=>Number.isInteger(v)&&v>=1&&v<2147483647
const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid approved test dataset',400)
const unavailable=()=>shadowAiError('SHADOW_AI_QA_GATE_UNAVAILABLE','Approved regression dataset is unavailable',503)
const conflict=()=>shadowAiError('SHADOW_AI_QA_CONFLICT','Test dataset changed. Refresh and try again.',409)
export function normalizeShadowQaApprovedCases(cases){
  if(!Array.isArray(cases)||cases.length>maxCases||cases.some(row=>typeof row?.id!=='string'||row.id.startsWith('protected_')))throw invalid()
  if(!cases.length)return []
  const normalized=normalizeShadowQaEvaluation(cases)
  const rows=normalized.map(({id,scope,language,question,critical,expected_kind,accepted_answers,expected_live_topic})=>({id,scope,language,question,critical,expected_kind,...(expected_kind==='answer'?{accepted_answers}:expected_kind==='live'?{expected_live_topic}:{})}))
  if(Buffer.byteLength(JSON.stringify(rows),'utf8')>maxBytes)throw invalid()
  return rows
}
export function createShadowQaApprovedCasesStore({db}={}){
  if(typeof db?.rpc!=='function')throw new TypeError('Approved dataset database required')
  async function rpc(name,args){
    let result
    try{result=await db.rpc(name,args).abortSignal(AbortSignal.timeout(5000))}catch{throw unavailable()}
    if(!result||!Object.hasOwn(result,'data')||result.error)throw unavailable()
    return result.data
  }
  async function read(){
    const data=await rpc('shadow_ai_qa_approved_cases_read_v1',{})
    if(!version(data?.version))throw unavailable()
    try{return {version:data.version,cases:normalizeShadowQaApprovedCases(data.cases)}}catch{throw unavailable()}
  }
  return Object.freeze({read,async loadApprovedCases(){return (await read()).cases},async replace(adminId,input){
    if(typeof adminId!=='string'||!adminId.trim()||adminId.trim().length>128||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==2||!Object.hasOwn(input,'cases')||!version(input.expected_version)||input.expected_version>=2147483646)throw invalid()
    const cases=normalizeShadowQaApprovedCases(input.cases)
    const result=await rpc('shadow_ai_qa_approved_cases_publish_v1',{p_expected_version:input.expected_version,p_cases:cases,p_admin_id:adminId.trim()})
    if(result?.code==='SHADOW_AI_QA_CONFLICT')throw conflict()
    if(result?.code==='SHADOW_AI_QA_INVALID')throw invalid()
    if(result?.ok!==true||typeof result.changed!=='boolean'||result.version!==(result.changed?input.expected_version+1:input.expected_version))throw unavailable()
    return {version:result.version,changed:result.changed}
  }})
}
