// Record structured SQLSTATE only; never store raw RPC arguments or provider errors.
export function diagnosticRpcReason(error){
 const code=error?.code;
 return typeof code==='string' && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(code)?`RPC_${code}`:'RPC_ERROR_UNCLASSIFIED';
}
export async function observePromotionRpc({call,trace,stage,location}){
 const emit=(...args)=>{try{trace(stage,...args,location)}catch{}};
 try{const result=await call();if(result?.error)emit('failed','RPC_FAILED',diagnosticRpcReason(result.error));else emit('success','RPC_RETURNED','TRANSPORT_OK');return result;}
 catch(error){emit('failed','RPC_THROWN',diagnosticRpcReason(error));throw error;}
}
