// Only the authenticated API receives the reader token. The private R2 Worker
// receives a short-lived, encrypted download grant, never reader credentials.
export async function fetchPurchasedPdfDownload(endpoint, {
  token, signal, isCurrent = () => true, fetchImpl = globalThis.fetch,
} = {}) {
  const check = () => {
    if (signal?.aborted) throw signal.reason || new DOMException('Download cancelled', 'AbortError')
    if (!isCurrent()) throw new Error('Reader session changed. Please try again.')
  }
  if (!token) throw new Error('Sign in to download this PDF')
  check()
  const url = new URL(endpoint)
  if (url.searchParams.get('mode') !== 'download') throw new Error('Invalid PDF download mode')
  url.searchParams.set('delivery', 'direct')
  const response = await fetchImpl(url.href, {
    method: 'GET', headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store', redirect: 'error', signal,
  })
  check()
  // Preserve API error responses (including 410) and the existing PDF response
  // while the rollout flag is disabled. No second request to Render is made.
  if (!response.ok || !/^application\/json\b/i.test(response.headers.get('content-type') || '')) return response
  const grant = await response.json()
  check()
  let workerUrl
  try { workerUrl = new URL(grant?.download_url) } catch { throw new Error('Invalid PDF download authorization') }
  if (grant?.ok !== true || grant.delivery !== 'r2_worker' ||
      workerUrl.protocol !== 'https:' || workerUrl.username || workerUrl.password || workerUrl.port ||
      workerUrl.pathname !== '/pdf' || workerUrl.search || workerUrl.hash ||
      typeof grant.download_token !== 'string' || grant.download_token.length > 4096 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(grant.download_token) ||
      !Number.isSafeInteger(grant.pdf_version) || grant.pdf_version < 0 ||
      !Number.isFinite(Date.parse(grant.expires_at || ''))) {
    throw new Error('Invalid PDF download authorization')
  }
  const file = await fetchImpl(workerUrl.href, {
    method: 'POST', headers: { 'Content-Type': 'text/plain' },
    body: grant.download_token, credentials: 'omit', cache: 'no-store',
    redirect: 'error', referrerPolicy: 'no-referrer', signal,
  })
  check()
  if (!file.ok) return file
  const version = Number(file.headers.get('X-Shadow-Pdf-Version') || 0)
  if (!/^application\/pdf\b/i.test(file.headers.get('content-type') || '') || version !== grant.pdf_version) {
    await file.body?.cancel().catch(() => {})
    throw new Error('PDF version or file could not be verified. Please try again.')
  }
  return file
}
