import {createUpdateTodayContentSnapshot} from './updateTodayContentSnapshot.service.js'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function createUpdateTodaySnapshotStore(db){
 if(typeof db?.rpc!=='function')throw new TypeError('SOCIAL_SNAPSHOT_DB_REQUIRED')
 async function call(name,args){const r=await db.rpc(name,args);if(!r||r.error)throw new Error('SOCIAL_SNAPSHOT_DB_FAILED');return r.data}
 return {
  async write(job,content){
   if(!uuid.test(job?.id||'')||job.kind!=='update'||!Number.isInteger(job.attempts)||job.attempts<1||job.attempts>5)throw new TypeError('SOCIAL_SNAPSHOT_JOB_INVALID')
   const snapshot=createUpdateTodayContentSnapshot(content,{storyId:job.story_id,episodeId:job.episode_id,language:job.language})
   return (await call('shared_promotion_snapshot_write_v12',{p_queue:job.id,p_attempt:job.attempts,p_content:snapshot}))===true
  },
  async read(job){
   if(!uuid.test(job?.shared_source_queue_id||''))throw new TypeError('SOCIAL_SNAPSHOT_JOB_INVALID')
   return (await call('shared_promotion_snapshot_read_v12',{p_queue:job.shared_source_queue_id}))??null
  }
 }
}
