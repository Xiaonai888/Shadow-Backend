import {cambodiaDay} from './growthConfig.js'
import {createGrowthTask,checkedGrowthQuery,growthError} from './dailySnapshot.service.js'
export function createGrowthStorageCleanup({db,clock=Date.now}={}){
 if(typeof db?.rpc!=='function') throw new TypeError('GROWTH_DB_REQUIRED')
 const task=createGrowthTask('storage_cleanup',clock)
 let attempted=null
 return {runDaily(){
  const day=cambodiaDay(clock())
  if(attempted===day)return Promise.resolve({status:'already_attempted',day})
  attempted=day
  return task(day,async signal=>{
   const row=await checkedGrowthQuery(db.rpc('cleanup_shadow_growth_storage_v1'),'storage_cleanup',signal)
   const valid=n=>Number.isInteger(n)&&n>=0&&n<=100
   if(row?.day!==day||!['busy','completed'].includes(row.status)||!valid(row.ai_deleted)||!valid(row.jobs_deleted)||(row.status==='busy'&&(row.ai_deleted||row.jobs_deleted)))throw growthError('GROWTH_INVALID_STORAGE_CLEANUP','storage_cleanup')
   return {day,status:row.status,ai_deleted:row.ai_deleted,jobs_deleted:row.jobs_deleted}
  })
 }}
}
