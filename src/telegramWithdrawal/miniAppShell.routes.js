import express from 'express'
import { fileURLToPath } from 'node:url'
import { miniAppPage } from './miniAppPage.js'
import secureApi from './secureApi.routes.js'

const router = express.Router()
const assets = new Set(['paymentView.css', 'paymentView.js', 'receiptImage.js', 'miniAppClient.js', 'miniAppStart.js'])
router.use('/api', secureApi)
router.get('/', (req, res) => {
  if (!req.originalUrl.split('?')[0].endsWith('/')) {
    const [pathname, query] = req.originalUrl.split('?')
    return res.redirect(308, `${pathname}/${query ? `?${query}` : ''}`)
  }
  res.set('Cache-Control', 'private, no-store')
  res.set('Referrer-Policy', 'no-referrer')
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Content-Security-Policy', "default-src 'none'; script-src 'self' https://telegram.org; style-src 'self'; img-src https: blob: data:; connect-src 'self' https://*.r2.cloudflarestorage.com; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
  return res.type('html').send(miniAppPage())
})
router.get('/assets/:name', (req, res) => {
  if (!assets.has(req.params.name)) return res.sendStatus(404)
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Cache-Control', 'private, max-age=60')
  return res.sendFile(fileURLToPath(new URL(`./${req.params.name}`, import.meta.url)))
})
export default router
