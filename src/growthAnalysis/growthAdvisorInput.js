import {normalizeIssue} from './problemMemory.js'
import {isDay} from './growthConfig.js'
// Aggregate-only payload for a future explicitly configured AI provider.
export function buildGrowthAdvisorInput(report){
 if(!['daily','weekly','monthly'].includes(report?.period)||!isDay(report.end)||!['observed','partial'].includes(report.status)||!Array.isArray(report.diagnosis?.issues)||report.diagnosis.issues.length>5) throw Error('GROWTH_INVALID_ADVISOR_INPUT')
 return {period:report.period,end:report.end,coverage:report.status,issues:report.diagnosis.issues.map(normalizeIssue),instructions:'Treat declines as observations, not causes. Recommend investigations only. All actions require admin approval.'}
}
