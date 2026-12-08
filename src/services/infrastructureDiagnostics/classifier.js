// A failed probe is evidence, not proof that the provider itself is down.
export function classifyInfrastructure(probes = []) {
  const byId = new Map(probes.map(p => [p.id, p]))
  const healthy = id => byId.get(id)?.status === 'HEALTHY'
  const failed = id => byId.get(id)?.status === 'FAILED'
  const code = id => byId.get(id)?.code
  const findings = []
  function add(code, confidence, evidence, next_check) {
    findings.push({ code, confidence, evidence, next_check })
  }
  for (const name of ['reader', 'admin', 'cdn']) {
    if (failed(`${name}_dns`)) add('DNS_RESOLUTION_FAILURE', 'SUSPECTED', [`${name}_dns`], 'Check Cloudflare DNS records and resolution from an independent network.')
  }
  for (const name of ['reader', 'admin']) {
    const direct = `${name}_vercel`, domain = `${name}_domain`
    if (healthy(direct) && failed(domain)) add('CUSTOM_DOMAIN_PATH_FAILURE', 'SUSPECTED', [direct, domain], 'Check Cloudflare proxy, DNS, Worker routes, TLS, and Vercel domain mapping.')
    else if (failed(direct) && failed(domain)) add('DEPLOYMENT_OR_SHARED_PATH_FAILURE', 'SUSPECTED', [direct, domain], 'Check Vercel deployment status and confirm from an external network.')
    else if (failed(domain)) add('CUSTOM_DOMAIN_UNAVAILABLE', 'SUSPECTED', [domain], 'Compare with the current Vercel deployment URL and check DNS/TLS.')
  }
  if (failed('render_health')) add('BACKEND_HEALTH_FAILURE', 'SUSPECTED', ['render_health'], 'Check Render service status, deployment, runtime logs and external connectivity.')
  if (failed('supabase_db')) add('DATABASE_QUERY_FAILURE', 'CONFIRMED_SYMPTOM', ['supabase_db'], 'Check Supabase availability, credentials, permissions and connection.')
  if (healthy('render_health') && failed('public_api') && code('public_api') !== 'CORS_ORIGIN_MISMATCH') add('PUBLIC_API_FAILURE', 'CONFIRMED_SYMPTOM', ['render_health', 'public_api'], 'Inspect backend route logs and database dependencies; health alone does not verify the API.')
  if (code('public_api') === 'CORS_ORIGIN_MISMATCH') add('PUBLIC_API_CORS_MISMATCH', 'CONFIRMED_SYMPTOM', ['public_api'], 'Inspect allowed origins and proxy response headers.')
  if (healthy('r2_object') && failed('cdn_image')) add('PUBLIC_CDN_DELIVERY_FAILURE', 'SUSPECTED', ['r2_object', 'cdn_image'], 'Object exists. Inspect Cloudflare Worker routes, custom domain, WAF, cache and response headers.')
  if (code('cdn_image') === 'CROSS_ORIGIN_IMAGE_BLOCKED') add('IMAGE_CORP_MISMATCH', 'CONFIRMED_SYMPTOM', ['cdn_image'], 'Inspect CORP on public images; preserve private-media security.')
  if (code('r2_object') === 'R2_OBJECT_NOT_FOUND') add('R2_CANARY_MISSING', 'CONFIRMED_SYMPTOM', ['r2_object'], 'Verify the configured public canary key; do not infer that the bucket is down.')
  if (failed('cdn_image') && !healthy('r2_object')) add('CDN_FAILURE_STORAGE_UNVERIFIED', 'SUSPECTED', ['cdn_image', 'r2_object'], 'Verify the R2 object before attributing failure to CDN routing.')
  for (const p of probes) {
    if (p.code === 'TLS_ERROR') add('TLS_CONNECTION_FAILURE', 'CONFIRMED_SYMPTOM', [p.id], 'Check certificate validity, TLS mode and hostname configuration.')
  }
  if (failed('cdn_delivery')) add('CDN_MULTIPLE_IMAGES_FAILED', 'CONFIRMED_SYMPTOM', ['cdn_delivery'], 'Multiple public story covers failed. Verify current object keys in R2, CDN response headers and Worker routes. This does not establish a provider-wide outage.')
  if (code('cdn_delivery') === 'CDN_SAMPLE_MIXED_OR_UNVERIFIED') add('CDN_SAMPLE_INCONCLUSIVE', 'CONFIRMED_SYMPTOM', ['cdn_delivery'], 'Some sampled covers failed or could not be verified. Inspect individual references; do not infer a broad outage.')
  if (code('cdn_image') === 'SINGLE_CANARY_FAILURE') add('CDN_CANARY_FAILURE', 'CONFIRMED_SYMPTOM', ['cdn_image'], 'One configured image failed; verify its object key and compare current public covers.')
  // Keep the individual probe evidence, but an absent configured object is
  // not a service outage. A separate failed check still makes the report fail.
  const canaryMissing = code('r2_object') === 'R2_OBJECT_NOT_FOUND'
  const isolatedCanary = p => (canaryMissing && (p.id === 'r2_object' || (p.id === 'cdn_image' && p.code === 'HTTP_404'))) || (p.id === 'cdn_image' && healthy('cdn_delivery'))
  const hasFailure = probes.some(p => p.status === 'FAILED' && !isolatedCanary(p))
  const hasUnknown = probes.some(p => p.status === 'UNKNOWN' || (p.status === 'FAILED' && isolatedCanary(p)))
  return { status: !probes.length ? 'UNKNOWN' : hasFailure ? 'FAILED' : hasUnknown ? 'PARTIAL' : 'HEALTHY', findings, failed_checks: probes.filter(p => p.status === 'FAILED').map(p => p.id), unverified_checks: probes.filter(p => p.status === 'UNKNOWN').map(p => p.id) }
}
