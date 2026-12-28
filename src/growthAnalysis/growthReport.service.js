import {normalizeContentTraffic} from './contentTraffic.service.js'
import {buildGrowthTrend} from './growthTrend.js'
import {growthDiagnosticEvidence} from './growthDiagnosticEvidence.js'
import {periodDays,summarizeDays} from './reportPeriods.js'
import {diagnoseGrowth} from './growthDiagnosis.js'
import {shiftDay,yesterday,validateCompletedDay} from './growthConfig.js'
// One bounded 7/30/90-day snapshot read; no raw activity queries.
export function createGrowthReportService({snapshots,clock=Date.now}={}){
 if(typeof snapshots?.list!=='function')throw new TypeError('GROWTH_SNAPSHOT_SERVICE_REQUIRED');
 async function report(period='daily',end=yesterday(clock())){
 const n=periodDays(period);validateCompletedDay(end,clock());const days=n===1?7:n===7?30:90;
 const result=await snapshots.list({days,end});
 const start=shiftDay(end,1-n),priorStart=shiftDay(start,-n);
 const current=summarizeDays(result.snapshots.filter(r=>r.date>=start&&r.date<=end),n);
 const previous=summarizeDays(result.snapshots.filter(r=>r.date>=priorStart&&r.date<start),n);
 const content_traffic=buildContentTrafficReport(result.snapshots,start,end,n);
 const diagnosis=diagnoseGrowth(current,previous);
 const trend=buildGrowthTrend(result.snapshots,end,n);
 const evidence=growthDiagnosticEvidence(trend);
 return {period,definition:'rolling_completed_days_daily_mean_not_unique_readers',start,end,current,previous,content_traffic,diagnosis,trend,evidence,status:Object.values(current).every(v=>v.mean!==null)&&Object.values(previous).every(v=>v.mean!==null)?'observed':'partial'};
 }
 return {report};
}

// Daily totals are additive session/episode counts, not unique period authors.
export function buildContentTrafficReport(rows,start,end,expected_days){
 const selected=rows.filter(r=>r.date>=start&&r.date<=end);
 const daily=selected.map(r=>r.content_traffic==null?null:normalizeContentTraffic(r.content_traffic,r.date));
 const content=daily.filter(r=>r?.content_status==='observed');
 const traffic=daily.filter(r=>r?.traffic_status==='observed');
 const sum=(list,key)=>list.reduce((a,r)=>a+r[key],0);
 const completeContent=content.length===expected_days,completeTraffic=traffic.length===expected_days;
 return {expected_days,content_observed_days:content.length,traffic_observed_days:traffic.length,
 new_episodes:completeContent?sum(content,'new_episodes'):null,
 publishing_authors_daily_mean:completeContent?sum(content,'publishing_authors')/expected_days:null,
 visitor_sessions:completeTraffic?sum(traffic,'visitor_sessions'):null,
 traffic_sources:completeTraffic?Object.fromEntries(['no_referrer','social','search','other'].map(k=>[k,traffic.reduce((a,r)=>a+r.traffic_sources[k],0)])):null};
}
