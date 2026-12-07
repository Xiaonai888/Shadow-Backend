import { providerGet, unavailable, observed, safeText } from './providerRead.service.js'
import { EXPECTED_DNS, inspectWorkerRoutes, inspectDnsRecords } from './configurationGuard.js'

export async function inspectCloudflareConfiguration({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const zone = env.SHADOW_INFRA_CF_ZONE_ID, token = env.SHADOW_INFRA_CF_READ_TOKEN
  if (!token || !/^[a-f0-9]{32}$/i.test(zone || '')) return { routes: unavailable('NOT_CONFIGURED'), dns: unavailable('NOT_CONFIGURED') }
  const get = (path, query) => providerGet('cloudflare', `/zones/${zone}/${path}`, { token, query, fetchImpl })
  async function routes() {
    const response = await get('workers/routes')
    if (response.status !== 'HEALTHY') return response
    const raw = response.data
    if (raw?.success !== true || !Array.isArray(raw.result)) return unavailable('INVALID_PROVIDER_RESPONSE')
    const entries = raw.result.slice(0,1000).map(r => ({ pattern: safeText(r?.pattern, 512), script: safeText(r?.script, 128) }))
    const complete = raw.result.length <= 1000 && entries.every(r => r.pattern !== null) && !(Number(raw.result_info?.total_pages) > 1)
    const data = entries.filter(r => r.pattern !== null)
    return { ...observed(data), guard: inspectWorkerRoutes(data, { complete }), complete }
  }
  async function dns() {
    let entries = [], complete = false
    // Bounded pagination. Never expose mail records, TXT contents or unrelated DNS names.
    for (let page = 1; page <= 5; page++) {
      const response = await get('dns_records', { page, per_page: 100 })
      if (response.status !== 'HEALTHY') return response
      const raw = response.data
      if (raw?.success !== true || !Array.isArray(raw.result)) return unavailable('INVALID_PROVIDER_RESPONSE')
      entries.push(...raw.result.filter(r => Object.hasOwn(EXPECTED_DNS, String(r?.name || '').toLowerCase().replace(/\.$/, '')) && ['A','AAAA','CNAME','R2'].includes(r.type)).map(r => ({ name: r.name, type: r.type, content: safeText(r.content, 255), proxied: typeof r.proxied === 'boolean' ? r.proxied : null })))
      const pages = Number(raw.result_info?.total_pages)
      if (Number.isInteger(pages) && pages >= 0 ? page >= pages : raw.result.length < 100) { complete = true; break }
    }
    return { ...observed(entries), guard: inspectDnsRecords(entries, { complete }), complete }
  }
  const [routeResult, dnsResult] = await Promise.all([routes(), dns()])
  return { routes: routeResult, dns: dnsResult }
}
