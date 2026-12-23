export function createCohortPreviewReader(load, now=Date.now) {
 const cache=new Map(), pending=new Map(); let retryAt=0
 return async ({day,storyId})=>{
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(storyId)) throw Error('INVALID_PREVIEW_QUERY')
  const key=day+':'+storyId.toLowerCase(), hit=cache.get(key)
  if(hit && hit.until>now()) return hit.value
  if(pending.has(key)) return pending.get(key)
  if(pending.size>=1 || now()<retryAt) throw Error('PREVIEW_BUSY')
  const task=Promise.resolve().then(()=>load({day,storyId})).then(value=>{
   cache.delete(key);cache.set(key,{value,until:now()+900000});while(cache.size>10)cache.delete(cache.keys().next().value);return value
  }).catch(e=>{retryAt=now()+60000;throw e}).finally(()=>pending.delete(key))
  pending.set(key,task);return task
 }
}
