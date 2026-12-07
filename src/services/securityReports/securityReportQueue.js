// Bounded in-process staging only. Database remains the durable store.
export function createSecurityReportQueue({repository,capacity=100,batchSize=10,clock=Date.now}={}) {
  if(typeof repository?.store!=='function'||!Number.isInteger(capacity)||capacity<1||capacity>500||!Number.isInteger(batchSize)||batchSize<1||batchSize>capacity) throw new TypeError('Invalid report queue configuration')
  const pending=new Map()
  let active=null, inflight=null, dropped=0, failures=0, stored=0, lastSuccessAt=null, lastFailureAt=null
  function enqueue(report) {
    if(!report || typeof report.id!=='string') return false
    if(pending.has(report.id)||inflight===report.id) return true
    if(pending.size+(inflight?1:0)>=capacity) {
      // Reserve remaining capacity for higher severity without hiding any loss.
      const replace=report.status==='critical'?[...pending].find(([,r])=>r.status!=='critical'):null
      dropped++
      if(!replace) return false
      pending.delete(replace[0])
    }
    pending.set(report.id,report)
    return true
  }
  async function drain() {
    for(let i=0;i<batchSize&&pending.size;i++) {
      const entry=[...pending].find(([,r])=>r.status==='critical')??pending.entries().next().value
      const [id,report]=entry
      pending.delete(id);inflight=id
      try {
        await repository.store(report)
        stored++;lastSuccessAt=clock()
      } catch {
        failures++;lastFailureAt=clock()
        // Keep the same id for a retry; stop the batch to avoid retry storms.
        pending.set(id,report)
        return
      } finally {inflight=null}
    }
  }
  function flush() {
    if(active) return active
    active=Promise.resolve().then(drain).finally(()=>{active=null})
    return active
  }
  function snapshot() {return {pending:pending.size,inflight:inflight!==null,flushing:active!==null,dropped,failures,stored,lastSuccessAt,lastFailureAt,capacity}}
  return Object.freeze({enqueue,flush,snapshot})
}
