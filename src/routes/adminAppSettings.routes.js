import express from 'express'
import { rateLimit } from 'express-rate-limit'
import multer from 'multer'
import os from 'node:os'
import { unlink } from 'node:fs/promises'
import { requireAdmin } from '../middleware/auth.middleware.js'
import { guardDiskBackedUploads } from '../middleware/globalMediaUploadGuard.middleware.js'
import {
  createAdminBrush,
  deleteAdminBrush,
  getAdminApp,
  removeAdminAppProfile,
  removeAdminBrushThumbnail,
  replaceAdminBrushFile,
  replaceAdminBrushThumbnail,
  updateAdminApp,
  updateAdminBrush,
  uploadAdminAppProfile,
} from '../controllers/appSettings.controller.js'
import path from 'node:path'

const router = express.Router()

const adminAppSettingsReadLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'ADMIN_APP_SETTINGS_READ_RATE_LIMIT',
    message: 'Too many app settings requests. Please retry shortly.',
  },
})

const adminAppSettingsWriteLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    ok: false,
    code: 'ADMIN_APP_SETTINGS_WRITE_RATE_LIMIT',
    message: 'Too many app settings changes. Please retry shortly.',
  },
})
const IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
])

const upload = multer({
  dest: os.tmpdir(),
  limits: {
    fileSize: 25 * 1024 * 1024,
    files: 2,
  },
  fileFilter(req, file, callback) {
    const extension = String(file.originalname || '')
      .split('.')
      .pop()
      ?.toLowerCase()

    if (
      file.fieldname === 'brushFile' &&
      (IMAGE_TYPES.has(file.mimetype) || extension === 'abr')
    ) {
      return callback(null, true)
    }

    if (
      ['profile', 'thumbnail'].includes(file.fieldname) &&
      IMAGE_TYPES.has(file.mimetype)
    ) {
      return callback(null, true)
    }

    const error = new Error('Unsupported upload file')
    error.statusCode = 400
    return callback(error)
  },
})

async function removeTempFiles(req) {
  const files = [
    ...(req.file ? [req.file] : []),
    ...Object.values(req.files || {}).flat(),
  ]

  await Promise.all(
    files.map(async (file) => {
      const fileName = file?.filename
      if (typeof fileName !== 'string' || !/^[a-f0-9]{32}$/i.test(fileName)) return
      const expectedPath = path.join(os.tmpdir(), fileName)
      if (file.path !== expectedPath) return
      await unlink(expectedPath).catch(() => {})
    })
  )
}

function cleanupTempFiles(req, res, next) {
  let cleaned = false

  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    removeTempFiles(req).catch(() => {})
  }

  res.once('finish', cleanup)
  res.once('close', cleanup)
  next()
}

function uploadError(req, res, error) {
  removeTempFiles(req).catch(() => {})

  return res.status(error.statusCode || 400).json({
    ok: false,
    message:
      error.code === 'LIMIT_FILE_SIZE'
        ? 'Each upload must be 25 MB or smaller'
        : error.message || 'Invalid upload',
  })
}

function runSingle(fieldName) {
  return (req, res, next) => {
    upload.single(fieldName)(req, res, (error) => {
      if (error) return uploadError(req, res, error)
      return next()
    })
  }
}

function runBrushFiles(req, res, next) {
  upload.fields([
    { name: 'brushFile', maxCount: 1 },
    { name: 'thumbnail', maxCount: 1 },
  ])(req, res, (error) => {
    if (error) return uploadError(req, res, error)
    return next()
  })
}

// Preserve non-Studio clients until their own migration is complete.
function studioDirectOrLegacy(legacy) {
  return (req, res, next) => {
    if (String(req.params.appKey || '').trim() !== 'shadow-studio') return res.status(410).json({ ok: false, code: 'LEGACY_MEDIA_UPLOAD_DISABLED', message: 'Cloudflare direct brush upload is not available for this app.' })
    if (!req.is('application/json')) {
      return res.status(415).json({ ok: false, code: 'LEGACY_MEDIA_UPLOAD_DISABLED', message: 'Cloudflare direct upload is required.' })
    }
    return next()
  }
}

router.get('/:appKey', adminAppSettingsReadLimit, requireAdmin, getAdminApp)
router.patch('/:appKey', adminAppSettingsWriteLimit, requireAdmin, updateAdminApp)

router.post(
  '/:appKey/profile',
  adminAppSettingsWriteLimit,
  requireAdmin,
  (req, res, next) => {
    if (['shadow-studio', 'shadow-docs', 'shadow-fx', 'enhance-local', 'pic-to-art', 'qr-barcode'].includes(String(req.params.appKey || '').trim())) {
      if (!req.is('application/json')) {
        return res.status(415).json({
          ok: false,
          code: 'LEGACY_MEDIA_UPLOAD_DISABLED',
          message: 'Cloudflare direct upload is required.'
        })
      }
      return next()
    }
    return res.status(404).json({ ok: false, message: 'App not found' })
  },
  cleanupTempFiles,
  guardDiskBackedUploads,
  uploadAdminAppProfile
)

router.delete(
  '/:appKey/profile',
  adminAppSettingsWriteLimit,
  requireAdmin,
  removeAdminAppProfile
)

router.post(
  '/:appKey/brushes',
  adminAppSettingsWriteLimit,
  requireAdmin,
  studioDirectOrLegacy(runBrushFiles),
  cleanupTempFiles,
  guardDiskBackedUploads,
  createAdminBrush
)

router.patch(
  '/:appKey/brushes/:brushId',
  adminAppSettingsWriteLimit,
  requireAdmin,
  updateAdminBrush
)

router.post(
  '/:appKey/brushes/:brushId/file',
  adminAppSettingsWriteLimit,
  requireAdmin,
  studioDirectOrLegacy(runBrushFiles),
  cleanupTempFiles,
  guardDiskBackedUploads,
  replaceAdminBrushFile
)

router.post(
  '/:appKey/brushes/:brushId/thumbnail',
  adminAppSettingsWriteLimit,
  requireAdmin,
  studioDirectOrLegacy(runSingle('thumbnail')),
  cleanupTempFiles,
  guardDiskBackedUploads,
  replaceAdminBrushThumbnail
)

router.delete(
  '/:appKey/brushes/:brushId/thumbnail',
  adminAppSettingsWriteLimit,
  requireAdmin,
  removeAdminBrushThumbnail
)

router.delete(
  '/:appKey/brushes/:brushId',
  adminAppSettingsWriteLimit,
  requireAdmin,
  deleteAdminBrush
)

export default router
