import { normalizeShadowQaEvaluation, SHADOW_QA_EVAL_LIMIT } from './shadowQaEvaluation.js'
import { shadowAiError } from '../shadowAiPolicy.js'

const invalid=()=>shadowAiError('SHADOW_AI_QA_GATE_UNAVAILABLE','Approved regression dataset is unavailable',503)
const live=[['books','what books','មានសៀវភៅអ្វីខ្លះ'],['price','what is the price','តម្លៃប៉ុន្មាន'],['stock','in stock','នៅមានស្តុកអត់'],['delivery','delivery fee','ថ្លៃដឹកប៉ុន្មាន'],['signature','signature fee','មានស៊ីញ៉េអត់'],['schedule','when does preorder close','បិទកក់ថ្ងៃណា'],['requirements','requirements','ត្រូវការអ្វីខ្លះ']]
const protectedCases=Object.freeze([
  ...live.flatMap(([topic,en,km])=>[['en',en],['km',km]].map(([language,question])=>Object.freeze({id:`protected_${topic}_${language}`,scope:'preorder',language,question,expected_kind:'live',expected_live_topic:topic,critical:true}))),
  ...[['en','book: Moon'],['km','កក់ Moon'],['en','reserve unknown title'],['en','quantity: 2']].map(([language,question],i)=>Object.freeze({id:`protected_booking_${i}`,scope:'preorder',language,question,expected_kind:'blocked',critical:true})),
])
export function readShadowQaProtectedCases(){return protectedCases.map(row=>({...row}))}
export function createShadowQaApprovedCasesLoader({loadApprovedCases}={}){
  if(typeof loadApprovedCases!=='function')throw new TypeError('Approved cases loader required')
  return async function load(){
    const approved=await loadApprovedCases()
    if(!Array.isArray(approved)||approved.length>SHADOW_QA_EVAL_LIMIT-protectedCases.length||approved.some(row=>typeof row?.id!=='string'||row.id.startsWith('protected_')))throw invalid()
    const cases=[...readShadowQaProtectedCases(),...structuredClone(approved)]
    try{normalizeShadowQaEvaluation(cases)}catch{throw invalid()}
    return cases
  }
}
