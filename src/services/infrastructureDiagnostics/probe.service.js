import { Resolver } from 'node:dns/promises'
import { performance } from 'node:perf_hooks'

const SAFE_HEADERS = ['content-type', 'cross-origin-resource-policy', 'access-control-allow-origin', 'cf-cache-status', 'cf-mitigated']
const MAX_JSON = 256 * 1024
const MAX_HTML = 64 * 1024
const safeCode = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,80}$/.test(value) ? value : null
const result = (status, code, extra = {}) => ({ status, code, ...extra })
const unknown = code => result('UNKNOWN', code)
const fail = (code, extra) => result('FAILED', code, extra)
const pass = extra => result('HEALTHY', 'OK', extra)

function errorCode(error, signal) {
  if (signal?.aborted || error?.name === 'AbortError' || error?.name === 'TimeoutError') return 'TIMEOUT'
  const code = safeCode(error?.cause?.code || error?.code || error?.name)
  if (['ENOTFOUND', 'EAI_AGAIN', 'ENODATA', 'ENOTIMP', 'ESERVFAIL', 'EREFUSED'].includes(code)) return 'DNS_ERROR'
  if (/CERT|TLS|SSL/i.test(code || '')) return 'TLS_ERROR'
  return code || 'PROBE_ERROR'
}

async function readBounded(response, limit, prefixOnly = false) {
  if (!response.body) return { bytes: Buffer.alloc(0), truncated: false }
  const reader = response.body.getReader()
  const chunks = []
  let size = 0
  let truncated = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const take = Math.min(value.byteLength, limit - size)
      if (take) chunks.push(Buffer.from(value.subarray(0, take)))
      size += take
      if (take < value.byteLength || (prefixOnly && size >= limit)) { truncated = true; break }
    }
    return { bytes: Buffer.concat(chunks, size), truncated }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}

function imageSignature(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png'
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6))) return 'image/gif'
  return null
}

