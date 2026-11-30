import {
  deleteR2ObjectByKey,
  uploadImageToR2AsWebP,
} from '../services/r2Storage.service.js'
import { supabase } from '../config/supabase.js'

const CUSTOM_IMAGE_TTL_MS = 24 * 60 * 60 * 1000

function getSafeUserId(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]/g, '')
}

function requestError(message, statusCode) {
  const error = new Error(message)
  error.statusCode = statusCode
  return error
}

async function getCustomImageKey(req, userId) {
  const type = req.query.type ?? 'reader'
  const safeUserId = getSafeUserId(userId)

  if (!safeUserId || safeUserId !== String(userId)) {
    throw requestError('Invalid account identity', 400)
  }

  if (type === 'reader') {
    return `share-profile-temp/${safeUserId}.webp`
  }

  if (type !== 'author') {
    throw requestError('Invalid profile type', 400)
  }

  const pageId = req.query.pageId
  if (typeof pageId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(pageId)) {
    throw requestError('Invalid author page identity', 400)
  }

  const { data, error } = await supabase
    .from('author_pages')
    .select('id')
    .eq('id', pageId)
    .eq('user_id', userId)
    .maybeSingle()

  if (error) throw error
  if (!data) throw requestError('Author page not found', 404)

  return `share-profile-temp/author/${safeUserId}/${pageId}.webp`
}

export async function uploadShareProfileCustomImage(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    if (!req.file) {
      return res.status(400).json({
        ok: false,
        message: 'Image file is required. Use form field name: image',
      })
    }

    if (!req.file.mimetype?.startsWith('image/')) {
      return res.status(400).json({
        ok: false,
        message: 'Only image files are allowed',
      })
    }

    const key = await getCustomImageKey(req, userId)
    const expiresAt = new Date(Date.now() + CUSTOM_IMAGE_TTL_MS).toISOString()
    const baseImageUrl = await uploadImageToR2AsWebP(
      req.file,
      'share-profile-temp',
      {
        width: 1080,
        height: 1920,
        fit: 'cover',
        quality: 82,
        withoutEnlargement: false,
        objectKey: key,
        cacheControl: 'public, max-age=300, must-revalidate',
        contentDisposition: 'inline',
        metadata: {
          expiresat: expiresAt,
          userid: String(userId),
        },
      }
    )
    const imageUrl = `${baseImageUrl}?v=${Date.now()}`

    return res.status(201).json({
      ok: true,
      image_url: imageUrl,
      imageUrl,
      expires_at: expiresAt,
      expiresAt,
      lifetime_hours: 24,
    })
  } catch (error) {
    console.error('UPLOAD SHARE PROFILE IMAGE ERROR:', error)

    return res.status(error.statusCode || 500).json({
      ok: false,
      message: error.message || 'Failed to upload custom background',
    })
  }
}

export async function deleteShareProfileCustomImage(req, res) {
  try {
    const userId = req.user?.user_id

    if (!userId) {
      return res.status(401).json({
        ok: false,
        message: 'Unauthorized',
      })
    }

    await deleteR2ObjectByKey(
      await getCustomImageKey(req, userId)
    )

    return res.status(200).json({
      ok: true,
      message: 'Custom background deleted',
    })
  } catch (error) {
    console.error('DELETE SHARE PROFILE IMAGE ERROR:', error)

    return res.status(error.statusCode || 500).json({
      ok: false,
      message: error.message || 'Failed to delete custom background',
    })
  }
}
