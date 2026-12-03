import express from 'express'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import {
  createMediaFolder,
  createMediaItem,
  deleteMediaFolder,
  deleteMediaItem,
  getAdminMediaLibrary,
  removeMediaFolderCover,
  updateMediaFolder,
  updateMediaItem,
  uploadMediaFolderCover,
} from '../controllers/adminMediaLibrary.controller.js'

const router = express.Router()
const viewMediaLibrary = requireAdminPermission('media_library.view')
const manageMediaLibrary = requireAdminPermission('media_library.manage')

function legacyUploadDisabled(req, res) {
  return res.status(415).json({
    ok: false,
    code: 'LEGACY_MEDIA_UPLOAD_DISABLED',
    message: 'Cloudflare direct upload is required.',
  })
}

function requireDirectCoverJson(req, res, next) {
  if (!req.is('application/json')) return legacyUploadDisabled(req, res)
  return next()
}

router.get('/', viewMediaLibrary, getAdminMediaLibrary)

// Keep a clear error for old clients, without accepting multipart files.
router.post('/upload', manageMediaLibrary, legacyUploadDisabled)

router.post('/folders', manageMediaLibrary, createMediaFolder)
router.patch('/folders/:folderId', manageMediaLibrary, updateMediaFolder)
router.post('/folders/:folderId/cover', manageMediaLibrary, requireDirectCoverJson, uploadMediaFolderCover)
router.delete('/folders/:folderId/cover', manageMediaLibrary, removeMediaFolderCover)
router.delete('/folders/:folderId', manageMediaLibrary, deleteMediaFolder)
router.post('/images', manageMediaLibrary, createMediaItem)
router.patch('/images/:imageId', manageMediaLibrary, updateMediaItem)
router.delete('/images/:imageId', manageMediaLibrary, deleteMediaItem)

export default router
