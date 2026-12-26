import { HISTORY_MAX_ROWS, HISTORY_MAX_BYTES } from './protectionReportHistoryModel.service.js'

const TABLE='protection_report_history_v1'
const PRUNE='prune_protection_report_history_v1'
const TIMEOUT_MS=8000
const maxWrite=4
const safeDbCode=error=>/^[A-Z0-9_]{1,32}$/.test(String(error?.code||''))?String(error.code):'UNKNOWN'
function failure(operation,error){
  // Never pass provider errors (may contain configuration/credentials) to UI.
  const code=safeDbCode(error)
  return Object.assign(new Error('Protection history '+operation+' unavailable'),{code:'PROTECTION_HISTORY_'+operation.toUpperCase(),source_code:code})
}
async function checked(operation,job){
  let result
  try{result=await job()}catch(error){throw failure(operation,error)}
  if(!result||result.error)throw failure(operation,result?.error)
  return result.data
}

// Uses the existing server-only Supabase service-role client injected by the
// scheduled persistence caller. No new connection, worker, or per-request write.
export function createProtectionHistoryStore(client){
  if(typeof client?.from!=='function'||typeof client?.rpc!=='function')throw new TypeError('Missing existing Supabase client')
  return {
    async write(rows){
      if(!Array.isArray(rows)||rows.length>maxWrite||rows.some(r=>!r?.payload||Buffer.byteLength(JSON.stringify(r.payload),'utf8')>HISTORY_MAX_BYTES))throw new TypeError('Invalid archive batch')
      if(!rows.length)return {submitted:0}
      await checked('write',()=>client.from(TABLE).upsert(rows,{onConflict:'window_start,writer_id',ignoreDuplicates:true}).abortSignal(AbortSignal.timeout(TIMEOUT_MS)))
      // Conflict means the original immutable snapshot already exists; retry
      // after an ambiguous network failure is safe. Do not claim inserts.
      return {submitted:rows.length}
    },
    async read(range){
      const data=await checked('read',()=>client.from(TABLE)
        .select('window_start,window_end,writer_id,payload')
        .gte('window_start',range.from).lt('window_start',range.to).lte('window_end',range.to)
        .order('window_start',{ascending:true}).order('writer_id',{ascending:true})
        .limit(HISTORY_MAX_ROWS+1).abortSignal(AbortSignal.timeout(TIMEOUT_MS)))
      if(!Array.isArray(data)||data.length>HISTORY_MAX_ROWS+1)throw failure('read')
      return {rows:data.slice(0,HISTORY_MAX_ROWS),truncated:data.length>HISTORY_MAX_ROWS}
    },
    async prune(){
      const data=await checked('prune',()=>client.rpc(PRUNE).abortSignal(AbortSignal.timeout(TIMEOUT_MS)))
      if(!Number.isInteger(data)||data<0||data>500)throw failure('prune')
      return data
    },
  }
}
