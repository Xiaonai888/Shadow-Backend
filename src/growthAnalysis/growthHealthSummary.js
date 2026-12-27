// Pure, aggregate-only health summary. No database reads or provider calls.
export function summarizeGrowthHealth(state){
 const last=state?.last_result;
 if(!last)return {status:'unverified',issues:[]};
 const issues=[];
 if(last.status==='failed')issues.push('daily_job_failed');
 if(last.status==='partial')issues.push('partial_report');
 for(const key of ['ai','retention','cleanup','storage_cleanup'])if(['failed','partial','busy'].includes(last[key]))issues.push(key+'_'+last[key]);
 return {status:issues.length?'attention_required':['observed'].includes(last.status)?'observed':'unverified',issues};
}
