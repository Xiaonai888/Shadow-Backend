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
 const diagnosis=diagnoseGrowth(current,previous);
 const trend=buildGrowthTrend(result.snapshots,end,n);
 const evidence=growthDiagnosticEvidence(trend);
 return {period,definition:'rolling_completed_days_daily_mean_not_unique_readers',start,end,current,previous,diagnosis,trend,evidence,status:Object.values(current).every(v=>v.mean!==null)&&Object.values(previous).every(v=>v.mean!==null)?'observed':'partial'};
 }
 return {report};
}
