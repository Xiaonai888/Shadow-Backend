import { createHash } from 'node:crypto'
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const canonicalRows = (rows, fields) => rows.map(row => JSON.stringify(fields.map(field => row?.[field] ?? null))).sort()
const DAY = 86400000
// Only complete observations establish or change a baseline. No raw config or tokens in event history.
export function createConfigurationHistory({ retentionMs = 30 * DAY, maxEvents = 200, checkpoint = null } = {}) {
  const baseline = new Map(); let events = []
  const allowedScopes = new Set(['cloudflare_routes','cloudflare_dns','reader_vercel','admin_vercel','render'])
  const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
  if (checkpoint !== null) {
    if (checkpoint?.version !== 1 || !Array.isArray(checkpoint.baseline) || checkpoint.baseline.length > allowedScopes.size || !Array.isArray(checkpoint.events) || checkpoint.events.length > 200) throw new Error('INVALID_CONFIGURATION_CHECKPOINT')
    for (const row of checkpoint.baseline) {
      if (!allowedScopes.has(row?.scope) || baseline.has(row.scope) || !validHash(row.hash) || !Number.isFinite(row.time)) throw new Error('INVALID_CONFIGURATION_CHECKPOINT')
      baseline.set(row.scope,{hash:row.hash,time:row.time})
    }
    events = checkpoint.events.map(e => {
      if (e?.type !== 'CONFIGURATION_CHANGED' || !allowedScopes.has(e.scope) || !Number.isFinite(Date.parse(e.at)) || !validHash(e.fingerprint) || !validHash(e.previous_fingerprint)) throw new Error('INVALID_CONFIGURATION_CHECKPOINT')
      return {type:e.type,scope:e.scope,at:e.at,previous_fingerprint:e.previous_fingerprint,fingerprint:e.fingerprint}
    })
  }
  function observe({ configuration = {}, deployments = {}, measured_at } = {}) {
    const time = Date.parse(measured_at); if (!Number.isFinite(time)) return []
    const scopes = []
    for (const [key, fields] of [['routes',['pattern','script']], ['dns',['name','type','content','proxied']]]) {
      const value = configuration[key]
      if (value?.status === 'HEALTHY' && value.complete === true && Array.isArray(value.data)) scopes.push([`cloudflare_${key}`, canonicalRows(value.data, fields)])
    }
    for (const key of ['reader_vercel','admin_vercel','render']) {
      const value = deployments[key], latest = value?.data?.latest_attempt
      if (value?.status === 'HEALTHY' && latest?.id && latest?.state) scopes.push([key,[latest.id, latest.state, latest.commit || null]])
    }
    const added = []
    for (const [scope,data] of scopes) {
      const hash = digest(data), previous = baseline.get(scope)
      if (previous && time <= previous.time) continue
      if (previous && previous.hash !== hash) added.push({ type: 'CONFIGURATION_CHANGED', scope, at: new Date(time).toISOString(), previous_fingerprint: previous.hash, fingerprint: hash })
      baseline.set(scope,{hash,time})
    }
    events.push(...added); events = events.filter(e => Date.parse(e.at) >= time - retentionMs).slice(-maxEvents)
    return structuredClone(added)
  }
  function exportCheckpoint(now = Date.now()) {
    events = events.filter(e => Date.parse(e.at) >= now - retentionMs).slice(-maxEvents)
    return {version:1,baseline:[...baseline].sort(([a],[b])=>a.localeCompare(b)).map(([scope,value])=>({scope,...value})),events:structuredClone(events)}
  }
  return { observe, exportCheckpoint, snapshot(now = Date.now()) { events = events.filter(e => Date.parse(e.at) >= now - retentionMs).slice(-maxEvents); return { storage: 'process-memory', events: structuredClone(events), observed_scopes: [...baseline.keys()] } } }
}
