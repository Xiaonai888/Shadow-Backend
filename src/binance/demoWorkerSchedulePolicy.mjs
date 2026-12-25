export const INTERVAL_MS=300000;
export function scheduledSlot(now){
 if(!Number.isSafeInteger(now)||now<0)throw Error('INVALID_CLOCK');
 return Math.floor(now/INTERVAL_MS)*INTERVAL_MS;
}
export function workerScheduleEnabled(env=process.env){return env.SHADOW_BINANCE_SCHEDULE_ENABLED==='true'&&env.SHADOW_BINANCE_WORKER_ENABLED==='true'&&env.SHADOW_BINANCE_DEMO_ENABLED==='true';}
