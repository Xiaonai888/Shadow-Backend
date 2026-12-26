const metrics=['active_readers','registrations','new_readers','returning_readers','recovered_readers'];
export function normalizeIssue(issue){
 if(!metrics.includes(issue?.metric)||issue.id!==`decline_${issue.metric}`||!Number.isFinite(issue.current)||issue.current<0||!Number.isFinite(issue.previous)||issue.previous<10||issue.current>issue.previous*.9+1e-9)throw Error('GROWTH_INVALID_ISSUE');
 const change=(issue.current/issue.previous-1)*100;
 return {id:issue.id,metric:issue.metric,current:issue.current,previous:issue.previous,change_percent:Math.round(change*100)/100,priority:change<=-30?'high':'medium'};
}
export function memoryKey(issue,period){if(!['daily','weekly','monthly'].includes(period))throw Error('GROWTH_INVALID_PERIOD');return `${period}:${normalizeIssue(issue).id}`;}
