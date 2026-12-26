import { GROWTH_POLICY, cambodiaDay, shiftDay } from './growthConfig.js'
import { checkedGrowthQuery, createGrowthTask, growthError } from './dailySnapshot.service.js'

// Existing scheduler should call runDaily() at its daily maintenance tick.
// Importing this file never starts a timer, sends a request or deletes data.
export function createSnapshotCleanupService({db,clock=Date.now}={}) {
  if(typeof db?.rpc!=='function') throw new TypeError('GROWTH_DB_REQUIRED')
  const task=createGrowthTask('snapshot_cleanup',clock)
  let completedDay=null
  function runDaily() {
    const day=cambodiaDay(clock())
    if(completedDay===day) return Promise.resolve(Object.freeze({status:'already_completed',day}))
    return task(day,async signal=>{
      const data=await checkedGrowthQuery(db.rpc('cleanup_shadow_growth_snapshots_v1'),'snapshot_cleanup',signal)
      const cutoff=shiftDay(day,-GROWTH_POLICY.retentionDays)
      const validCount=v=>Number.isSafeInteger(v)&&v>=0&&v<=100
      if (!data||data.cutoff!==cutoff||!validCount(data.snapshots_deleted)||!validCount(data.retention_deleted)
          || !['busy','completed'].includes(data.status)
          || (data.status==='completed'&&typeof data.more_pending!=='boolean')
          || (data.status==='busy'&&(data.more_pending!==null||data.snapshots_deleted!==0||data.retention_deleted!==0)))
        throw growthError('GROWTH_INVALID_CLEANUP','snapshot_cleanup')
      if(data.status==='completed') completedDay=day
      // Busy is explicit; backlog is reported, never drained in a tight loop.
      return Object.freeze({day,status:data.status,cutoff,snapshots_deleted:data.snapshots_deleted,
        retention_deleted:data.retention_deleted,more_pending:data.more_pending})
    })
  }
  return Object.freeze({runDaily})
}
