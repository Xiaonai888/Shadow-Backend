import { SEO_SOURCE_RPC, SEO_SOURCE_TIMEOUT_MS, sourceError, validateSeoSourceRequest } from './seoSourcePolicy.service.js'
import { validateSeoSourcePage } from './seoSourcePage.service.js'

// Private adapter for a scheduled job. NEVER mount this as a public API.
// Inject the existing service-role client from src/config/supabase.js when wiring
// the job. No database calls on import; no retries, broad selects or fallback.
// Required RPC (not installed here): shadow_seo_catalog_page_v1. It must enforce
// server-side eligibility, committed revision ordering, bounds and complete pages.
export function createSeoCatalogSource(supabase) {
  if (!supabase || typeof supabase.rpc !== 'function') throw sourceError('SEO_SOURCE_CLIENT_REQUIRED')
  let inFlight = false
  return Object.freeze({
    async readPage(input) {
      const req = validateSeoSourceRequest(input)
      if (inFlight) throw sourceError('SEO_SOURCE_BUSY')
      inFlight = true
      try {
        const builder = supabase.rpc(SEO_SOURCE_RPC, {
          p_mode: req.mode, p_from: req.from, p_through: req.through,
          p_cursor: req.cursor, p_limit: req.limit,
        })
        if (!builder || typeof builder.abortSignal !== 'function') throw sourceError('SEO_SOURCE_TRANSPORT_INVALID')
        const signal = AbortSignal.timeout(SEO_SOURCE_TIMEOUT_MS)
        const response = await builder.abortSignal(signal)
        if (signal.aborted || !response || response.error || response.data == null) throw sourceError('SEO_SOURCE_UNAVAILABLE')
        return validateSeoSourcePage(req, response.data)
      } catch (error) {
        // Do not leak raw database errors, tokens or query parameters to callers.
        const code = error?.code
        if (typeof code === 'string' && /^SEO_SOURCE_[A-Z_]+$/.test(code)) throw sourceError(code)
        throw sourceError('SEO_SOURCE_UNAVAILABLE')
      } finally { inFlight = false }
    },
  })
}
