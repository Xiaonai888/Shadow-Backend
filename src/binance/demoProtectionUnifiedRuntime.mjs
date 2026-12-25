import {createDemoProtectionRuntimeGate} from './demoProtectionRuntimeGate.mjs';
export function createDemoProtectionUnifiedRuntime({fixed,trailing,enabled=()=>false,clock=Date.now}={}) {
 if(typeof fixed?.inspect!=='function'||typeof trailing?.inspect!=='function')throw Error('INVALID_RUNTIME');
 const gate=createDemoProtectionRuntimeGate({enabled,clock});
 return Object.freeze({inspect(scope,{trailingEnabled=false}={}){return gate.run(async()=>{
 if(typeof trailingEnabled!=='boolean')return {status:'INVALID_MODE',researchOnly:true,executionAllowed:false};
 return (trailingEnabled?trailing:fixed).inspect(scope);
 });}});
}
