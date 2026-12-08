import {securityReportRuntimePolicy} from './securityReportRuntimePolicy.js'
import {createSecurityReportBoundedWriter} from './securityReportBoundedWriter.js'
import {createSecurityReportCombinedCollector} from './securityReportCombinedCollector.js'
import {createSecurityReportMaintenanceRuntime} from './securityReportMaintenanceRuntime.js'
import {createSecurityReportAdmission,dailyScanWindow} from './securityReportSchedulePolicy.js'
import {createSecurityReportScheduleRepository} from './securityReportScheduleRepository.js'
import {createSecurityReportRecordingRuntime} from './securityReportRecordingRuntime.js'
import {createSecurityReportDailyScheduler} from './securityReportDailyScheduler.js'
import {createSecurityReportMetadataReader} from './securityReportMetadataReader.js'
import {createSecurityReportMetadataV2Reader} from './securityReportMetadataV2.js'
import {createSecurityReportCleanupService} from './securityReportCleanupService.js'
import {createSecurityReportExportAuditRepository} from './securityReportExportAuditRepository.js'
import {createSecurityReportExportData} from './securityReportExportData.js'
import {createSecurityReportExportJobs} from './securityReportExportJobs.js'
import {createSecurityReportQueries} from './securityReportQueries.js'
import {createSecurityReportResolutionRepository} from './securityReportResolutionRepository.js'
// Single composition root. Caller supplies existing trusted services. No startup
// effects at import; no new guards; API routes must independently authorize calls.
export function createSecurityReportsRuntime({db,subscribeSecurityEvents,getSecuritySupervisorSnapshot,evaluateHeavyJobAdmission,env={},clock=Date.now}={}){
  const policy=securityReportRuntimePolicy(env),admission=createSecurityReportAdmission(evaluateHeavyJobAdmission)
  const repository=createSecurityReportBoundedWriter(db)
  const recording=createSecurityReportRecordingRuntime({db,repository,subscribeSecurityEvents,getSecuritySupervisorSnapshot,canFlush:admission.canFlush,clock})
  const collect=createSecurityReportCombinedCollector({getSecuritySupervisorSnapshot,readMetadata:createSecurityReportMetadataReader(db),readMetadataV2:createSecurityReportMetadataV2Reader(db),clock})
  const daily=createSecurityReportDailyScheduler({repository:createSecurityReportScheduleRepository(db),collect,canScan:admission.canScan,clock,minute:policy.dailyMinute,enabled:policy.enabled})
  const exports=createSecurityReportExportJobs({collect:createSecurityReportExportData({db,clock}),audit:createSecurityReportExportAuditRepository(db),admit:evaluateHeavyJobAdmission,clock})
  const maintenance=createSecurityReportMaintenanceRuntime({cleanup:createSecurityReportCleanupService({db,canCleanup:admission.canScan}),exportJobs:exports,canCleanup:admission.canScan,policy,clock})
  const queries=createSecurityReportQueries(db,{clock}),resolution=createSecurityReportResolutionRepository(db)
  let started=false,stopping=null
  function start(){
    if(!policy.enabled||started||stopping)return false
    try{if(!recording.start()||!daily.start()||!maintenance.start())throw new Error('Security reports start failed');started=true;return true}
    catch{void stop();return false}
  }
  function stop(){if(stopping)return stopping;started=false;stopping=Promise.allSettled([recording.stop(),daily.stop(),maintenance.stop()]).finally(()=>{stopping=null});return stopping}
  const snapshot=()=>({enabled:policy.enabled,started,recording:recording.snapshot(),daily:daily.snapshot(),maintenance:maintenance.snapshot(),exports:exports.snapshot(),nextScheduledAt:policy.enabled?dailyScanWindow(clock(),policy.dailyMinute).nextScheduledAt:null})
  return Object.freeze({start,stop,snapshot,queries,resolution,exports})
}
