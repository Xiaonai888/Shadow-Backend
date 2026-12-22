// Cache only authorized metadata reads; never cache signed URLs or document bodies.
export function createKnowledgeMetadataCache({ttlMs=300000,maxEntries=64,now=Date.now}={}){
 if(!Number.isSafeInteger(ttlMs)||ttlMs<1||ttlMs>900000||!Number.isSafeInteger(maxEntries)||maxEntries<1||maxEntries>256)throw new TypeError('Invalid cache limits')
 const entries=new Map(); let generation=0;
 return Object.freeze({
  clear(){generation++;entries.clear()},
  async read({actor,resource,page=1,limit=30},load){
   if(typeof actor!=='string'||!actor||typeof resource!=='string'||!resource||!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(limit)||limit<1||limit>100||typeof load!=='function')throw new TypeError('Invalid metadata request');
   const key=JSON.stringify([actor,resource,page,limit]);const old=entries.get(key);
   if(old&&(old.pending||old.expires>now()))return structuredClone(await old.promise);
   entries.delete(key);
   if(entries.size>=maxEntries){const victim=[...entries].find(([,v])=>!v.pending);if(!victim)throw Object.assign(new Error('Metadata busy'),{statusCode:429});entries.delete(victim[0])}
   const revision=generation;const slot={pending:true,expires:0};
   slot.promise=Promise.resolve().then(load).then(value=>{if(generation!==revision)throw Object.assign(new Error('Metadata changed'),{statusCode:409});slot.expires=now()+ttlMs;slot.pending=false;return structuredClone(value)}).catch(error=>{if(entries.get(key)===slot)entries.delete(key);throw error});entries.set(key,slot);return structuredClone(await slot.promise);
  }
 });
}
