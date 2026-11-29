import { normalizeShadowQaSnapshot, shadowQaQuestionKey, SHADOW_QA_SCOPES, SHADOW_QA_LANGUAGES } from './shadowQaKnowledge.js'
import { shadowAiError } from '../shadowAiPolicy.js'

const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid Q&A similarity request',400)
const grams=text=>{
  const chars=[...text.replace(/\s+/gu,' ')]
  if(chars.length<5)return new Set()
  return new Set(chars.slice(0,-2).map((_,i)=>chars.slice(i,i+3).join('')))
}
const similarity=(a,b)=>{
  if(!a.size||!b.size)return 0
  let common=0
  for(const item of a)if(b.has(item))common++
  return 2*common/(a.size+b.size)
}
export function createShadowQaSmartMatch(entries){
  const rows=normalizeShadowQaSnapshot(entries).map(row=>({id:row.id,scope:row.scope,language:row.language,questions:[row.question,...row.variants].map(question=>{const key=shadowQaQuestionKey(question);return {question,key}})}))
  return Object.freeze({suggest({scope,language,question,limit=5}={}){
    if(!SHADOW_QA_SCOPES.includes(scope)||!SHADOW_QA_LANGUAGES.includes(language)||!Number.isInteger(limit)||limit<1||limit>5)throw invalid()
    const key=shadowQaQuestionKey(question),query=grams(key),results=[]
    for(const row of rows){
      if(row.scope!==scope||row.language!==language)continue
      let best=null
      for(const candidate of row.questions){
        const exact=key===candidate.key,score=exact?1:similarity(query,grams(candidate.key))
        if(score>=0.6&&(!best||score>best.score))best={id:row.id,question:candidate.question,score,match:exact?'exact':'lexical_similarity',review_only:!exact}
      }
      if(best)results.push(best)
    }
    return results.sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,limit).map(row=>({...row,score:Math.round(row.score*1000)/1000}))
  }})
}
