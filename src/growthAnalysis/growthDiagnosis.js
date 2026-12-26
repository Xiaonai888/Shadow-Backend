// Signals are descriptive, not causal conclusions.
export function diagnoseGrowth(current,previous){
 const issues=[]; const unavailable=[];
 for(const key of ['active_readers','registrations','new_readers','returning_readers','recovered_readers']){
 const a=current[key]?.mean,b=previous[key]?.mean;
 if(!Number.isFinite(a)||!Number.isFinite(b)||b<10){unavailable.push(key);continue}
 const change=(a-b)/b*100;
 if(change<=-10)issues.push({id:`decline_${key}`,metric:key,current:a,previous:b,change_percent:Math.round(change*100)/100,priority:change<=-30?'high':'medium',confidence:'observed_signal',cause:null});
 }
 return {issues:issues.sort((a,b)=>a.change_percent-b.change_percent||a.id.localeCompare(b.id)),unavailable};
}
