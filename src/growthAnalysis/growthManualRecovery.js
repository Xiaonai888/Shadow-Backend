import {randomUUID} from 'node:crypto'
import {createGrowthJobCheckpoint} from './growthJobCheckpoint.js'
import {createGrowthTask,checkedGrowthQuery,growthError} from './dailySnapshot.service.js'
import {createGrowthDailyJob} from './growthDailyJob.service.js'
import {cambodiaDay} from './growthConfig.js'
export function createRecoveryCheckpoint({db,clock=Date.now}) {
 const original=createGrowthJobCheckpoint({db,clock})
 const task=createGrowthTask('manual_recovery',clock)
 return {finish:original.finish,claim(day){
  if(day!==cambodiaDay(clock())) throw new RangeError('INVALID_GROWTH_RECOVERY_DAY')
  const token=randomUUID()
  return task(day,async signal=>{
   const value=await checkedGrowthQuery(db.rpc('recover_shadow_growth_job_v1',{p_day:day,p_token:token}),'manual_recovery',signal)
   if(typeof value!=='boolean') throw growthError('GROWTH_INVALID_CHECKPOINT','manual_recovery')
   return value?token:null
  })
 }}
}
export async function recoverGrowthToday({db,day,clock=Date.now,env=process.env,logger=console,services={}}){
 if(day!==cambodiaDay(clock())) throw new RangeError('INVALID_GROWTH_RECOVERY_DAY')
 if(env.SHADOW_GROWTH_AI_ENABLED!=='false'||env.SHADOW_GROWTH_SNAPSHOT_CLEANUP_ENABLED!=='false') throw new Error('GROWTH_RECOVERY_REQUIRES_DISABLED_AI_CLEANUP')
 return createGrowthDailyJob({db,clock,logger,env:{SHADOW_GROWTH_AI_ENABLED:'false'},cleanupEnabled:false,services:{...services,checkpoint:createRecoveryCheckpoint({db,clock})}}).runDue()
}
