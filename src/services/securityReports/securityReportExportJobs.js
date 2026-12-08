import { randomUUID } from 'node:crypto'
import { open } from 'node:fs/promises'
import { EXPORT_POLICY as P,parseExportScope,checkExportOwner,checkExportJobId,exportError } from './securityReportExportPolicy.js'
import { prepareSecurityReportExport } from './securityReportExportFile.js'
// Process-local, bounded temporary exports. Only trusted, authorized routes may call.
// No auto-start, no request-time cleanup on GET, no reuse of Resource Cost storage.
export function createSecurityReportExportJobs({collect,audit,admit,prepare=prepareSecurityReportExport,clock=Date.now}={}){
  if(typeof collect!=='function'||typeof audit?.record!=='function'||typeof admit!=='function'||typeof prepare!=='function')throw new TypeError('Export dependencies required')
  const jobs=new Map();let active=null,cleaning=false
  const view=j=>({id:j.id,format:j.format,status:clock()>=j.expires&&j.status!=='running'?'expired':j.status,progress:j.progress,size_bytes:j.size??null,created_at:new Date(j.created).toISOString(),expires_at:new Date(j.expires).toISOString(),download_ready:j.status==='ready'&&clock()<j.expires&&!!j.file})
  const event=(j,action,sizeBytes=null)=>audit.record({eventId:randomUUID(),jobId:j.id,actorId:j.owner,format:j.format,action,sizeBytes})
  function find(owner,id){checkExportOwner(owner);checkExportJobId(id);const j=jobs.get(id);if(!j||j.owner!==owner)throw exportError('SECURITY_EXPORT_JOB_NOT_FOUND','Export job not found');return j}
  async function checkpoint(){const result=await admit({jobType:'security_report_export',estimatedJobMb:P.estimatedJobMb});if(result?.allowed!==true||result.warning===true||result.active_manga_upload===true)throw exportError('SECURITY_EXPORT_DEFERRED','Server is busy; retry export later')}
  async function run(j){const signal=AbortSignal.timeout(P.timeoutMs);let file=null
    try{await checkpoint();j.status='running';j.progress=10;await event(j,'running');signal.throwIfAborted();const data=await collect(j.scope,{signal,checkpoint});j.progress=60;file=await prepare({format:j.format,data,signal,checkpoint});if(!Number.isSafeInteger(file?.size)||file.size<1||file.size>P.maxBytes)throw exportError('SECURITY_EXPORT_TOO_LARGE','Invalid export size');signal.throwIfAborted();await event(j,'ready',file.size);j.file=file;j.size=file.size;j.status='ready';j.progress=100;j.expires=clock()+P.ttlMs;file=null}
    catch(error){if(file)await file.cleanup().catch(()=>{});j.status=error?.code==='SECURITY_EXPORT_DEFERRED'?'deferred':'failed';j.progress=0;j.errorCode=error?.code==='SECURITY_EXPORT_SCOPE_TOO_LARGE'?'SECURITY_EXPORT_SCOPE_TOO_LARGE':null;try{await event(j,j.status)}catch{j.auditFailed=true}}
    finally{active=null}
  }
  return Object.freeze({
    async start(owner,input){checkExportOwner(owner);const scope=parseExportScope(input);if(active||jobs.size>=P.maxJobs)throw exportError('SECURITY_EXPORT_BUSY','Export capacity reached; retry later');const now=clock(),j={id:randomUUID(),owner,format:scope.format,scope,status:'queued',progress:0,created:now,expires:now+P.ttlMs};active=j.id;jobs.set(j.id,j)
      try{await event(j,'requested')}catch{jobs.delete(j.id);active=null;throw exportError('SECURITY_EXPORT_AUDIT_FAILED','Export audit unavailable')}
      void run(j);return view(j)},
    get(owner,id){return view(find(owner,id))},
    list(owner,limit=10){checkExportOwner(owner);if(!Number.isInteger(limit)||limit<1||limit>P.maxJobs)throw new TypeError('Invalid export list limit');return [...jobs.values()].filter(j=>j.owner===owner).sort((a,b)=>b.created-a.created).slice(0,limit).map(view)},
    async acquireDownload(owner,id){const j=find(owner,id);if(!view(j).download_ready)throw exportError('SECURITY_EXPORT_NOT_READY','Export is not ready or has expired');const handle=await open(j.file.path,'r');try{const st=await handle.stat();if(!st.isFile()||st.size!==j.size||!view(j).download_ready)throw exportError('SECURITY_EXPORT_NOT_READY','Export is no longer available');let closed=false,recorded=false;return {size:j.size,contentType:j.file.contentType,filename:`shadow-security-report-${j.id}.${j.format}`,stream:handle.createReadStream({autoClose:false,highWaterMark:64*1024}),async close(){if(!closed){closed=true;await handle.close()}},async recordDownloaded(){if(recorded)return;await event(j,'downloaded',j.size);recorded=true}}}catch(e){await handle.close().catch(()=>{});throw e}},
    async cleanupExpired(){if(cleaning)return {status:'busy'};cleaning=true;let removed=0,failed=0;try{for(const j of jobs.values()){if(j.id===active||clock()<j.expires)continue;try{if(j.file)await j.file.cleanup();j.file=null;j.status='expired';try{await event(j,'expired')}catch{failed++}jobs.delete(j.id);removed++}catch{failed++}}return {status:failed?'partial':'completed',removed,failed}}finally{cleaning=false}},
    snapshot(){return {active:Boolean(active),jobs:jobs.size,auditFailures:[...jobs.values()].filter(j=>j.auditFailed).length}}
  })
}
