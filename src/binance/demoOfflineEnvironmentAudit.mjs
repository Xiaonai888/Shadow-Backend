const flags=Object.freeze(['SHADOW_BINANCE_WORKER_ENABLED','SHADOW_BINANCE_DEMO_ENABLED','SHADOW_BINANCE_SCHEDULE_ENABLED','SHADOW_BINANCE_PROCESS_OWNER_ENABLED','SHADOW_BINANCE_RECOVERY_ENABLED']);
// Strict deployment audit: unset or explicit false only. Never returns secret values.
export function auditOfflineEnvironment(env={}){
 const unsafe=flags.filter(k=>env[k]!==undefined&&env[k]!=='false');
 return Object.freeze({status:unsafe.length?'BLOCKED':'DISABLED',unsafe:Object.freeze(unsafe),executionAllowed:false});
}
