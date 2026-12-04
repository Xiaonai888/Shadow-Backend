// Only abandoned finalized uploads, never published/retained content or temp files belonging to other features.
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const keyPattern=new RegExp(`^admin-auto-post/${uuid}/${uuid}/(\\d{13})-${uuid}\\.(jpg|png|webp)$`)
export const CLEANUP_PREFIX='admin-auto-post/'
export const CLEANUP_PAGE_SIZE=30
export const CLEANUP_AGE_MS=48*60*60*1000
export function isAutoPostCleanupKey(key){return typeof key==='string'&&keyPattern.test(key)}
function eligible(object,now){
 const match=typeof object?.key==='string'&&keyPattern.exec(object.key)
 const modified=object?.lastModified instanceof Date?object.lastModified.getTime():NaN
 return Boolean(match&&Number(match[1])<=now-CLEANUP_AGE_MS&&Number.isFinite(modified)&&modified<=now-CLEANUP_AGE_MS)
}
export function createAdminAutoPostCleanup({list,unreferenced,remove,enabled=()=>false,clock=Date.now,onError=()=>{}}={}){
 if(![list,unreferenced,remove,enabled,clock,onError].every(v=>typeof v==='function'))throw new TypeError('AAP_CLEANUP_DEPENDENCIES')
 let cursor=null,running=false
 const report=code=>{try{onError(code)}catch{}}
 return Object.freeze({async tick(){
  if(running||enabled()!==true)return {scanned:0,deleted:0,failed:0,skipped:true}
  running=true;let scanned=0,deleted=0,failed=0
  try{
   const now=clock();if(!Number.isFinite(now))throw Error()
   const page=await list({prefix:CLEANUP_PREFIX,cursor,limit:CLEANUP_PAGE_SIZE})
   if(!Array.isArray(page?.items)||page.items.length>CLEANUP_PAGE_SIZE||!(page.nextCursor===null||typeof page.nextCursor==='string'&&page.nextCursor.length>0&&page.nextCursor.length<=8192&&page.nextCursor!==cursor))throw Error()
   scanned=page.items.length
   const candidates=[...new Set(page.items.filter(o=>eligible(o,now)).map(o=>o.key))]
   if(candidates.length){
    const approved=await unreferenced(candidates)
    if(!Array.isArray(approved)||approved.length>candidates.length||new Set(approved).size!==approved.length||approved.some(k=>!candidates.includes(k)))throw Error()
    for(const key of approved){
     if(enabled()!==true)break
     try{await remove(key);deleted++}catch{failed++;report('AAP_CLEANUP_DELETE_FAILED')}
    }
   }
   // A failed individual delete is revisited on the next full sweep; no tight retry loop.
   cursor=page.nextCursor
   return {scanned,deleted,failed,hasMore:cursor!==null}
  }catch{report('AAP_CLEANUP_SCAN_FAILED');return {scanned,deleted,failed:failed+1,hasMore:cursor!==null}}
  finally{running=false}
 }})
}
