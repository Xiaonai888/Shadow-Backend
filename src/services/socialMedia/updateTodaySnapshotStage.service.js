// Wrap the existing selection store. Telegram delivery must remain fail-open.
export function createUpdateTodaySnapshotStage({selectionStore,snapshotStore,buildContent,onError=()=>{}}={}){
 if(typeof selectionStore?.stage!=='function'||typeof snapshotStore?.write!=='function'||typeof buildContent!=='function'||typeof onError!=='function')throw new TypeError('SOCIAL_SNAPSHOT_STAGE_DEPENDENCIES')
 return {...selectionStore,async stage(job){
  const result=await selectionStore.stage(job)
  if(job?.kind!=='update'||!['staged','existing'].includes(result?.state))return result
  try{
   const content=await buildContent(job)
   if(content&&await snapshotStore.write(job,content)!==true)throw new Error('SOCIAL_SNAPSHOT_WRITE_REJECTED')
  }catch{try{onError({code:'SOCIAL_SNAPSHOT_STAGE_FAILED',jobId:job.id,language:job.language})}catch{}}
  return result
 }}
}
// Reuse the existing canonical loader with an identity adapter at construction.
export function createUpdateTodaySnapshotBuilder(loadContent){
 if(typeof loadContent!=='function')throw new TypeError('SOCIAL_SNAPSHOT_BUILDER_DEPENDENCIES')
 return async job=>{
  if(job?.kind!=='update'||!Number.isFinite(Date.parse(job.due_at)))return null
  const rule={id:job.id,language:job.language,source_topic:'update',updated_at:job.due_at}
  return loadContent({job:{...job,post_kind:'update',source_topic:'update',caption_id:null,scheduled_at:job.due_at,rule_id:rule.id,rule_revision:rule.updated_at},items:[{position:1,story_id:job.story_id,episode_id:job.episode_id}],rule,platform:'facebook'})
 }
}
