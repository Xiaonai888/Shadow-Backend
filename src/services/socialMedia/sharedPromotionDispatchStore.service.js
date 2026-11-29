const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const id=v=>typeof v==='string'&&uuid.test(v)
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const languages=new Set(['km','en','zh','ko','ja'])
const platforms=new Set(['facebook','instagram','threads'])
const fail=code=>{throw Object.assign(new Error(code),{code})}
export function createSharedPromotionDispatchStore(db){
  if(typeof db?.rpc!=='function')throw new TypeError('SHARED_DISPATCH_DB_REQUIRED')
  async function call(name,args={}){
    let r
    try{r=await db.rpc(name,args)}catch{fail('SHARED_DISPATCH_DATABASE_FAILED')}
    if(r?.error)fail('SHARED_DISPATCH_DATABASE_FAILED')
    return r?.data
  }
  return {
    async stage(){
      const r=await call('shared_promotion_dispatch_stage_v10')
      if(r?.state==='idle')return {state:'idle'}
      if(r?.state!=='staged'||!id(r.sourceId)||!Number.isInteger(r.added)||r.added<0||r.added>50||typeof r.more!=='boolean')fail('SHARED_DISPATCH_RESPONSE_INVALID')
      return {state:'staged',sourceId:r.sourceId,added:r.added,more:r.more}
    },
    async ready(limit=20){
      if(!Number.isInteger(limit)||limit<1||limit>50)fail('SHARED_DISPATCH_LIMIT_INVALID')
      const rows=await call('shared_promotion_dispatch_ready_v10',{p_limit:limit})
      if(!Array.isArray(rows)||rows.length>limit)fail('SHARED_DISPATCH_RESPONSE_INVALID')
      const items=rows.map(r=>{
        if(!id(r?.source_queue_id)||!id(r.connection_id)||!languages.has(r.language)||!platforms.has(r.platform)||!date(r.created_at)||!date(r.expires_at)||Date.parse(r.expires_at)<=Date.parse(r.created_at))fail('SHARED_DISPATCH_RESPONSE_INVALID')
        return {sourceId:r.source_queue_id,connectionId:r.connection_id,language:r.language,platform:r.platform,createdAt:r.created_at,expiresAt:r.expires_at}
      })
      if(new Set(items.map(r=>`${r.sourceId}:${r.connectionId}`)).size!==items.length)fail('SHARED_DISPATCH_RESPONSE_INVALID')
      return items
    }
  }
}
