import express from 'express'
import { createRateLimit } from '../middleware/rateLimit.middleware.js'
import { getContentVersions } from '../services/contentVersion.service.js'

const router = express.Router()

const contentVersionsReadLimit = createRateLimit({
  key: 'public-content-versions',
  windowMs: 60 * 1000,
  max: 1500,
  message: 'Too many requests. Please wait before trying again.',
})

const MAX_PUBLIC_KEYS = 32
const MAX_QUERY_CHARS = 2048
const MAX_KEY_CHARS = 80

function parseKeys(value) {
  if (value === undefined || value === null || value === '') return []
  if (typeof value !== 'string' || value.length > MAX_QUERY_CHARS) return null
  const keys = value.split(',').map(item => item.trim()).filter(Boolean)
  if (keys.length > MAX_PUBLIC_KEYS || keys.some(key => key.length > MAX_KEY_CHARS)) return null
  // Preserve request key ordering. Service still normalizes and deduplicates.
  return keys
}

async function handleGetContentVersions(req, res) {
  try {
    const keys = parseKeys(req.query?.keys)
    if (keys === null) {
      res.set('Cache-Control', 'no-store')
      return res.status(400).json({
        ok: false,
        code: 'CONTENT_VERSION_KEYS_TOO_LARGE',
        message: 'Specify at most 32 version keys (80 characters each).',
      })
    }

    const versions = await getContentVersions(keys.length ? keys : undefined)
    res.set('Cache-Control', 'public, max-age=30, must-revalidate')
    return res.status(200).json({ ok: true, versions })
  } catch (error) {
    console.error('PUBLIC CONTENT VERSIONS ERROR:', error)
    return res.status(500).json({
      ok: false,
      message: 'Failed to load content versions',
    })
  }
}

router.get('/content-versions', contentVersionsReadLimit, handleGetContentVersions)
router.get('/versions', contentVersionsReadLimit, handleGetContentVersions)
router.get('/version', contentVersionsReadLimit, handleGetContentVersions)

export default router
