import { randomUUID } from 'node:crypto';
import { supabase } from '../config/supabase.js';
import { createJobLeaseRunner } from './storyDistributionJobLeaseCore.service.js';
import { runDistributionLifecycleDailyJob } from './storyDistributionLifecycleDailyJob.service.js';
import { distributionAnalyticsDay } from './storyDistributionAnalyticsPolicy.service.js';
async function rpc(name,args){const {data,error}=await supabase.rpc(name,args);if(error)throw error;return data;}
const execute=createJobLeaseRunner({
 token:randomUUID,
 claim:(day,id)=>rpc('shadow_distribution_claim_job',{p_day:day,p_token:id}),
 finish:(day,id,result)=>rpc('shadow_distribution_finish_job',{p_day:day,p_token:id,p_result:result}),
 run:runDistributionLifecycleDailyJob,
});
export async function runLeasedDistributionJob(){
 if(process.env.SHADOW_DISTRIBUTION_LIFECYCLE_ENABLED!=='true')return {ok:true,disabled:true,saved:0};
 return execute(distributionAnalyticsDay(new Date(Date.now()-86400000)));
}
