import { createSecurityReportRpc } from './securityReportRpc.js'
const TABLES = ['resolution_audit','cleanup_audit','export_audit']
const FUNCTIONS = new Map([['resolve',true],['cleanup',true],['export_audit',true],['export_cleanup',true],['metadata_v2',false]])
function validate(rows, names, fields) {
  if (!Array.isArray(rows) || rows.length !== names.length) return null
  const byName = new Map()
  for (const row of rows) {
    if (!row || !names.includes(row.name) || byName.has(row.name) || !fields.every(k => typeof row[k] === 'boolean')) return null
    byName.set(row.name,row)
  }
  return byName
}
export function inspectSecurityReportMetadataV2(data) {
  const common = ['present','anon_access','authenticated_access']
  const tables = validate(data?.tables,TABLES,[...common,'rls','service_read','unexpected_service_write'])
  const functions = validate(data?.functions,[...FUNCTIONS.keys()],[...common,'security_definer','expected_definer','locked_search_path','service_execute','public_execute'])
  if (!tables || !functions) return {status:'partial',issues:[]}
  const issues = []
  function add(kind,name,code,severity,description) {
    issues.push({ key:`metadata:v2:${kind}:${name}:${code}`, source:'database_security', severity,
      title:`Report ${kind} ${name}: ${code.replaceAll('_',' ')}`, description,
      recommendedAction:'Review the expected report migration and database permissions. Apply reviewed changes only.' })
  }
  for (const [name,r] of tables) {
    if (!r.present) { add('table',name,'missing','warning','An expected audit table is unavailable.'); continue }
    if (r.anon_access || r.authenticated_access) add('table',name,'exposure','critical','A non-service role has effective table or column privileges.')
    if (!r.rls) add('table',name,'rls_disabled','critical','Row-level security is disabled.')
    if (r.unexpected_service_write) add('table',name,'unexpected_write','critical','The service role has direct mutation privileges on an audit table.')
    if (!r.service_read) add('table',name,'service_read_missing','warning','Expected service-role read access is unavailable.')
  }
  for (const [name,r] of functions) {
    if (!r.present) { add('function',name,'missing','warning','An expected audit or maintenance RPC is unavailable.'); continue }
    if (r.anon_access || r.authenticated_access || r.public_execute) add('function',name,'exposure','critical','A non-service role can execute a restricted report function.')
    if (r.security_definer !== FUNCTIONS.get(name) || r.expected_definer !== FUNCTIONS.get(name)) add('function',name,'privilege_mode','critical','Function privilege mode differs from the reviewed migration.')
    if (!r.locked_search_path) add('function',name,'search_path','critical','The expected empty function search path is not configured.')
    if (!r.service_execute) add('function',name,'service_execute_missing','warning','Expected service-role execution access is unavailable.')
  }
  return {status:issues.some(i=>i.severity==='critical')?'critical':issues.length?'warning':'passed',issues}
}
export function createSecurityReportMetadataV2Reader(db) {
  const call = createSecurityReportRpc(db)
  return async function read({signal}={}) {
    const result = await call('shadow_security_report_metadata_v2', {}, {signal})
    return inspectSecurityReportMetadataV2(result)
  }
}
