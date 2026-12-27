import {dueGrowthPeriods} from './growthReportSchedule.js'
export async function runScheduledReports({day,target,reports,memory}){
 const results=[]
 for(const period of dueGrowthPeriods(day)){
  const report=await reports.report(period,target)
  if(report?.period!==period||report.end!==target||!['observed','partial'].includes(report.status)||!Array.isArray(report.diagnosis?.issues)||report.diagnosis.issues.length>5) throw Error('GROWTH_INVALID_SCHEDULED_REPORT')
  const count=report.status==='observed'&&report.diagnosis.issues.length?await memory.observe(report):0
  if(!Number.isSafeInteger(count)||count<0||count>report.diagnosis.issues.length) throw Error('GROWTH_INVALID_MEMORY_RESPONSE')
  results.push({period,status:report.status,issues_recorded:count})
 }
 return results
}
