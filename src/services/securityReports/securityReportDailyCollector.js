import {inspectSupervisorSnapshot} from './supervisorSnapshot.js'
import {inspectSecurityReportMetadata} from './securityReportMetadataChecks.js'
// Matches Batch 07 collect({localDay, signal}) contract. No active probing,
// no media reads, no mutation, no new guard, and no repeated Supervisor health check.
export function createSecurityReportDailyCollector({getSecuritySupervisorSnapshot,readMetadata,clock=Date.now}={}) {
  if(typeof getSecuritySupervisorSnapshot!=='function'||typeof readMetadata!=='function') throw new TypeError('Security check sources required')
  return async function collect({signal}={}){
    signal?.throwIfAborted()
    let guard={status:'partial',issues:[]},metadata={status:'partial',issues:[]}
    try{guard=inspectSupervisorSnapshot(getSecuritySupervisorSnapshot(),clock())}catch{/* unavailable is not healthy */}
    try{metadata=inspectSecurityReportMetadata(await readMetadata({signal}))}catch{/* unavailable is not passed */}
    signal?.throwIfAborted()
    const issues=[...guard.issues,...metadata.issues]
    const incomplete=guard.status==='partial'||metadata.status==='partial'
    const status=issues.some(i=>i.severity==='critical')?'critical':incomplete?'partial':issues.length?'warning':'passed'
    return {status,issues,summary:`Scoped read-only checks: existing Supervisor snapshot=${guard.status}; report-storage RLS and permissions=${metadata.status}. ${incomplete?'Some checks were unavailable or incomplete. ':''}Source code, dependency vulnerabilities, Cloudflare, other database tables, and active penetration testing are not covered by this run.`}
  }
}
