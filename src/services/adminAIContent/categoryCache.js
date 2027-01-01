// Bounded, process-local cache; library rows are deliberately not cached.
export function createCategoryCache(load,{ttl=15000,now=Date.now}={}){
 let value,expires=0,pending,epoch=0;
 return {async list(){if(value&&now()<expires)return structuredClone(value);if(!pending){const e=epoch;const p=Promise.resolve().then(load).then(rows=>{if(!Array.isArray(rows)||rows.length>101)throw Error('AIC_INVALID_CATEGORY_RESULT');if(e===epoch){value=structuredClone(rows);expires=now()+ttl}return rows});pending=p;p.finally(()=>{if(pending===p)pending=null}).catch(()=>{})}return structuredClone(await pending)},invalidate(){epoch++;value=null;expires=0;pending=null}};
}
