import {createGrowthAiReportStorage} from './growthAiReportStorage.js'
import {validateCompletedDay,GROWTH_POLICY} from './growthConfig.js'
import {createGrowthTask} from './dailySnapshot.service.js'
export function createSavedAdvisorReader({db,clock=Date.now,storage}={}){
 const source=storage??createGrowthAiReportStorage({db,clock})
 const task=createGrowthTask('saved_advisor_read',clock)
 const cache=new Map()
 return async day=>{
  validateCompletedDay(day,clock())
  const hit=cache.get(day)
  if(hit&&hit.expires>clock())return hit.row
  return task(day,async signal=>{
   const row=await source.read(day)
   if(!signal.aborted){cache.delete(day);cache.set(day,{row,expires:clock()+GROWTH_POLICY.cacheTtlMs});while(cache.size>3)cache.delete(cache.keys().next().value)}
   return row
  })
 }
}
