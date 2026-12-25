// The existing atomic SQL reservation remains the cross-process write fence.
export function createDurableStagingRuntime({pending,coordinator,enabled=()=>false}){
 let busy=false,held=false;
 const result=status=>Object.freeze({status,executionAllowed:false});
 return async draft=>{
 if(busy)return result('BUSY');
 if(held)return result('RECONCILIATION_REQUIRED');
 busy=true;
 try{
 if(enabled()!==true)return result('DISABLED');
 const input=structuredClone(draft);
 if(await pending()!=='CLEAR')return result('RECONCILIATION_REQUIRED');
 if(enabled()!==true)return result('DISABLED');
 held=true;
 const r=await coordinator(input);
 return result(r?.status==='HELD_FOR_REVIEW'&&r.executionAllowed===false?'HELD_FOR_REVIEW':'RECONCILIATION_REQUIRED');
 }catch{return result('RECONCILIATION_REQUIRED');}finally{busy=false;}
 };
}
