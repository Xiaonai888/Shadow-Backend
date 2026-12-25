export function createDemoProtectionRuntimeGate({enabled=()=>false,clock=Date.now,cooldownMs=5000}={}) {
 if (!Number.isSafeInteger(cooldownMs)||cooldownMs<5000||cooldownMs>60000) throw Error('INVALID_COOLDOWN');
 let busy=false,last=null;
 return Object.freeze({async run(task){
 const deny=status=>({status,researchOnly:true,executionAllowed:false});
 try {if(enabled()!==true)return deny('DISABLED'); const now=clock();
 if(!Number.isSafeInteger(now)||now<0)return deny('INVALID_CLOCK');
 if(busy)return deny('BUSY'); if(last!==null&&now-last<cooldownMs)return deny('COOLDOWN');
 busy=true;last=now;
 try {const result=await task();if(enabled()!==true)return deny('DISABLED');return result?.researchOnly===true&&result.executionAllowed===false?result:deny('INVALID_RESULT');} finally {busy=false;}
 }catch{return deny('RUNTIME_UNAVAILABLE');}
 }});
}
