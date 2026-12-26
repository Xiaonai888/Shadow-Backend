import {normalizeIssue} from './problemMemory.js';
const checks={active_readers:'Compare acquisition, reading errors and update frequency.',registrations:'Compare traffic sources and registration funnel failures.',new_readers:'Inspect first-reading conversion and onboarding.',returning_readers:'Compare update cadence and repeat-reading cohorts.',recovered_readers:'Inspect reactivation reach and eligible inactive cohorts.'};
export function advise(report){
 if(!Array.isArray(report?.diagnosis?.issues)||report.diagnosis.issues.length>5)throw Error('GROWTH_INVALID_REPORT');
 return report.diagnosis.issues.map(raw=>{const issue=normalizeIssue(raw);return {issue_id:issue.id,priority:issue.priority,evidence:issue,recommendation:checks[issue.metric],cause:null,confidence:'observed_signal',status:'proposed',requires_approval:true};});
}
