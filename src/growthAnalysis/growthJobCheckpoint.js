import {randomUUID} from 'node:crypto'
import {createGrowthTask,checkedGrowthQuery,growthError} from './dailySnapshot.service.js'
export function createGrowthJobCheckpoint({db,clock=Date.now}={}) {
 if(typeof db?.rpc!=='function') throw new TypeError('GROWTH_DB_REQUIRED')
 const task=createGrowthTask('job_checkpoint',clock)
 async function claim(day){
  const token=randomUUID()
  return task('claim:'+token,async signal=>{
   const value=await checkedGrowthQuery(db.rpc('claim_shadow_growth_job_v1',{p_day:day,p_token:token}),'job_checkpoint',signal)
   if(typeof value!=='boolean') throw growthError('GROWTH_INVALID_CHECKPOINT','job_checkpoint')
   return value?token:null
  })
 }
 async function finish(day,token,status){
  return task('finish:'+day,async signal=>{
   const value=await checkedGrowthQuery(db.rpc('finish_shadow_growth_job_v1',{p_day:day,p_token:token,p_status:status}),'job_checkpoint',signal)
   if(value!==true) throw growthError('GROWTH_CHECKPOINT_FINISH_FAILED','job_checkpoint')
  })
 }
 return {claim,finish}
}
