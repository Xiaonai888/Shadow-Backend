export function workerEnabled(env=process.env){return env.SHADOW_BINANCE_WORKER_ENABLED==='true'&&env.SHADOW_BINANCE_DEMO_ENABLED==='true';}
export function validWorkerTime(t,now){return Number.isSafeInteger(t)&&Number.isSafeInteger(now)&&t>=0&&now>=0&&t>=now-900000&&t<=now+60000;}
export const workerResult=status=>Object.freeze({status,mode:'SPOT_DEMO',researchOnly:true,executionAllowed:false});
