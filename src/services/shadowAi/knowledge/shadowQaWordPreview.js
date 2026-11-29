import { createHash } from 'node:crypto'
import { normalizeShadowQaEntry, normalizeShadowQaSnapshot, shadowQaScopedKey, sameShadowQaAnswer, SHADOW_QA_SCOPES, SHADOW_QA_LANGUAGES } from './shadowQaKnowledge.js'
import { createShadowQaIndex } from './shadowQaIndex.js'
import { SHADOW_QA_WORD_LIMITS } from './shadowQaWordParser.js'
import { shadowAiError } from '../shadowAiPolicy.js'

const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid Q&A Word preview',400)
function stableId(key){
  const hash=createHash('sha256').update(key).digest('hex')
  return `${hash.slice(0,8)}-${hash.slice(8,12)}-8${hash.slice(13,16)}-a${hash.slice(17,20)}-${hash.slice(20,32)}`
}
export function previewShadowQaWord({pairs,snapshot,scope,language}={}){
  if(!Array.isArray(pairs)||!pairs.length||pairs.length>SHADOW_QA_WORD_LIMITS.pairs||!SHADOW_QA_SCOPES.includes(scope)||!SHADOW_QA_LANGUAGES.includes(language))throw invalid()
  const current=normalizeShadowQaSnapshot(snapshot?.entries),index=createShadowQaIndex({version:snapshot.version,entries:current}),groups=new Map()
  const rows=pairs.map(pair=>{
    if(!Number.isSafeInteger(pair?.line)||pair.line<1)throw invalid()
    const key=shadowQaScopedKey(scope,language,pair.question)
    const entry=normalizeShadowQaEntry({id:stableId(key),scope,language,question:pair.question,variants:[],answer_kind:'informational',answer:pair.answer,live_topic:null})
    const match=index.inspect(entry),row={line:pair.line,entry,action:match.action,matched_ids:match.matched_ids,review_required:true}
    if(!groups.has(key))groups.set(key,[])
    groups.get(key).push(row)
    return row
  })
  for(const group of groups.values()){
    if(group.some(row=>!sameShadowQaAnswer(group[0].entry,row.entry))){
      for(const row of group)row.action='import_conflict'
    }else for(const row of group.slice(1))if(row.action!=='conflict')row.action='import_duplicate'
  }
  const proposed=rows.filter(row=>row.action==='new').map(row=>row.entry)
  let capacity_ok=true
  try{normalizeShadowQaSnapshot([...current,...proposed])}catch{capacity_ok=false}
  const counts=Object.create(null)
  for(const row of rows)counts[row.action]=(counts[row.action]??0)+1
  return {version:snapshot.version,rows,counts,capacity_ok,published:false,review_required:true,external_requests:0}
}
