import { reviewKnowledgeQueue } from './shadowKnowledgeReviewQueue.js'
import { measureKnowledgeCapacity } from './shadowKnowledgeCapacity.js'
// Dependency injection keeps this independent of storage and existing routes.
export function createKnowledgeBatchReview({readSnapshot,previewStored,keyOf,sameAnswer,normalizeSnapshot,limits}={}){
  if(![readSnapshot,previewStored,keyOf,sameAnswer,normalizeSnapshot].every(f=>typeof f==='function'))throw new TypeError('Missing review dependencies')
  let busy=false
  return async function review({folder,ids,scope,language,expected_version}={}){
    const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
    if(!uuid.test(folder||'')||!Array.isArray(ids)||!ids.length||ids.length>5||ids.some(id=>typeof id!=='string'||!uuid.test(id))||new Set(ids.map(id=>id.toLowerCase())).size!==ids.length||!Number.isSafeInteger(expected_version)||expected_version<1)throw new TypeError('Invalid batch')
    if(busy)throw Object.assign(new Error('Review busy'),{statusCode:429})
    busy=true
    try{
      const snapshot=await readSnapshot();if(snapshot.version!==expected_version)throw Object.assign(new Error('Knowledge changed'),{statusCode:409})
      const previews=[];for(const id of ids)previews.push(await previewStored(folder,id,{scope,language,expected_version}))
      const queue=reviewKnowledgeQueue(previews,{keyOf,sameAnswer});const candidate=[...snapshot.entries,...queue.proposed]
      const capacity=measureKnowledgeCapacity(candidate,limits);try{normalizeSnapshot(candidate)}catch{capacity.capacity_ok=false}
      if((await readSnapshot()).version!==expected_version)throw Object.assign(new Error('Knowledge changed'),{statusCode:409})
      return {...queue,capacity,capacity_ok:capacity.capacity_ok}
    }finally{busy=false}
  }
}
