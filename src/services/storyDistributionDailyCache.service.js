export function createDailyReportCache(load, {ttl=900000, now=Date.now}={}) {
 const cache=new Map(), pending=new Map();
 return async function read(day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('INVALID_DAY');
  const hit=cache.get(day);
  if(hit && hit.until>now()) return hit.rows;
  if(pending.has(day)) return pending.get(day);
  if(pending.size>=2) throw new Error('REPORT_BUSY');
  const task=Promise.resolve().then(()=>load(day)).then(rows=>{
   if(!Array.isArray(rows)) throw new Error('INVALID_REPORT');
   const result=rows.slice(0,10);
   cache.delete(day); cache.set(day,{rows:result,until:now()+ttl});
   while(cache.size>2) cache.delete(cache.keys().next().value);
   return result;
  }).finally(()=>pending.delete(day));
  pending.set(day,task); return task;
 };
}
