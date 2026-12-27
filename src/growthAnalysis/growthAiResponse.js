export function validateGrowthAiResponse(raw,input){
 if(typeof raw!=='string'||raw.length>8000)throw Error('GROWTH_AI_INVALID_RESPONSE');
 const parsed=JSON.parse(raw);
 if(!Array.isArray(parsed?.advice)||parsed.advice.length!==input.issues.length)throw Error('GROWTH_AI_INVALID_RESPONSE');
 const seen=new Set();
 return parsed.advice.map(row=>{
 const issue=input.issues.find(i=>i.id===row?.issue_id);
 if(!issue||seen.has(issue.id)||typeof row.recommendation!=='string'||!row.recommendation.trim()||row.recommendation.length>500)throw Error('GROWTH_AI_INVALID_RESPONSE');
 seen.add(issue.id);
 return {issue_id:issue.id,priority:issue.priority,evidence:issue,recommendation:row.recommendation.trim(),cause:null,confidence:'observed_signal',status:'proposed',requires_approval:true};
 });
}
