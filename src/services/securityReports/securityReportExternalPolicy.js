// External scanner ingestion is independent of guard state and disabled by default.
export const EXTERNAL_SCAN_MAX_BYTES = 4096
export const EXTERNAL_SCAN_CLOCK_SKEW_MS = 300_000
export const EXTERNAL_SCAN_MAX_AGE_MS = 86_400_000
export const EXTERNAL_SCAN_REPOS = Object.freeze({
  'Xiaonai888/AdminDashboard': 'admin_dashboard',
  'Xiaonai888/Shadow-Backend': 'shadow_backend',
})
export const EXTERNAL_SCAN_TOOLS = Object.freeze(['npm_audit','codeql','secret_scan'])
export const EXTERNAL_SCAN_TYPES = Object.freeze(['daily_scan','weekly_scan','change_scan','targeted_scan'])
export function externalScanError(code, statusCode) {
  return Object.assign(new Error('External security report unavailable or invalid'), { code, statusCode })
}
export function externalScanPolicy(env={}) {
  const enabled=env.SHADOW_SECURITY_EXTERNAL_INGEST_ENABLED==='true'
  const keys=new Map()
  if(enabled) {
    for(const [repo,name] of [['Xiaonai888/AdminDashboard','SHADOW_SECURITY_SCAN_ADMIN_KEY'],['Xiaonai888/Shadow-Backend','SHADOW_SECURITY_SCAN_BACKEND_KEY']]) {
      const value=env[name]
      // 32 random bytes encoded as hex; do not use existing admin/JWT secrets.
      if(typeof value!=='string'||!/^[a-f0-9]{64}$/i.test(value)||new Set(value.toLowerCase()).size<8) throw externalScanError('EXTERNAL_SCAN_CONFIG_INVALID',503)
      keys.set(repo,Buffer.from(value,'hex'))
    }
    if(keys.get('Xiaonai888/AdminDashboard').equals(keys.get('Xiaonai888/Shadow-Backend'))) throw externalScanError('EXTERNAL_SCAN_CONFIG_INVALID',503)
  }
  return Object.freeze({enabled,keyFor(repo){const key=keys.get(repo);return key?Buffer.from(key):null}})
}
