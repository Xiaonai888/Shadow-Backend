import {normalizeIssue,memoryKey} from './problemMemory.js';
export function createProblemMemory({db}={}){
 if(typeof db?.rpc!=='function')throw Error('GROWTH_DB_REQUIRED');
 async function observe(report){
 const issues=report?.diagnosis?.issues;
 if(!Array.isArray(issues)||issues.length>5||!/^\d{4}-\d{2}-\d{2}$/.test(report.end))throw Error('GROWTH_INVALID_REPORT');
 const rows=issues.map(i=>({key:memoryKey(i,report.period),...normalizeIssue(i)}));
 if(new Set(rows.map(r=>r.key)).size!==rows.length)throw Error('GROWTH_DUPLICATE_ISSUE');
 if(!rows.length)return 0;
 const {data,error}=await db.rpc('observe_shadow_growth_problems_v1',{p_day:report.end,p_rows:rows});
 if(error)throw Object.assign(Error('GROWTH_MEMORY_WRITE_FAILED'),{
  code:'GROWTH_MEMORY_WRITE_FAILED',
  stage:'problem_memory',
  dbCode:error.code
});
 if(!Number.isInteger(data)||data<0||data>rows.length)throw Error('GROWTH_INVALID_MEMORY_RESPONSE');return data;
 }
 return {observe};
}
