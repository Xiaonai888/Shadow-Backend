import {EXTERNAL_SCAN_REPOS,EXTERNAL_SCAN_TOOLS,EXTERNAL_SCAN_TYPES,EXTERNAL_SCAN_MAX_AGE_MS,EXTERNAL_SCAN_CLOCK_SKEW_MS,externalScanError} from './securityReportExternalPolicy.js'
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k))
const validIso=v=>typeof v==='string'&&v.length===24&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
const validCount=v=>Number.isSafeInteger(v)&&v>=0&&v<=100000
const reject=()=>{throw externalScanError('EXTERNAL_SCAN_PAYLOAD_INVALID',400)}
// Only counts, provenance and status accepted. Never ingest SARIF, secrets, arbitrary logs, URLs or code.
export function parseExternalScan(rawBody,{repo,now=Date.now()}={}){
  let p
  try{p=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(rawBody))}catch{reject()}
  if(!exact(p,['version','repository','tool','type','runId','runAttempt','commitSha','startedAt','finishedAt','outcome','counts']))reject()
  if(p.version!==1||p.repository!==repo||!Object.hasOwn(EXTERNAL_SCAN_REPOS,repo)||!EXTERNAL_SCAN_TOOLS.includes(p.tool)||!EXTERNAL_SCAN_TYPES.includes(p.type))reject()
  if(typeof p.runId!=='string'||!/^[1-9]\d{0,19}$/.test(p.runId)||!Number.isInteger(p.runAttempt)||p.runAttempt<1||p.runAttempt>1000||typeof p.commitSha!=='string'||!/^[a-f0-9]{40}$/.test(p.commitSha))reject()
  if(!validIso(p.startedAt)||!validIso(p.finishedAt))reject()
  const start=Date.parse(p.startedAt),end=Date.parse(p.finishedAt)
  if(start>end||end-start>EXTERNAL_SCAN_MAX_AGE_MS||end<now-EXTERNAL_SCAN_MAX_AGE_MS||end>now+EXTERNAL_SCAN_CLOCK_SKEW_MS)reject()
  if(!['complete','partial','failed','skipped'].includes(p.outcome)||!exact(p.counts,['low','moderate','high','critical'])||!Object.values(p.counts).every(validCount))reject()
  if(p.outcome==='skipped'&&Object.values(p.counts).some(Boolean))reject()
  // A failed tool may have reported some findings before failing; retain both facts.
  return Object.freeze({...p,counts:Object.freeze({...p.counts})})
}
