import {growthDiagnosticEvidence} from './growthDiagnosticEvidence.js'
// Aggregate-only export; explicit fields prevent accidental reader identity export.
export function exportGrowthReport(report){
 const {period,definition,start,end,status}=report;
 const keys=['active_readers','registrations','new_readers','returning_readers','recovered_readers'];
 const pick=source=>Object.fromEntries(keys.map(k=>{const {mean,observed_days,expected_days}=source[k];return [k,{mean,observed_days,expected_days}]}));
 return JSON.stringify({period,definition,start,end,status,content_traffic:report.content_traffic,trend:report.trend?.slice(0,30).map(({date,coverage,...row})=>({date,coverage,...Object.fromEntries(keys.map(k=>[k,Number.isSafeInteger(row[k])&&row[k]>=0?row[k]:null]))})),evidence:report.trend?growthDiagnosticEvidence(report.trend):undefined,current:pick(report.current),previous:pick(report.previous),diagnosis:{issues:report.diagnosis.issues.map(({id,metric,current,previous,change_percent,priority,confidence,cause})=>({id,metric,current,previous,change_percent,priority,confidence,cause})),unavailable:report.diagnosis.unavailable}},null,2);
}
