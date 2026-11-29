import { shadowAiError } from '../shadowAiPolicy.js'
import { createShadowQaIndex } from './shadowQaIndex.js'
import { normalizeShadowQaQuestion, resolveShadowQaAnswer } from './shadowQaAnswer.js'
import { normalizeShadowQaEvaluation, gradeShadowQaAnswer, summarizeShadowQaEvaluation, compareShadowQaEvaluation } from './shadowQaEvaluation.js'

const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid playground request',400)
const busy=()=>shadowAiError('SHADOW_AI_QA_BUSY','Q&A evaluation is busy',429)
const modes=['local_only','full_knowledge']
const validMode=mode=>modes.includes(mode)
const fields=(input,allowed)=>input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(k=>allowed.includes(k))
const timing=start=>Math.round((performance.now()-start)*100)/100
export function createShadowQaPlayground({localAnswer,qaCache}={}){
  if(typeof localAnswer!=='function'||typeof qaCache?.getIndex!=='function')throw new TypeError('Local test adapter and Q&A cache required')
  let active=false
  async function exclusive(fn){if(active)throw busy();active=true;try{return await fn()}finally{active=false}}
  async function run(query,mode,getIndex){
    const start=performance.now()
    let reads=0
    const result=await resolveShadowQaAnswer({input:query,localAnswer,getIndex:mode==='local_only'?undefined:async()=>{reads++;return getIndex()}})
    return {...result,mode,engine:'local',test_only:true,processing_ms:timing(start),qa_index_accesses:reads,database_requests:null,external_requests:null}
  }
  async function evaluate(cases,mode,getIndex){
    const rows=[]
    for(const item of cases){
      try{const result=await run({scope:item.scope,language:item.language,question:item.question},mode,getIndex);rows.push({...gradeShadowQaAnswer(item,result),qa_index_accesses:result.qa_index_accesses})}
      catch{rows.push({id:item.id,critical:item.critical,status:'error',actual_kind:null,source:null,processing_ms:null,qa_index_accesses:null})}
    }
    return {rows,summary:summarizeShadowQaEvaluation(rows)}
  }
  return Object.freeze({
    test(input){
      if(!fields(input,['mode','scope','language','question'])||!validMode(input.mode))throw invalid()
      const query=normalizeShadowQaQuestion({scope:input.scope,language:input.language,question:input.question})
      return exclusive(()=>run(query,input.mode,()=>qaCache.getIndex()))
    },
    batch(input){
      if(!fields(input,['mode','cases'])||!validMode(input.mode))throw invalid()
      const cases=normalizeShadowQaEvaluation(input.cases)
      return exclusive(async()=>{
        let pending
        const getIndex=()=>pending??=Promise.resolve().then(()=>qaCache.getIndex())
        return {mode:input.mode,test_only:true,...await evaluate(cases,input.mode,getIndex),database_requests:null,external_requests:null}
      })
    },
    regression({cases,baseline,candidate}={}){
      const dataset=normalizeShadowQaEvaluation(cases)
      const before=createShadowQaIndex(baseline),after=createShadowQaIndex(candidate)
      return exclusive(async()=>{
        const a=await evaluate(dataset,'full_knowledge',()=>before),b=await evaluate(dataset,'full_knowledge',()=>after)
        return {test_only:true,baseline_version:before.version,candidate_version:after.version,before:a,after:b,gate:compareShadowQaEvaluation(a.rows,b.rows),published:false,database_requests:null,external_requests:null}
      })
    },
  })
}
