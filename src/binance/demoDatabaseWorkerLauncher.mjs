// Dedicated process only. No imports of database credentials until enabled.
export async function launchDemoDatabaseWorker({env=process.env,readConfig,load,signals=process}={}) {
 if(typeof readConfig!=='function'||typeof load!=='function')throw Error('INVALID_LAUNCHER');
 const config=readConfig(env);
 if(!config.enabled)return {status:'DISABLED',executionAllowed:false};
 if(config.mode!=='SPOT_DEMO'||config.executionAllowed!==false)throw Error('UNSAFE_CONFIG');
 const service=await load({env,signals});
 try {
  if(await service.start()!==true)throw Error('START_DENIED');
  return {status:'RUNNING',executionAllowed:false,close:()=>service.close()};
 }catch{await service.close();throw Error('WORKER_START_FAILED');}
}
