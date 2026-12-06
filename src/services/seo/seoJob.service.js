import { validSeoSourceRevision, exactFields } from './seoSourcePolicy.service.js'

export const SEO_JOB_MODES = Object.freeze(['begin','reconcile','drain','activate','publish-full','publish-incremental'])
const MAINTENANCE = new Set(['begin','reconcile','drain'])
const ACTIVATION = new Set(['busy','capture_missing','reconcile_required','drain_required','already_ready','ready'])
const fail = code => Object.assign(new Error(code),{code})

// One trusted, explicit job at a time per process. The database advisory lock
// and R2 CAS remain the cross-process protections; no distributed job lock here.
// No timer, automatic retries, web route, raw acknowledgement or caller data.
export function createSeoJob({maintenance,activate,getPublisher}={}) {
  if (typeof maintenance?.run!=='function'||typeof activate!=='function'||typeof getPublisher!=='function') throw fail('SEO_JOB_DEPENDENCIES')
  let running=false
  return Object.freeze({async run(mode){
    if(!SEO_JOB_MODES.includes(mode))throw fail('SEO_JOB_MODE')
    if(running)return {status:'busy'}
    running=true
    try {
      if(MAINTENANCE.has(mode))return await maintenance.run({mode,batchSize:100,maxCalls:mode==='begin'?1:4})
      if(mode==='activate') {
        const result=await activate()
        if(!exactFields(result,['status'])||!ACTIVATION.has(result.status))throw fail('SEO_JOB_ACTIVATION_REPLY')
        return result
      }
      const publisher=await getPublisher()
      if(typeof publisher?.run!=='function')throw fail('SEO_JOB_PUBLISHER_DISABLED')
      // Finish bounded pending work before publishing. Incomplete drain does not
      // authorize publication. A mutation can still race after this check; the
      // separate invalidation delivery is required before production enablement.
      const drained=await maintenance.run({mode:'drain',batchSize:100,maxCalls:4})
      if(drained?.status==='busy'||drained?.status==='budget')return {status:'pending_drain',drainStatus:drained.status}
      if(drained?.status!=='done')throw fail('SEO_JOB_DRAIN_REPLY')
      const result=await publisher.run(mode==='publish-full'?'full':'incremental')
      if(['busy','conflict','full_required'].includes(result?.status))return {status:result.status}
      if(!['published','unchanged'].includes(result?.status)||!validSeoSourceRevision(result.ackRevision))throw fail('SEO_JOB_PUBLISH_REPLY')
      // Prune only a revision confirmed by the publisher. One bounded call,
      // only after a changed/renewed manifest. Failed maintenance must not hide
      // the successful publication; a future successful publish can prune again.
      let retention='skipped'
      if(result.status==='published') {
        try {
          const pruned=await maintenance.run({mode:'prune',batchSize:100,maxCalls:1,ackRevision:result.ackRevision})
          retention=['done','budget','busy'].includes(pruned?.status)?pruned.status:'failed'
        }catch{retention='failed'}
      }
      return {status:result.status,ackRevision:result.ackRevision,written:result.written,retention}
    } finally {running=false}
  }})
}
