export function createAuthorAutoPostSchedulerStore({db}={}){
 if(typeof db?.rpc!=='function')throw new TypeError('AUTHOR_AUTO_POST_SCHEDULER_DB_REQUIRED')
 return {async scan(mode){
  if(!['update','promotion'].includes(mode))throw new TypeError('AUTHOR_AUTO_POST_SCHEDULER_MODE_INVALID')
  const {data,error}=await db.rpc('author_auto_post_schedule_batch_v1',{p_mode:mode})
  if(error||!['ok','idle','busy','disabled'].includes(data?.state))throw new Error('AUTHOR_AUTO_POST_SCHEDULER_DATABASE_FAILED')
  if(data.state==='ok'&&(![data.scanned,data.queued,data.skipped].every(n=>Number.isInteger(n)&&n>=0&&n<=5)||data.queued+data.skipped!==data.scanned||typeof data.more!=='boolean'))throw new Error('AUTHOR_AUTO_POST_SCHEDULER_RESPONSE_INVALID')
  return data
 }}
}
