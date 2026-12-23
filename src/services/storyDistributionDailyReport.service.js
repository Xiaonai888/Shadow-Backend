import {supabase} from '../config/supabase.js';
import {createDailyReportCache} from './storyDistributionDailyCache.service.js';
import {distributionAnalyticsDay} from './storyDistributionAnalyticsPolicy.service.js';
const read=createDailyReportCache(async day=>{
 const {data,error}=await supabase.rpc('shadow_distribution_daily_report',{p_day:day});
 if(error) throw error;
 return data;
});
export async function readDistributionDailyReport(){
 const day=distributionAnalyticsDay();
 return {day,rows:await read(day),limit:10,cacheSeconds:900,metric:'matched_actor_funnel',lifecycleReady:false};
}
