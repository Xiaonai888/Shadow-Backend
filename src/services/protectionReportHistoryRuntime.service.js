import { randomUUID } from 'node:crypto'
import { createSystemUsageHistoryCache } from './systemUsageHistoryCache.service.js'
import { HISTORY_WINDOW_MS, historyRange, archiveWindow, makeProtectionArchiveRow, aggregateProtectionHistory } from './protectionReportHistoryModel.service.js'

const MAX_PENDING=4
const LOOKBACK=3
const RETRY_RETENTION_MS=60*60_000
const CLEANUP_MS=6*60*60_000
const CLEANUP_RETRY_MS=60*60_000
const iso=n=>new Date(n).toISOString()
const errorCode=(err,fallback)=>/^PROTECTION_HISTORY_(WRITE|READ|PRUNE)$/.test(err?.code||'')?err.code:fallback

// Intentionally inert until called by the existing systemUsagePersistence tick.
// readClosedWindow must synchronously return uncached evidence for [from,to):
// report.from === from, report.to === to - 1ms. It must not prune future buckets.
export function createProtectionHistoryRuntime({store,readClosedWindow,clock=Date.now,writerId=randomUUID(),enabled=()=>true}={}){
  if(!store||typeof store.write!=='function'||typeof store.read!=='function'||typeof store.prune!=='function'||typeof readClosedWindow!=='function'||typeof enabled!=='function')throw new TypeError('Invalid protection history runtime')
  const pending=new Map(),done=new Map()
  let busy=false,pruning=false,lastCleanupAttempt=null,lastCleanupSuccess=null,cleanupBacklog=false
  const health={last_tick_at:null,last_saved_at:null,last_error_code:null,last_capture_error_code:null,last_cleanup_error_code:null,last_cleanup_at:null,submitted_windows:0,skipped_windows:0,dropped_pending_windows:0,capture_failures:0}
  const status=()=>({...health,pending_windows:pending.size,cleanup_backlog:cleanupBacklog,running:busy,cleanup_running:pruning})
  function remember(end){done.set(end,true)}
  async function flushCompleted(now=clock()){
    if(busy)return {status:'busy',...status()}
    if(!enabled())return {status:'disabled',...status()}
    if(!Number.isFinite(now))throw new TypeError('Invalid tick time')
    busy=true;health.last_tick_at=iso(now);health.last_capture_error_code=null
    try{
      const end=Math.floor(now/HISTORY_WINDOW_MS)*HISTORY_WINDOW_MS
      for(const key of done.keys())if(key<=end-RETRY_RETENTION_MS)done.delete(key)
      // Queue only compact, immutable snapshots. Keep retries independent of
      // the observer's 60-minute RAM retention. No infinite backlog.
      for(let i=LOOKBACK-1;i>=0;i--){
        const slot=end-i*HISTORY_WINDOW_MS
        if(slot<HISTORY_WINDOW_MS||done.has(slot)||pending.has(slot))continue
        try{
          const bounds=archiveWindow(slot)
          const row=makeProtectionArchiveRow(readClosedWindow(bounds),{...bounds,writerId})
          if(!row){health.skipped_windows++;remember(slot);continue}
          pending.set(slot,row)
          if(pending.size>MAX_PENDING){
            const oldest=Math.min(...pending.keys())
            pending.delete(oldest);remember(oldest);health.dropped_pending_windows++
          }
        }catch{
          health.capture_failures++;health.last_capture_error_code='PROTECTION_HISTORY_CAPTURE_FAILED'
        }
      }
      if(!pending.size)return {status:health.last_capture_error_code?'capture_failed':'idle',...status(),running:false}
      const batch=[...pending.entries()]
      try{
        await store.write(batch.map(([,row])=>row))
        for(const [slot] of batch){pending.delete(slot);remember(slot)}
        health.submitted_windows+=batch.length;health.last_saved_at=iso(clock());health.last_error_code=null
        return {status:health.last_capture_error_code?'partial':'saved',...status(),running:false}
      }catch(error){
        health.last_error_code=errorCode(error,'PROTECTION_HISTORY_WRITE')
        return {status:'write_failed',...status(),running:false}
      }
    }finally{busy=false}
  }
  // Call from the same existing scheduler after flush, or its existing
  // retention hook. No interval is created here; one capped deletion per run.
  async function cleanupIfDue(now=clock()){
    if(!enabled())return {status:'disabled'}
    if(pruning)return {status:'busy'}
    if(!Number.isFinite(now))throw new TypeError('Invalid cleanup time')
    if(lastCleanupAttempt!==null&&now-lastCleanupAttempt<CLEANUP_RETRY_MS&&!cleanupBacklog)return {status:'not_due'}
    if(lastCleanupSuccess!==null&&!cleanupBacklog&&now-lastCleanupSuccess<CLEANUP_MS)return {status:'not_due'}
    // Backlog uses the next ordinary 15-minute tick, not an internal loop.
    if(cleanupBacklog&&lastCleanupAttempt!==null&&now-lastCleanupAttempt<HISTORY_WINDOW_MS)return {status:'not_due'}
    pruning=true;lastCleanupAttempt=now
    try{
      const removed=await store.prune()
      cleanupBacklog=removed===500;lastCleanupSuccess=now
      health.last_cleanup_at=iso(now);health.last_cleanup_error_code=null
      return {status:'pruned',removed,backlog:cleanupBacklog}
    }catch(error){
      cleanupBacklog=false;lastCleanupSuccess=null;health.last_cleanup_error_code=errorCode(error,'PROTECTION_HISTORY_PRUNE')
      return {status:'prune_failed',code:health.last_cleanup_error_code}
    }finally{pruning=false}
  }
  // Share the project's existing bounded history-cache implementation. Only
  // validated ranges enter this cache, and failures are NOT successful zeros.
  let activeReads=0
  const cachedRead=createSystemUsageHistoryCache({
    now:clock,maxEntries:3,maxBytes:512*1024,maxPending:2,
    historicalTtlMs:15*60_000,liveTtlMs:60_000,partialTtlMs:30_000,
    load:async input=>{
      const range=historyRange(input,clock())
      // Bound only actual storage work, not cache hits or coalesced readers.
      if(activeReads>=2)throw Object.assign(new Error('Protection history temporarily busy'),{code:'PROTECTION_HISTORY_READ'})
      activeReads++
      try{const result=await store.read(range);return aggregateProtectionHistory({...result,range})}
      finally{activeReads--}
    },
  })
  async function readHistory(input){
    const range=historyRange(input,clock())
    return {...await cachedRead({from:range.from,to:range.to}),archive_health:status()}
  }
  return {flushCompleted,cleanupIfDue,readHistory,status}
}
