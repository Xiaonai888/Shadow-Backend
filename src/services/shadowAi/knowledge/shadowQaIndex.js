import { normalizeShadowQaEntry, normalizeShadowQaSnapshot, shadowQaEntryKeys, shadowQaScopedKey, sameShadowQaAnswer } from './shadowQaKnowledge.js'

export function createShadowQaIndex(snapshot){
  if(!Number.isSafeInteger(snapshot?.version)||snapshot.version<1)throw new TypeError('Invalid Q&A snapshot version')
  const entries=normalizeShadowQaSnapshot(snapshot.entries),byQuestion=new Map(),byId=new Map()
  for(const row of entries){
    Object.freeze(row.variants);Object.freeze(row)
    byId.set(row.id,row)
    for(const key of shadowQaEntryKeys(row))byQuestion.set(key,row)
  }
  return Object.freeze({
    version:snapshot.version,count:entries.length,
    lookup({scope,language,question}={}){
      return byQuestion.get(shadowQaScopedKey(scope,language,question))??null
    },
    inspect(raw){
      const candidate=normalizeShadowQaEntry(raw),keys=shadowQaEntryKeys(candidate),matches=new Map()
      for(const key of keys){const row=byQuestion.get(key);if(row)matches.set(row.id,row)}
      const current=byId.get(candidate.id)
      if(current)matches.set(current.id,current)
      const matched=[...matches.values()]
      if(!matched.length)return {action:'new',matched_ids:[]}
      const matched_ids=matched.map(row=>row.id)
      if(matched.length!==1||matched[0].scope!==candidate.scope||matched[0].language!==candidate.language||!sameShadowQaAnswer(matched[0],candidate))return {action:'conflict',matched_ids}
      const priorKeys=new Set(shadowQaEntryKeys(matched[0]))
      return {action:keys.every(key=>priorKeys.has(key))?'duplicate':'merge_review',matched_ids}
    },
  })
}
