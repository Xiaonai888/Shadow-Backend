export function authorAutoPostSchedulerEnabled(env=process.env){
 return env.AUTHOR_AUTO_POST_WORKER_ENABLED==='true'&&env.AUTHOR_AUTO_POST_SCHEDULER_ENABLED==='true'
}
export function authorAutoPostNextScan(outcome,failures=0){
 if(failures>0)return Math.min(300000,60000*2**Math.min(3,failures-1))
 if(outcome?.state==='busy')return 60000
 if(outcome?.state==='ok'&&outcome.more)return 10000
 return 300000
}
