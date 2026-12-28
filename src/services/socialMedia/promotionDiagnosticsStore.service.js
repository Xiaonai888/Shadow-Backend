// Database adapter contract for the next migration batch. No calls at import time.
export function createPromotionDiagnosticsStore(db){
  if(typeof db?.rpc!=='function')throw new TypeError('db.rpc required');
  async function rpc(name,args={}){const {data,error}=await db.rpc(name,args);if(error)throw new Error('DIAGNOSTICS_STORAGE_FAILED',{cause:error});return data;}
  return {readSettings:()=>rpc('promotion_diagnostics_settings_v1'),writeBatch:batch=>rpc('promotion_diagnostics_record_v1',{p_batch:batch})};
}
