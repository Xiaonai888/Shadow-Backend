import { shadowAiError } from '../shadowAiPolicy.js'
import { normalizeShadowQaSnapshot } from './shadowQaKnowledge.js'
import { reviewShadowQaSnapshot } from './shadowQaReview.js'

const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid Q&A management request',400)
const unavailable=()=>shadowAiError('SHADOW_AI_QA_UNAVAILABLE','Q&A knowledge is unavailable',503)
const conflict=()=>shadowAiError('SHADOW_AI_QA_CONFLICT','Knowledge changed. Refresh and review again.',409)
const versionOk=v=>Number.isInteger(v)&&v>=1&&v<=2147483647
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key))
const validAdmin=id=>typeof id==='string'&&id.trim().length>=1&&id.trim().length<=128
export function createShadowQaAdmin({db,invalidate}={}){
  if(typeof db?.rpc!=='function'||typeof invalidate!=='function')throw new TypeError('Q&A database and cache invalidator required')
  async function rpc(name,args){
    let result
    try{result=await db.rpc(name,args).abortSignal(AbortSignal.timeout(5000))}catch{throw unavailable()}
    if(!result||result.error||!Object.hasOwn(result,'data'))throw unavailable()
    return result.data
  }
  async function read(version=null){
    if(version!==null&&!versionOk(version))throw invalid()
    const data=await rpc('shadow_ai_qa_read_v1',{p_version:version})
    if(data===null&&version!==null)throw shadowAiError('SHADOW_AI_QA_NOT_FOUND','Knowledge version was not found',404)
    if(!versionOk(data?.version)||(version!==null&&data.version!==version))throw unavailable()
    let entries
    try{entries=normalizeShadowQaSnapshot(data.entries)}catch{throw unavailable()}
    return {version:data.version,entries,created_at:data.created_at??null,source_version:data.source_version??null}
  }
  function validateWrite(adminId,expected){
    if(!validAdmin(adminId)||!versionOk(expected)||expected===2147483647)throw invalid()
  }
  async function commit(adminId,expected,entries,source=null){
    validateWrite(adminId,expected)
    const normalized=normalizeShadowQaSnapshot(entries)
    let result
    try{result=await rpc('shadow_ai_qa_publish_v1',{p_expected_version:expected,p_entries:normalized,p_admin_id:adminId.trim(),p_source_version:source})}
    finally{invalidate()}
    if(result?.code==='SHADOW_AI_QA_CONFLICT')throw conflict()
    if(result?.code==='SHADOW_AI_QA_INVALID')throw invalid()
    if(result?.ok!==true||typeof result.changed!=='boolean'||result.version!==(result.changed?expected+1:expected))throw unavailable()
    return {version:result.version,changed:result.changed}
  }
  return Object.freeze({
    read,
    async preview(input){
      if(!exact(input,['expected_version','entries'])||!versionOk(input.expected_version))throw invalid()
      const entries=normalizeShadowQaSnapshot(input.entries)
      const current=await read()
      if(current.version!==input.expected_version)throw conflict()
      return {version:current.version,...reviewShadowQaSnapshot(current.entries,entries),published:false}
    },
    async publish(adminId,input){
      if(!exact(input,['expected_version','entries']))throw invalid()
      return commit(adminId,input.expected_version,input.entries)
    },
    async rollback(adminId,input){
      if(!exact(input,['expected_version','source_version'])||!versionOk(input.source_version)||input.source_version>=input.expected_version)throw invalid()
      validateWrite(adminId,input.expected_version)
      const previous=await read(input.source_version)
      return commit(adminId,input.expected_version,previous.entries,input.source_version)
    },
    async history({before=null,limit=20}={}){
      if((before!==null&&!versionOk(before))||!Number.isInteger(limit)||limit<1||limit>30)throw invalid()
      const data=await rpc('shadow_ai_qa_history_v1',{p_before:before,p_limit:limit})
      if(!Array.isArray(data?.versions)||data.versions.length>limit||typeof data.has_more!=='boolean')throw unavailable()
      const rows=data.versions
      if(rows.some((row,i)=>!versionOk(row?.version)||(before!==null&&row.version>=before)||(i>0&&row.version>=rows[i-1].version)||!Number.isInteger(row.entry_count)||row.entry_count<0||row.entry_count>500||typeof row.created_by!=='string'||row.created_by.length>128))throw unavailable()
      if(data.has_more?(rows.length!==limit||data.next_before!==rows.at(-1)?.version):data.next_before!==null)throw unavailable()
      return data
    },
  })
}
