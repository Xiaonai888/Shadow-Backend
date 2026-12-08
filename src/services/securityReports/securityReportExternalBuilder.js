import {createHash} from 'node:crypto'
import {EXTERNAL_SCAN_REPOS} from './securityReportExternalPolicy.js'
import {retentionFor} from './reportPolicy.js'
const digest=v=>createHash('sha256').update(v).digest('hex')
const labels={npm_audit:'Dependency audit',codeql:'CodeQL analysis',secret_scan:'Secret scan'}
const actions={npm_audit:'Review the dependency advisory and affected version in the trusted scanner run. Apply a reviewed fix only.',codeql:'Review the code scanning finding in the trusted repository. Validate and patch through normal review.',secret_scan:'Review the trusted scanner run in a restricted environment. If confirmed, revoke and rotate the affected credential.'}
// Call only with authenticated and parsed input. Never execute commands or trigger guard playbooks.
export function buildExternalScanReport(p){
  const source=`github_${EXTERNAL_SCAN_REPOS[p.repository]}_${p.tool}`
  const title=`${labels[p.tool]} — ${p.repository.split('/')[1]}`
  // GitHub reruns get a new attempt; retries of the same delivery retain the same report ID.
  const id=digest(`external:v1:${p.repository}:${p.tool}:${p.runId}:${p.runAttempt}`)
  const findings=[]
  for(const level of ['low','moderate','high','critical']){
    const n=p.counts[level];if(!n)continue
    findings.push({id:digest(`${id}:${level}`),title:`${labels[p.tool]}: ${level} findings`,severity:level==='critical'?'critical':'warning',source,resolution:'pending',firstSeenAt:p.finishedAt,lastSeenAt:p.finishedAt,occurrences:n,description:`Scanner reported ${n} ${level} finding(s). Detailed evidence remains in the restricted GitHub scan results.`,recommendedAction:actions[p.tool]})
  }
  const status=p.outcome==='failed'?'failed':p.outcome==='partial'?'partial':p.outcome==='skipped'?'skipped':p.counts.critical?'critical':findings.length?'warning':'passed'
  const summary=`${p.repository}; ${labels[p.tool]}; run ${p.runId}, attempt ${p.runAttempt}; commit ${p.commitSha}; outcome ${p.outcome}; low ${p.counts.low}, moderate ${p.counts.moderate}, high ${p.counts.high}, critical ${p.counts.critical}. This report covers only this scanner, not overall production security.`
  return {id,title,type:p.type,source,status,startedAt:p.startedAt,finishedAt:p.finishedAt,findingsCount:findings.length,summary,...retentionFor({status,type:p.type,finishedAtMs:Date.parse(p.finishedAt),hasUnresolved:findings.length>0}),findings}
}
