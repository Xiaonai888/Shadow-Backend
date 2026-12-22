import {createKnowledgeMetadataCache} from './shadowKnowledgeMetadataCache.js'
import {knowledgeWordMetadataView} from './shadowKnowledgeMetadataView.js'
import {createKnowledgeWorkGuard} from './shadowKnowledgeWorkGuard.js'
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const invalid=()=>Object.assign(new Error('Invalid metadata request'),{code:'SHADOW_AI_KNOWLEDGE_WORD_INVALID',statusCode:400})
function mapError(e){if(e?.code==='SHADOW_AI_QA_BUSY'||(!e?.code&&[409,429].includes(e?.statusCode)))return Object.assign(new Error('Knowledge metadata busy or changed'),{code:'SHADOW_AI_KNOWLEDGE_WORD_'+(e.statusCode===409?'CHANGED':'BUSY'),statusCode:e.statusCode});return e}
export function createKnowledgeFileRuntime({files,cache=createKnowledgeMetadataCache(),guard=createKnowledgeWorkGuard()}={}){
 if(!['list','prepare','finalize','remove','download'].every(k=>typeof files?.[k]==='function'))throw new TypeError('File service required')
 let writes=0
 async function mutate(task){writes++;cache.clear();try{return await task()}finally{cache.clear();writes--}}
 return Object.freeze({
 async list(actor,id,query={}){
 if(typeof actor!=='string'||!actor.trim()||actor.trim().length>128||typeof id!=='string'||!uuid.test(id)||!query||typeof query!=='object'||Array.isArray(query)||Object.keys(query).some(k=>!['page','limit'].includes(k)))throw invalid()
 const parse=(v,d,max)=>{if(v===undefined)return d;if(typeof v!=='string'||!/^[1-9]\d{0,3}$/.test(v)||Number(v)>max)throw invalid();return Number(v)}
 actor=actor.trim()
 const page=parse(query.page,1,1000),limit=parse(query.limit,30,100)
 const load=async()=>knowledgeWordMetadataView(await files.list(actor,id,query))
 try{return await (writes?load():cache.read({actor,resource:id.toLowerCase(),page,limit},load))}catch(e){throw mapError(e)}
 },
 prepare:(...args)=>mutate(()=>files.prepare(...args)),
 finalize:async(...args)=>{try{return await guard.run(()=>mutate(()=>files.finalize(...args)))}catch(e){throw mapError(e)}},
 remove:(...args)=>mutate(()=>files.remove(...args)),
 download:(...args)=>files.download(...args),
 invalidate:()=>cache.clear(),
 })
}
