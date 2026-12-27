export function growthDiagnosticEvidence(trend){
 const observed=trend.filter(r=>r.coverage==='observed_history').length;
 return {source:'shadow_growth_daily_snapshots',expected_days:trend.length,observed_days:observed,missing_days:trend.filter(r=>r.coverage==='missing').map(r=>r.date),partial_days:trend.filter(r=>r.coverage==='partial').map(r=>r.date),limitations:['Daily reader counts are not unique period readers','Decline signals do not establish causes','Runtime logs and deployment commit are not available'],code_paths:['src/growthAnalysis/dailySnapshot.service.js','src/growthAnalysis/growthReport.service.js','sql/growth_analysis_reader_recovery_v1.sql']}
}
