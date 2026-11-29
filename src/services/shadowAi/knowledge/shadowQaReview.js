import { normalizeShadowQaSnapshot, sameShadowQaAnswer } from './shadowQaKnowledge.js'
import { createShadowQaIndex } from './shadowQaIndex.js'

export function reviewShadowQaSnapshot(current, proposed){
  const before=normalizeShadowQaSnapshot(current),after=normalizeShadowQaSnapshot(proposed)
  const prior=new Map(before.map(row=>[row.id,row])),next=new Map(after.map(row=>[row.id,row]))
  const index=createShadowQaIndex({version:1,entries:before})
  const changes=[]
  for(const row of after){
    const old=prior.get(row.id)
    if(old&&JSON.stringify(old)===JSON.stringify(row))continue
    const match=index.inspect(row)
    changes.push({id:row.id,action:old?'update':'add',match:match.action,matched_ids:match.matched_ids,answer_changed:old?!sameShadowQaAnswer(old,row):null})
  }
  for(const row of before)if(!next.has(row.id))changes.push({id:row.id,action:'archive',match:null,matched_ids:[],answer_changed:null})
  return {before_count:before.length,after_count:after.length,changes,changed:changes.length>0||before.some((row,i)=>row.id!==after[i]?.id)}
}
