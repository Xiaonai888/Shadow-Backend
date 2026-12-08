import { FILTER_STATUSES, validateReportId } from './reportStorageContract.js'
import { validateSecurityReportActor } from './securityReportRpc.js'
export const EXPORT_POLICY = Object.freeze({ maxReports:2000, maxFindings:2000, pageSize:200, maxBytes:32*1024*1024, maxArchiveBytes:12*1024*1024, maxJobs:10, ttlMs:86400000, timeoutMs:60000, estimatedJobMb:48 })
export const EXPORT_TYPES = Object.freeze({xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',zip:'application/zip'})
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
export function exportError(code,message){return Object.assign(new Error(message),{code})}
export function parseExportScope(input={}) {
  if(!input||typeof input!=='object'||Array.isArray(input)||!Object.hasOwn(EXPORT_TYPES,input.format)) throw new TypeError('Invalid security export format')
  if(Object.keys(input).some(k=>!['format','reportId','status','days'].includes(k))) throw new TypeError('Invalid export request')
  if(input.reportId!==undefined){if(input.status!==undefined||input.days!==undefined)throw new TypeError('Choose a report or filters');return {format:input.format,reportId:validateReportId(input.reportId)}}
  const {format,status='all',days=30}=input
  if(!FILTER_STATUSES.includes(status)||![7,30,90,180,365].includes(days))throw new TypeError('Invalid export filters')
  return {format,status,days}
}
export function checkExportOwner(owner){return validateSecurityReportActor(owner)}
export function checkExportJobId(id){if(typeof id!=='string'||!UUID.test(id))throw new TypeError('Invalid export job ID');return id}
export function exportCheckpoint(signal){signal?.throwIfAborted()}
