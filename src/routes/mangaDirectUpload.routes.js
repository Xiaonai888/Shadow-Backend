import express from 'express'
import { rateLimit, ipKeyGenerator } from 'express-rate-limit'
import { requireUser } from '../middleware/user.middleware.js'
import { cancelMangaDirectUploadSession } from '../services/mangaDirectUpload.service.js'
import {
  createMangaDevicePartsUploadSession,
  finalizeMangaDevicePartsUploadSession,
} from '../services/mangaDevicePartsUpload.service.js'

const router = express.Router()

const mangaDirectSessionLimit = rateLimit({
  windowMs: 60000,
  limit: 240,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) =>
    req.spamGuard?.identity_type === 'account' && req.spamGuard.guard_key
      ? req.spamGuard.guard_key
      : ipKeyGenerator(req.ip),
  message: {
    ok: false,
    code: 'MANGA_DIRECT_RATE_LIMIT',
    message: 'Too many upload session requests. Please retry shortly.',
  },
})

function handleRoute(operation, successStatus = 200) {
  return async (req, res) => {
    try {
      const userId = req.user?.user_id
      if (!userId) {
        return res.status(401).json({
          ok: false,
          code: 'MANGA_DIRECT_UNAUTHORIZED',
          stage: 'auth',
          message: 'Please sign in before uploading Manga images.',
        })
      }
      const result = await operation({ userId, body: req.body || {} })
      return res.status(successStatus).json(result)
    } catch (error) {
      const status = Number(error?.statusCode)
      const expected = Number.isInteger(status) && status >= 400 && status < 600
      if (!expected) console.error('MANGA_DIRECT_ROUTE_ERROR:', error)
      return res.status(expected ? status : 503).json({
        ok: false,
        code: expected ? String(error.code || 'MANGA_DIRECT_FAILED') : 'MANGA_DIRECT_UNAVAILABLE',
        stage: expected ? String(error.stage || 'upload') : 'storage',
        message: expected ? error.message : 'Manga upload is temporarily unavailable.',
      })
    }
  }
}

// Compatibility response for old browser builds. No job is created.
function retiredUpload(req, res) {
  return res.status(410).json({
    ok: false,
    code: 'MANGA_SERVER_PROCESSING_RETIRED',
    stage: 'device_process',
    message: 'Manga must be processed on your device. Refresh Shadow and try again.',
  })
}

router.post(['/init', '/finalize'], mangaDirectSessionLimit, requireUser, retiredUpload)

// Retain authenticated cleanup for old temporary sessions only.
router.post('/cancel', mangaDirectSessionLimit, requireUser, handleRoute(
  ({ userId, body }) => cancelMangaDirectUploadSession({
    userId,
    uploadToken: body.upload_token,
  })
))

router.post(
  '/device-parts/init',
  mangaDirectSessionLimit,
  requireUser,
  handleRoute(
    ({ userId, body }) => createMangaDevicePartsUploadSession({
      userId,
      manifest: body.manifest,
    }),
    201
  )
)

router.post(
  '/device-parts/finalize',
  mangaDirectSessionLimit,
  requireUser,
  handleRoute(
    ({ userId, body }) => finalizeMangaDevicePartsUploadSession({
      userId,
      uploadToken: body.upload_token,
    })
  )
)

export default router
