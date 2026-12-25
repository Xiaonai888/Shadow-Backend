// Server-only, explicit invocation. No scheduler or order adapter.
const deny = status => Object.freeze({status,researchOnly:true,executionAllowed:false});
export function createDemoProtectionHostBridge({runtime,authorize,enabled=()=>false,trailingEnabled=false}={}) {
  if(typeof runtime?.inspect!=='function'||typeof authorize!=='function'||typeof enabled!=='function'||typeof trailingEnabled!=='boolean') throw Error('INVALID_HOST_BRIDGE');
  let busy=false;
  return Object.freeze({async inspect(scope){
    if(busy)return deny('BUSY');
    busy=true;
    try {
      if(enabled()!==true)return deny('DISABLED');
      if(typeof scope?.accountId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scope.accountId)||typeof scope.reservationId!=='string'||!/^shd_[0-9a-f]{32}$/.test(scope.reservationId)||typeof scope.symbol!=='string'||!/^[A-Z0-9]{2,16}USDT$/.test(scope.symbol))return deny('INVALID_SCOPE');
      const input=Object.freeze({accountId:scope.accountId.toLowerCase(),reservationId:scope.reservationId,symbol:scope.symbol});
      if(await authorize(input)!==true)return deny('UNAUTHORIZED');
      if(enabled()!==true)return deny('DISABLED');
      const result=await runtime.inspect(input,{trailingEnabled});
      if(enabled()!==true)return deny('DISABLED');
      if(result?.researchOnly!==true||result.executionAllowed!==false||typeof result.status!=='string')return deny('INVALID_RESULT');
      return deny(result.status);
    } catch {return deny('HOST_UNAVAILABLE');} finally {busy=false;}
  }});
}
