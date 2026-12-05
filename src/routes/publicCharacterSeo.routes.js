import express from 'express'
import { rateLimit } from 'express-rate-limit'
import { getCharacterSitemapIndex, getCharacterSitemapPage } from '../services/authorCharacterSeo.service.js'
import { seoEnabled, validSitemapShard } from '../services/authorCharacterSeoPolicy.service.js'
const router = express.Router()
// Mount later at /api/character-seo. Expose on the canonical domain via its hosting proxy:
// /sitemap-characters.xml       -> GET /api/character-seo/sitemap
// /sitemap-characters-xx.xml    -> GET /api/character-seo/sitemap/xx (including all)
const limit = rateLimit({ windowMs: 60000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false,
  message: 'Sitemap rate limit exceeded.' })
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (!seoEnabled()) return res.status(404).type('text/plain').send('Not found')
  next()
})
function handle(fn) {
  return async (req, res) => {
    try { return res.status(200).type('application/xml').send(await fn(req)) }
    catch (error) {
      if (error?.statusCode === 404) return res.status(404).type('text/plain').send('Not found')
      console.error('[character-seo-route]', error?.code || 'UNKNOWN')
      res.set('Retry-After','60')
      return res.status(503).type('text/plain').send('Sitemap temporarily unavailable')
    }
  }
}
router.get('/sitemap', limit, handle(() => getCharacterSitemapIndex()))
router.get('/sitemap/:shard', limit, (req,res,next) => {
  if (!validSitemapShard(req.params.shard)) return res.status(404).type('text/plain').send('Not found')
  next()
}, handle(req => getCharacterSitemapPage(req.params.shard)))
export default router