async function httpProbe(target, fetchImpl, signal) {
  if (!target.url) return unknown('NOT_CONFIGURED')
  const headers = { 'Cache-Control': 'no-cache', Accept: target.kind === 'image' ? 'image/*' : '*/*' }
  if (target.origin) headers.Origin = target.origin
  if (target.kind === 'image' && target.range === true) headers.Range = 'bytes=0-15'
  const response = await fetchImpl(target.url, { method: 'GET', redirect: 'manual', headers, signal })
  const evidence = { http_status: response.status, headers: Object.fromEntries(SAFE_HEADERS.map(name => [name, response.headers.get(name)]).filter(([, value]) => value !== null).map(([name, value]) => [name, value.slice(0, 200)])) }
  const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  try {
    if (response.headers.get('cf-mitigated') === 'challenge') return result('UNKNOWN', 'CLOUDFLARE_CHALLENGE', evidence)
    if (target.protectedDeployment && [401, 403].includes(response.status)) return result('UNKNOWN', 'DEPLOYMENT_ACCESS_RESTRICTED', evidence)
    if (response.status >= 300 && response.status < 400) return result('UNKNOWN', 'UNVERIFIED_REDIRECT', evidence)
    if (response.status === 429) return result('UNKNOWN', 'RATE_LIMITED', evidence)
    if (!response.ok) return fail(`HTTP_${response.status}`, evidence)
    if (target.kind === 'html') {
      if (type !== 'text/html') return fail('UNEXPECTED_CONTENT_TYPE', evidence)
      const { bytes } = await readBounded(response, MAX_HTML, true)
      // A 200 error page is not proof that the application is usable.
      if (!/\bid\s*=\s*["']root["']/i.test(bytes.toString('utf8'))) return result('UNKNOWN', 'APP_SHELL_NOT_VERIFIED', evidence)
      return pass(evidence)
    }
    if (target.kind === 'image') {
      const { bytes } = await readBounded(response, 16, true)
      const detected = imageSignature(bytes)
      if (!detected || detected !== type) return fail('INVALID_IMAGE_RESPONSE', evidence)
      if (response.headers.get('cross-origin-resource-policy')?.toLowerCase() === 'same-origin') return fail('CROSS_ORIGIN_IMAGE_BLOCKED', evidence)
      return pass(evidence)
    }
    if (type !== 'application/json' && !type.endsWith('+json')) return fail('UNEXPECTED_CONTENT_TYPE', evidence)
    const { bytes, truncated } = await readBounded(response, MAX_JSON)
    if (truncated) return result('UNKNOWN', 'RESPONSE_TOO_LARGE', evidence)
    let json
    try { json = JSON.parse(bytes.toString('utf8')) } catch { return fail('INVALID_JSON', evidence) }
    if (target.kind === 'health' && (json?.ok !== true || json?.service !== 'shadow-backend')) return fail('INVALID_HEALTH_RESPONSE', evidence)
    if (target.kind === 'stories') {
      if (json?.ok !== true || !Array.isArray(json?.stories)) return fail('INVALID_STORIES_RESPONSE', evidence)
      const allow = response.headers.get('access-control-allow-origin')
      if (allow !== '*' && allow !== target.origin) return fail('CORS_ORIGIN_MISMATCH', evidence)
    }
    return pass(evidence)
  } finally { if (!response.bodyUsed) await response.body?.cancel().catch(() => {}) }
}

// Only existing public story covers. One bounded list request, at most three
// image probes, sequentially under the same deadline as the parent probe.
// Never follow a URL supplied by a reader or fetch private/signed media.
const PUBLIC_CDN_ORIGIN = 'https://cdn.shadowerabook.site'
const PUBLIC_SAMPLE_LIST = 'https://shadow-backend-kucw.onrender.com/api/public/stories?limit=5'
function sampleCover(value) {
  if (typeof value !== 'string' || value.length > 600) return null
  try {
    const url = new URL(value)
    if (url.origin !== PUBLIC_CDN_ORIGIN || url.username || url.password || url.search || url.hash) return null
    // Require a canonical URL and one cover per story-directory key.
    if (value !== url.href || !/^\/story-covers\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9._/-]{1,350}$/.test(url.pathname)) return null
    const parts = url.pathname.slice(1).split('/')
    if (parts.some(part => !part || part === '.' || part === '..')) return null
    return { url: url.href, directory: parts[1] }
  } catch { return null }
}

async function cdnSampleProbe(target, fetchImpl, signal) {
  if (target.url !== PUBLIC_SAMPLE_LIST) return unknown('CDN_SAMPLE_TARGET_INVALID')
  let data
  try {
    const response = await fetchImpl(PUBLIC_SAMPLE_LIST, { method: 'GET', redirect: 'manual', headers: { Accept: 'application/json', Origin: 'https://www.shadowerabook.site' }, signal })
    try {
      if (!response.ok || response.headers.get('cf-mitigated') === 'challenge' || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) return unknown('CDN_SAMPLE_SOURCE_UNAVAILABLE')
      const { bytes, truncated } = await readBounded(response, MAX_JSON)
      if (truncated) return unknown('CDN_SAMPLE_SOURCE_TOO_LARGE')
      data = JSON.parse(bytes.toString('utf8'))
    } finally { if (!response.bodyUsed) await response.body?.cancel().catch(() => {}) }
  } catch { return unknown('CDN_SAMPLE_SOURCE_UNAVAILABLE') }
  if (data?.ok !== true || !Array.isArray(data.stories)) return unknown('CDN_SAMPLE_SOURCE_INVALID')
  const candidates = new Map()
  for (const story of data.stories.slice(0, 5)) {
    const cover = sampleCover(story?.cover_url)
    if (cover && !candidates.has(cover.directory)) candidates.set(cover.directory, cover.url)
    if (candidates.size === 3) break
  }
  if (candidates.size < 2) return result('UNKNOWN', 'CDN_SAMPLE_INSUFFICIENT', { sample_count: candidates.size })
  const samples = []
  for (const url of candidates.values()) {
    let sample
    if (signal.aborted) sample = unknown('CDN_SAMPLE_BUDGET_EXHAUSTED')
    else {
      try { sample = await httpProbe({ kind: 'image', url, range: true }, fetchImpl, signal) }
      catch (error) { sample = fail(errorCode(error, signal)) }
    }
    // No cover URLs, story data, response headers or raw exception messages.
    samples.push({ status: sample.status, code: sample.code })
  }
  const count = status => samples.filter(s => s.status === status).length
  const evidence = { sample_count: samples.length, healthy_count: count('HEALTHY'), failed_count: count('FAILED'), unknown_count: count('UNKNOWN'), samples }
  if (evidence.healthy_count === samples.length) return pass(evidence)
  // Mixed/unknown results are not evidence of a broad outage. An all-404
  // result may also be stale story references, not a Cloudflare provider fault.
  if (evidence.failed_count === samples.length) return fail('CDN_MULTIPLE_IMAGES_FAILED', evidence)
  return result('UNKNOWN', 'CDN_SAMPLE_MIXED_OR_UNVERIFIED', evidence)
}

async function databaseProbe(signal) {
  const { supabase } = await import('../../config/supabase.js')
  const { error } = await supabase.from('stories').select('id').limit(1).abortSignal(signal)
  return error ? fail(signal.aborted ? 'TIMEOUT' : 'DATABASE_QUERY_FAILED', { provider_code: safeCode(error.code) }) : pass()
}

async function r2Probe(target, signal, env) {
  if (!target.key) return unknown('NOT_CONFIGURED')
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = env
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) return unknown('R2_CREDENTIALS_NOT_CONFIGURED')
  if (!/^[a-f0-9]{32}$/i.test(R2_ACCOUNT_ID)) return unknown('R2_ACCOUNT_ID_INVALID')
  const { S3Client, HeadObjectCommand } = await import('@aws-sdk/client-s3')
  const client = new S3Client({ region: 'auto', endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY }, maxAttempts: 1 })
  try {
    const response = await client.send(new HeadObjectCommand({ Bucket: R2_BUCKET_NAME, Key: target.key }), { abortSignal: signal })
    return pass({ object_exists: true, content_length: response.ContentLength ?? null })
  } catch (error) {
    const http = error?.$metadata?.httpStatusCode
    if (http === 404) return fail('R2_OBJECT_NOT_FOUND', { http_status: 404 })
    if (http === 403 || http === 401) return result('UNKNOWN', 'R2_ACCESS_RESTRICTED', { http_status: http })
    return fail(errorCode(error, signal), { http_status: http || null })
  } finally { client.destroy() }
}

