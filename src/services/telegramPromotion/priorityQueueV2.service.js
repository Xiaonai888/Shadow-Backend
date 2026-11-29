const valid=language=>['km','en'].includes(language)
const safe=value=>String(value?.message??value??'UNKNOWN').replace(/\b\d+(?::|%3a)[A-Za-z0-9_-]+/gi,'[redacted]').replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,300)
function result(response){if(response?.error)throw new Error(`Promotion V2 priority: ${safe(response.error)}`);return response?.data}
export function createPromotionPriorityQueueV2({db,queue,recovery}){
  if(!db?.rpc||!queue?.claim||!recovery?.due)throw new TypeError('Missing priority queue dependencies')
  return {
    queue:{...queue,async claim(language){if(!valid(language))return queue.claim(language);return result(await db.rpc('telegram_promotion_v2_claim_priority',{p_language:language}))??null}},
    recovery:{...recovery,async due(language){if(!valid(language))return recovery.due(language);return result(await db.rpc('telegram_promotion_v2_runtime_due',{p_language:language}))||{}}}
  }
}
