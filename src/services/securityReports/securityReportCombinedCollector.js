import {createSecurityReportDailyCollector} from './securityReportDailyCollector.js'
// Adds the already implemented audit metadata checks to the existing daily collector.
// Missing metadata never becomes a clean result. No active probes or arbitrary input.
export function createSecurityReportCombinedCollector({getSecuritySupervisorSnapshot,readMetadata,readMetadataV2,clock=Date.now}={}) {
  if(typeof readMetadataV2!=='function')throw new TypeError('Metadata V2 reader required')
  const collect=createSecurityReportDailyCollector({getSecuritySupervisorSnapshot,readMetadata,clock})
  return async function combined(input={}){
    const {signal}=input; const original=await collect(input);signal?.throwIfAborted()
    let audit={status:'partial',issues:[]}
    try{const r=await readMetadataV2({signal});if(['passed','warning','critical','partial'].includes(r?.status)&&Array.isArray(r.issues)&&r.issues.length<=100)audit=r}catch{}
    signal?.throwIfAborted()
    const issues=[...original.issues,...audit.issues]
    if(issues.length>100)return {status:'failed',issues:[],summary:'Daily check exceeded the finding limit; review scanner coverage.'}
    const status=issues.some(i=>i.severity==='critical')||[original.status,audit.status].includes('critical')?'critical':[original.status,audit.status].includes('partial')?'partial':issues.length||[original.status,audit.status].includes('warning')?'warning':'passed'
    return {status,issues,summary:`${original.summary} Report audit-table and maintenance-RPC metadata=${audit.status}.`}
  }
}
