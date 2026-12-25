// Explicit opt-in for the dedicated Spot Demo research process.
export function readDemoWorkerStartupConfig(env=process.env){
 const enabled=['SHADOW_BINANCE_WORKER_ENABLED','SHADOW_BINANCE_DEMO_ENABLED','SHADOW_BINANCE_SCHEDULE_ENABLED','SHADOW_BINANCE_PROCESS_OWNER_ENABLED'].every(k=>env[k]==='true');
 if(!enabled)return Object.freeze({enabled:false});
 const id=env.SHADOW_BINANCE_RESEARCH_ACCOUNT_ID;
 const secret=env.SHADOW_BINANCE_WORKER_SECRET;
 if(typeof id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)||typeof secret!=='string'||!/^[A-Za-z0-9+/]{43}=$/.test(secret)||Buffer.from(secret,'base64').toString('base64')!==secret)throw Error('INVALID_WORKER_STARTUP_CONFIG');
 return Object.freeze({enabled:true,accountId:id.toLowerCase(),mode:'SPOT_DEMO',executionAllowed:false});
}
