// Explicit entrypoint factory; importing this module never starts a worker.
export function createDemoDatabaseWorkerEntrypoint({startup, lifecycle, assembleRuntime, createOwner, env=process.env, client, vault, signals, clock=Date.now, fetcher=globalThis.fetch}={}) {
 if (![startup,lifecycle,assembleRuntime,createOwner].every(f=>typeof f==='function')) throw Error('INVALID_DEPENDENCIES');
 const enabled=()=>['SHADOW_BINANCE_WORKER_ENABLED','SHADOW_BINANCE_DEMO_ENABLED','SHADOW_BINANCE_SCHEDULE_ENABLED','SHADOW_BINANCE_PROCESS_OWNER_ENABLED'].every(k=>env[k]==='true');
 const service=startup({env,assemble(config){
  if(!enabled()||config.mode!=='SPOT_DEMO'||config.executionAllowed!==false)throw Error('START_BLOCKED');
  if(typeof client?.rpc!=='function'||!vault)throw Error('MISSING_DATABASE_DEPENDENCIES');
  const runtime=assembleRuntime({client,vault,accountId:config.accountId,env,enabled,clock,fetcher});
  return createOwner({runtime,env});
 }});
 return lifecycle({startup:service,signals});
}