async function dnsProbe(target, signal) {
  const resolver = new Resolver({ timeout: 2000, tries: 1 })
  const abort = () => resolver.cancel()
  signal.addEventListener('abort', abort, { once: true })
  try {
    const answers = await Promise.allSettled([resolver.resolve4(target.hostname), resolver.resolve6(target.hostname)])
    const count = answers.filter(x => x.status === 'fulfilled').reduce((n, x) => n + x.value.length, 0)
    if (count) return pass({ address_count: count })
    if (signal.aborted) return fail('TIMEOUT')
    const codes = answers.map(x => x.status === 'rejected' ? safeCode(x.reason?.code) : null)
    if (codes.every(c => ['ENOTFOUND', 'ENODATA'].includes(c))) return fail('DNS_NO_ADDRESS')
    return result('UNKNOWN', 'DNS_RESOLVER_UNAVAILABLE', { resolver_codes: codes })
  } finally { signal.removeEventListener('abort', abort) }
}

export async function probeInfrastructureTarget(target, { fetchImpl = globalThis.fetch, env = process.env, timeoutMs = 8000, database = databaseProbe, r2 = r2Probe, dns = dnsProbe } = {}) {
  const start = performance.now()
  const signal = AbortSignal.timeout(Math.max(100, Math.min(10000, Number(timeoutMs) || 8000)))
  let outcome
  try {
    if (target.kind === 'database') outcome = await database(signal)
    else if (target.kind === 'r2') outcome = target.key ? await r2(target, signal, env) : unknown('NOT_CONFIGURED')
    else if (target.kind === 'dns') outcome = await dns(target, signal)
    else if (target.kind === 'cdn_samples') outcome = await cdnSampleProbe(target, fetchImpl, signal)
    else outcome = await httpProbe(target, fetchImpl, signal)
  } catch (error) { outcome = fail(errorCode(error, signal)) }
  return { id: target.id, ...outcome, latency_ms: Math.max(0, Math.round(performance.now() - start)) }
}
