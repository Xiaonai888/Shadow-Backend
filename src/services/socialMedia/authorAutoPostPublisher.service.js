const codes=/^[A-Z0-9_]{1,100}$/
const safeCode=(e,fallback)=>typeof e?.code==='string'&&codes.test(e.code)?e.code:fallback
const result=(platform,status,error_code)=>({platform,status,external_post_id:null,error_code})
export function createAuthorAutoPostPublisher({queue,db,buildContent,publishers={},loadMangaPages=null,concurrency=1}={}){
 if(!queue?.claim||!queue?.finish||!db?.rpc||typeof buildContent!=='function'||!Number.isInteger(concurrency)||concurrency<1||concurrency>2)throw new TypeError('AUTHOR_AUTO_POST_PUBLISHER_DEPENDENCIES')
 let running=false
 async function guard(group,targets){
  const {data,error}=await db.rpc('author_auto_post_dispatch_guard_v1',{p_group:group.id,p_claim:group.claim_id,p_targets:targets.map(({platform,connection_id,connection_revision})=>({platform,connection_id,connection_revision}))})
  if(error||!['ok','stale'].includes(data?.state)||!Array.isArray(data.platforms)||data.platforms.some(p=>!targets.some(t=>t.platform===p)))throw new Error('AUTHOR_AUTO_POST_GUARD_FAILED')
  return new Set(data.platforms)
 }
 return {async run(){
  if(running)return {state:'busy'}
  running=true
  try{
   const claim=await queue.claim()
   if(claim.state!=='claimed')return claim
   const {group,targets,content}=claim
   let post
   try{
    const mangaPages=content.story.story_type==='manga'&&loadMangaPages?await loadMangaPages({group,content}):undefined
    post=buildContent({group,content,mangaPages})
   }catch(e){return queue.finish(group,targets.map(t=>result(t.platform,'failed',safeCode(e,'AUTHOR_AUTO_POST_CONTENT_BUILD_FAILED'))))}
   const results=[]
   for(let i=0;i<targets.length;i+=concurrency){
    const batch=targets.slice(i,i+concurrency)
    let allowed
    try{allowed=await guard(group,batch)}catch{results.push(...batch.map(t=>result(t.platform,'failed','AUTHOR_AUTO_POST_GUARD_FAILED')));continue}
    results.push(...await Promise.all(batch.map(async target=>{
     const p=target.platform
     if(!allowed.has(p))return result(p,'cancelled','AUTHOR_AUTO_POST_CONTEXT_CHANGED')
     const publish=Object.hasOwn(publishers,p)?publishers[p]:null
     if(typeof publish!=='function')return result(p,'failed','AUTHOR_AUTO_POST_PLATFORM_UNAVAILABLE')
     try{
      const outcome=await publish({group,target,post})
      if(outcome?.state==='published'&&typeof outcome.postId==='string'&&outcome.postId.trim()&&outcome.postId.length<=300)return {platform:p,status:'published',external_post_id:outcome.postId,error_code:null}
      if(outcome?.state==='failed'&&outcome.definite===true)return result(p,'failed',safeCode(outcome,'AUTHOR_AUTO_POST_PUBLISH_FAILED'))
      return result(p,'needs_review','AUTHOR_AUTO_POST_OUTCOME_UNKNOWN')
     }catch(e){return result(p,e?.definite===true?'failed':'needs_review',safeCode(e,'AUTHOR_AUTO_POST_OUTCOME_UNKNOWN'))}
    })))
   }
   return await queue.finish(group,results)
  }finally{running=false}
 }}
}
