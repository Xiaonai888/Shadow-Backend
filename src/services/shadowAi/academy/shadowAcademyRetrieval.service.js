import { ACADEMY_CATEGORIES, ACADEMY_LANGUAGES } from './shadowAcademyKnowledgeInput.js'

const invalid=()=>Object.assign(new Error('Invalid Academy search'),{code:'SHADOW_AI_ACADEMY_INVALID',statusCode:400})
const unavailable=()=>Object.assign(new Error('Academy search unavailable'),{code:'SHADOW_AI_ACADEMY_UNAVAILABLE',statusCode:503})
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const unsafe=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const bounded=(v,max)=>typeof v==='string'&&[...v].length>=1&&[...v].length<=max

export function normalizeAcademySearch(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['query','language','category','limit'].includes(k)))throw invalid()
  const {query,language,category=null,limit=5}=input
  if(typeof query!=='string'||Buffer.byteLength(query,'utf8')>640||unsafe.test(query)||!ACADEMY_LANGUAGES.includes(language)||(category!==null&&!ACADEMY_CATEGORIES.includes(category))||!Number.isInteger(limit)||limit<1||limit>8)throw invalid()
  const text=query.normalize('NFC').trim().replace(/\s+/gu,' ')
  if([...text].length<3||[...text].length>160||!/[\p{L}\p{N}]/u.test(text))throw invalid()
  return {p_query:text,p_language:language,p_category:category,p_limit:limit}
}

function validRow(r,args){
  return r&&typeof r.source_id==='string'&&uuid.test(r.source_id)&&Number.isInteger(r.version)&&r.version>=1&&Number.isInteger(r.chunk_no)&&r.chunk_no>=1&&r.chunk_no<=64&&ACADEMY_CATEGORIES.includes(r.category)&&(args.p_category===null||args.p_category===r.category)&&ACADEMY_LANGUAGES.includes(r.language)&&(args.p_language==='multi'||r.language===args.p_language||r.language==='multi')&&['document','qa'].includes(r.kind)&&bounded(r.title,200)&&(r.kind==='qa'?bounded(r.question,1000):r.question===null)&&bounded(r.body,1600)&&typeof r.exact_question==='boolean'&&typeof r.score==='number'&&Number.isFinite(r.score)&&r.score>=0.35&&r.score<=1
}

export function createShadowAcademyRetrieval({db}={}){
  if(typeof db?.rpc!=='function')throw new TypeError('Academy database required')
  return Object.freeze({async search(input){
    const args=normalizeAcademySearch(input)
    let result
    try{result=await db.rpc('shadow_ai_academy_search_v1',args).abortSignal(AbortSignal.timeout(5000))}catch{throw unavailable()}
    if(result?.error||!Array.isArray(result?.data)||result.data.length>args.p_limit||!result.data.every(r=>validRow(r,args)))throw unavailable()
    return result.data.map(({source_id,version,chunk_no,category,language,kind,title,question,body,score,exact_question})=>({source_id,version,chunk_no,category,language,kind,title,question,body,score,exact_question}))
  }})
}
