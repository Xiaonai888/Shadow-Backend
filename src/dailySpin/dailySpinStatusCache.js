export function createDailySpinStatusCache({load, now=Date.now, max=256, ttl=60000}) {
 const entries=new Map();
 return {invalidate(id){entries.delete(id)}, async get(id){
 const old=entries.get(id); if(old && old.until>now()) return old.value;
 entries.delete(id); const entry={until:now()+ttl};
 entry.value=Promise.resolve().then(()=>load(id)).then(value=>{
 const reset=Date.parse(value.next_reset_at); if(!Number.isFinite(reset)) throw new Error('INVALID_RESET');
 entry.until=Math.min(entry.until,reset); return value;
 }).catch(error=>{if(entries.get(id)===entry) entries.delete(id); throw error});
 entries.set(id,entry); while(entries.size>max) entries.delete(entries.keys().next().value); return entry.value;
 }};
}
