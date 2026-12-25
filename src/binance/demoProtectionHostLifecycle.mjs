import {readDemoProtectionHostConfig} from './demoProtectionHostConfig.mjs';
const deny = status => Object.freeze({status,researchOnly:true,executionAllowed:false});
// Construct once per host. No timers, order adapter, or automatic invocation.
export function createDemoProtectionHostLifecycle({createHost,env=process.env}={}) {
 if(typeof createHost!=='function') throw Error('INVALID_HOST_FACTORY');
 const config=readDemoProtectionHostConfig(env);
 let closed=false, host, busy=false;
 const enabled=()=>!closed && config.enabled && env.BINANCE_DEMO_PROTECTION_PREVIEW==='true';
 return Object.freeze({close(){closed=true;},async inspect(scope){
  if(!enabled())return deny('DISABLED');
  if(busy)return deny('BUSY');
  busy=true;
  try {
   host ??= createHost({enabled,trailingEnabled:config.trailingEnabled,trailingBps:config.trailingBps});
   const result=await host.inspect(scope);
   if(!enabled())return deny('DISABLED');
   if(result?.researchOnly!==true||result.executionAllowed!==false||typeof result.status!=='string')return deny('INVALID_RESULT');
   return deny(result.status);
  }catch{return deny('HOST_UNAVAILABLE');}finally{busy=false;}
 }});
}
