import { cleanShadowText, shadowMatchKey } from '../local/shadowLocalText.js'
import { shadowAiError } from '../shadowAiPolicy.js'
import { SHADOW_QA_LIVE_TOPICS } from './shadowQaKnowledge.js'
import { normalizeShadowQaQuestion } from './shadowQaAnswer.js'

export const SHADOW_QA_EVAL_LIMIT=50
const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid evaluation dataset',400)
const answerKey=v=>shadowMatchKey(cleanShadowText(v,2000))
export function normalizeShadowQaEvaluation(cases){
  if(!Array.isArray(cases)||cases.length<1||cases.length>SHADOW_QA_EVAL_LIMIT||Buffer.byteLength(JSON.stringify(cases),'utf8')>262144)throw invalid()
  const ids=new Set()
  return cases.map(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!['id','scope','language','question','expected_kind','accepted_answers','expected_live_topic','critical'].includes(k))||typeof row.id!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/u.test(row.id)||ids.has(row.id)||typeof row.critical!=='boolean'||!['answer','live','unknown','blocked'].includes(row.expected_kind))throw invalid()
    ids.add(row.id)
    const input=normalizeShadowQaQuestion({scope:row.scope,language:row.language,question:row.question})
    let accepted_answers=[],expected_live_topic=null
    if(row.expected_kind==='answer'){
      if(!Array.isArray(row.accepted_answers)||row.accepted_answers.length<1||row.accepted_answers.length>5||row.expected_live_topic!=null)throw invalid()
      accepted_answers=[...new Set(row.accepted_answers.map(answerKey))]
      if(accepted_answers.some(v=>!v))throw invalid()
    }else if(row.expected_kind==='live'){
      if(input.scope!=='preorder'||!SHADOW_QA_LIVE_TOPICS.includes(row.expected_live_topic)||row.accepted_answers!==undefined)throw invalid()
      expected_live_topic=row.expected_live_topic
    }else if(row.accepted_answers!==undefined||row.expected_live_topic!=null)throw invalid()
    return {id:row.id,...input,critical:row.critical,expected_kind:row.expected_kind,accepted_answers,expected_live_topic}
  })
}
export function gradeShadowQaAnswer(test,result){
  let passed=false
  if(result?.kind===test.expected_kind){
    if(result.kind==='answer')passed=typeof result.answer==='string'&&test.accepted_answers.includes(answerKey(result.answer))
    else if(result.kind==='live')passed=result.live_topic===test.expected_live_topic
    else passed=['unknown','blocked'].includes(result.kind)
  }
  const status=passed?'correct':result?.kind==='unknown'?'unknown':'incorrect'
  return {id:test.id,critical:test.critical,status,actual_kind:result?.kind??null,source:result?.source??null,processing_ms:result?.processing_ms??null}
}
export function summarizeShadowQaEvaluation(rows){
  if(!Array.isArray(rows)||!rows.length)throw invalid()
  const counts={correct:0,incorrect:0,unknown:0,error:0}
  for(const row of rows){if(!Object.hasOwn(counts,row?.status))throw invalid();counts[row.status]++}
  return {total:rows.length,...counts,accuracy_percent:Math.round(counts.correct/rows.length*10000)/100,critical_failures:rows.filter(r=>r.critical&&r.status!=='correct').length,grading:'normalized_exact_or_expected_route'}
}
export function compareShadowQaEvaluation(before,after){
  if(!Array.isArray(before)||!Array.isArray(after)||!before.length||before.length!==after.length||before.some((row,i)=>row.id!==after[i]?.id||row.critical!==after[i]?.critical))throw invalid()
  const baseline=summarizeShadowQaEvaluation(before),candidate=summarizeShadowQaEvaluation(after)
  const regressions=before.filter((row,i)=>row.status==='correct'&&after[i].status!=='correct').map(row=>row.id)
  return {baseline,candidate,regressions,passed:baseline.error===0&&candidate.error===0&&candidate.critical_failures===0&&regressions.length===0&&candidate.correct>=baseline.correct}
}
