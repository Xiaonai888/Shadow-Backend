import express from 'express'
import multer from 'multer'
import os from 'node:os'
import { unlink } from 'node:fs/promises'
import { supabase } from '../config/supabase.js'
import { getAdminActor, logAdminActivity } from '../services/adminActivity.service.js'
import { uploadImageToR2AsWebP } from '../services/r2Storage.service.js'
import { bumpContentVersions } from '../services/contentVersion.service.js'
import { createSpamGuard } from '../middleware/spamGuard.middleware.js'
import { createRateLimit } from '../middleware/rateLimit.middleware.js'
import {
  cacheGenresResponse,
  invalidateGenresResponseCache,
} from '../services/genresResponseCache.service.js'
import path from 'node:path'

const router = express.Router()
const MAX_FEATURED_TABS = 12
const publicGenresCacheHitLimit = createRateLimit({
  key: 'public-genres-cache-hit',
  windowMs: 60 * 1000,
  max: 1500,
  message: 'Too many requests. Please wait before trying again.',
})

const publicGenresReadSpamGuard = createSpamGuard({
  scope: 'reader_read',
  threshold: 300,
  windowSeconds: 60,
})

const upload = multer({
  dest: os.tmpdir(),
  limits: {
    fileSize: 8 * 1024 * 1024,
    files: 1,
  },
})

async function removeTempFile(req) {
  const fileName = req.file?.filename
  if (typeof fileName !== 'string' || !/^[a-f0-9]{32}$/i.test(fileName)) return
  const expectedPath = path.join(os.tmpdir(), fileName)
  if (req.file.path !== expectedPath) return
  await unlink(expectedPath).catch(() => {})
}

function cleanupTempFile(req, res, next) {
  let cleaned = false

  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    removeTempFile(req).catch(() => {})
  }

  res.once('finish', cleanup)
  res.once('close', cleanup)
  next()
}

function uploadGenreBannerImage(req, res, next) {
  upload.single('image')(req, res, (error) => {
    if (!error) return next()

    removeTempFile(req).catch(() => {})

    const status =
      error.code === 'LIMIT_FILE_SIZE'
        ? 413
        : 400

    return res.status(status).json({
      ok: false,
      code:
        error.code ||
        'GENRE_BANNER_UPLOAD_INVALID',
      message:
        error.code === 'LIMIT_FILE_SIZE'
          ? 'Image must be 8 MB or smaller'
          : error.message ||
            'Invalid genre banner image',
    })
  })
}

async function notifyContentChange(keys) {
  try {
    await bumpContentVersions(keys)
  } catch (error) {
    console.warn('BUMP CONTENT VERSION WARNING:', error.message)
  }
}

function invalidateGenresAfterMutation(req, res, next) {
  res.once('finish', () => {
    if (
      res.statusCode >= 200 &&
      res.statusCode < 300
    ) {
      invalidateGenresResponseCache()
    }
  })

  next()
}

async function uploadGenreBanner(req, res) {
  try {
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

    const bannerType = String(req.body.type || req.query.type || 'desktop').trim().toLowerCase()
    const isMobile = bannerType === 'mobile'
    const folder = isMobile ? 'genre-banners/mobile' : 'genre-banners/desktop'
    const width = isMobile ? 1280 : 1920

    const imageUrl = await uploadImageToR2AsWebP(req.file, folder, {
      width,
      quality: 84,
    })

    return res.status(201).json({
      ok: true,
      message: 'Genre banner uploaded successfully',
      type: isMobile ? 'mobile' : 'desktop',
      image_url: imageUrl,
      imageUrl,
    })
  } catch (error) {
    console.error('UPLOAD GENRE BANNER ERROR:', error)

    return res.status(500).json({
      ok: false,
      code: error.code || 'GENRE_BANNER_UPLOAD_FAILED',
      message: error.message || 'Failed to upload genre banner',
    })
  }
}

function slugify(value) {
  const pieces = []
  let pendingSeparator = false

  for (const char of String(value || '').trim().toLowerCase()) {
    if (char === '+') continue

    const isLetter = char >= 'a' && char <= 'z'
    const isDigit = char >= '0' && char <= '9'

    if (char === '&' || isLetter || isDigit) {
      if (pendingSeparator && pieces.length) pieces.push('-')
      pieces.push(char === '&' ? 'and' : char)
      pendingSeparator = false
    } else if (pieces.length) {
      pendingSeparator = true
    }
  }

  return pieces.join('')
}

function toBoolean(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return fallback
}

function toNumber(value, fallback = 0) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

async function getStoryCountsByGenre() {
  const { data, error } = await supabase
    .from('stories')
    .select('main_genre')

  if (error) throw error

  const counts = {}

  for (const story of data || []) {
    const name = String(story.main_genre || '').trim()
    if (!name) continue

    const slug = slugify(name)
    counts[slug] = (counts[slug] || 0) + 1
  }

  return counts
}

async function getGenreById(id) {
  const { data, error } = await supabase
    .from('genres')
    .select('*')
    .eq('id', id)
    .single()

  if (error) throw error
  return data
}

function genreChanges(oldGenre, nextGenre) {
  const changed = []

  if ((oldGenre?.name || '') !== (nextGenre?.name || '')) changed.push('name')
  if ((oldGenre?.slug || '') !== (nextGenre?.slug || '')) changed.push('slug')
  if (Number(oldGenre?.sort_order) !== Number(nextGenre?.sort_order)) changed.push('sort order')
  if (Boolean(oldGenre?.is_active) !== Boolean(nextGenre?.is_active)) changed.push('visibility')
  if ((oldGenre?.banner_image_url || '') !== (nextGenre?.banner_image_url || '')) changed.push('desktop banner')
  if ((oldGenre?.mobile_banner_image_url || '') !== (nextGenre?.mobile_banner_image_url || '')) changed.push('mobile banner')

  return changed.length ? changed.join(', ') : 'no visible changes'
}

async function getGenres(req, res) {
  try {
    const includeInactive =
      req.query.include_inactive === 'true' ||
      req.query.includeInactive === 'true'

    let query = supabase.from('genres').select('*')

    if (!includeInactive) {
      query = query.eq('is_active', true)
    }

    const { data, error } = await query
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })

    if (error) throw error

    res.status(200).json({ ok: true, genres: data || [] })
  } catch (error) {
    console.error('GET GENRES ERROR:', error)
    res.status(500).json({ ok: false, message: 'Failed to fetch genres' })
  }
}

async function getAdminGenres(req, res) {
  try {
    const { data, error } = await supabase
      .from('genres')
      .select('*')
      .order('sort_order', { ascending: true })
      .order('name', { ascending: true })

    if (error) throw error

    const counts = await getStoryCountsByGenre()

    res.status(200).json({
      ok: true,
      genres: (data || []).map((genre) => ({
        ...genre,
        story_count: counts[genre.slug] || 0,
      })),
    })
  } catch (error) {
    console.error('GET ADMIN GENRES ERROR:', error)
    res.status(500).json({ ok: false, message: 'Failed to fetch genre records' })
  }
}

async function createGenre(req, res) {
  try {
    const actor = getAdminActor(req)
    const name = String(req.body.name || '').trim()
    const slug = slugify(req.body.slug || name)
    const sortOrder = toNumber(req.body.sort_order, 0)
    const isActive = toBoolean(req.body.is_active, true)
    const bannerImageUrl = String(req.body.banner_image_url || '').trim()
    const mobileBannerImageUrl = String(req.body.mobile_banner_image_url || '').trim()

    if (!name) return res.status(400).json({ ok: false, message: 'Genre name is required' })
    if (!slug) return res.status(400).json({ ok: false, message: 'Genre slug is required' })

    const { data, error } = await supabase
      .from('genres')
      .insert({
        name,
        slug,
        sort_order: sortOrder,
        is_active: isActive,
        banner_image_url: bannerImageUrl,
        mobile_banner_image_url: mobileBannerImageUrl,
      })
      .select()
      .single()

    if (error) throw error

    await logAdminActivity({
      action: 'CREATE',
      section_key: 'genres',
      item_id: data.id,
      title: data.name,
      actor,
      details: `${actor} created genre "${data.name}".`,
    })

    await notifyContentChange(['home', 'genres', 'stories'])

    res.status(201).json({ ok: true, genre: data })
  } catch (error) {
    console.error('CREATE GENRE ERROR:', error)
    res.status(500).json({ ok: false, message: 'Failed to create genre' })
  }
}

async function updateGenre(req, res) {
  try {
    const actor = getAdminActor(req)
    const { id } = req.params
    const oldGenre = await getGenreById(id)

    const name = req.body.name === undefined ? oldGenre.name : String(req.body.name || '').trim()
    const slug = req.body.slug === undefined ? oldGenre.slug : slugify(req.body.slug || name)
    const sortOrder = req.body.sort_order === undefined ? oldGenre.sort_order : toNumber(req.body.sort_order, oldGenre.sort_order)
    const isActive = req.body.is_active === undefined ? oldGenre.is_active : toBoolean(req.body.is_active, oldGenre.is_active)
    const bannerImageUrl = req.body.banner_image_url === undefined ? oldGenre.banner_image_url : String(req.body.banner_image_url || '').trim()
    const mobileBannerImageUrl = req.body.mobile_banner_image_url === undefined ? oldGenre.mobile_banner_image_url : String(req.body.mobile_banner_image_url || '').trim()

    if (!name || !slug) return res.status(400).json({ ok: false, message: 'Genre name and slug are required' })

    const { data, error } = await supabase
      .from('genres')
      .update({
        name,
        slug,
        sort_order: sortOrder,
        is_active: isActive,
        banner_image_url: bannerImageUrl,
        mobile_banner_image_url: mobileBannerImageUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single()

    if (error) throw error

    await supabase
      .from('featured_genre_tabs')
      .update({
        label: data.name,
        slug: data.slug,
        is_active: data.is_active,
        updated_at: new Date().toISOString(),
      })
      .eq('genre_id', id)
      .eq('is_locked', false)

    const changed = genreChanges(oldGenre, data)

    await logAdminActivity({
      action: changed === 'visibility' ? 'VISIBILITY' : 'UPDATE',
      section_key: 'genres',
      item_id: data.id,
      title: data.name,
      actor,
      details: `${actor} updated genre "${data.name}": ${changed}.`,
    })

    await notifyContentChange(['home', 'genres', 'stories'])

    res.status(200).json({ ok: true, genre: data })
  } catch (error) {
    console.error('UPDATE GENRE ERROR:', error)
    res.status(500).json({ ok: false, message: 'Failed to update genre' })
  }
}

async function deleteGenre(req, res) {
  try {
    const actor = getAdminActor(req)
    const { id } = req.params
    const genre = await getGenreById(id)
    const counts = await getStoryCountsByGenre()
    const storyCount = counts[genre.slug] || 0

    if (storyCount > 0) {
      return res.status(409).json({
        ok: false,
        message: 'This genre is used by stories. Disable it instead.',
        story_count: storyCount,
      })
    }

    await supabase.from('featured_genre_tabs').delete().eq('genre_id', id).eq('is_locked', false)

    const { error } = await supabase.from('genres').delete().eq('id', id)
    if (error) throw error

    await logAdminActivity({
      action: 'DELETE',
      section_key: 'genres',
      item_id: genre.id,
      title: genre.name,
      actor,
      details: `${actor} deleted genre "${genre.name}".`,
    })

    await notifyContentChange(['home', 'genres', 'stories'])

    res.status(200).json({ ok: true, deleted_id: id })
  } catch (error) {
    console.error('DELETE GENRE ERROR:', error)
    res.status(500).json({ ok: false, message: 'Failed to delete genre' })
  }
}

async function getFeaturedGenreTabs(req, res) {
  try {
    const includeInactive =
      req.query.include_inactive === 'true' ||
      req.query.includeInactive === 'true'

    let query = supabase.from('featured_genre_tabs').select('*, genre:genres(*)')

    if (!includeInactive) query = query.eq('is_active', true)

    const { data, error } = await query
      .order('sort_order', { ascending: true })
      .limit(MAX_FEATURED_TABS)

    if (error) throw error

    res.status(200).json({ ok: true, max_tabs: MAX_FEATURED_TABS, tabs: data || [] })
  } catch (error) {
    console.error('GET FEATURED GENRE TABS ERROR:', error)
    res.status(500).json({ ok: false, message: 'Failed to fetch featured genre tabs' })
  }
}

async function updateFeaturedGenreTabs(req, res) {
  try {
    const actor = getAdminActor(req)
    const rawGenreIds = Array.isArray(req.body.genre_ids) ? req.body.genre_ids : []
    const uniqueGenreIds = [...new Set(rawGenreIds.map((id) => String(id || '').trim()).filter(Boolean))]
    const selectedGenreIds = uniqueGenreIds.slice(0, MAX_FEATURED_TABS - 1)

    const { data: selectedGenres, error: selectedGenresError } = await supabase
      .from('genres')
      .select('*')
      .in('id', selectedGenreIds.length ? selectedGenreIds : ['00000000-0000-0000-0000-000000000000'])
      .eq('is_active', true)

    if (selectedGenresError) throw selectedGenresError

    const selectedMap = new Map((selectedGenres || []).map((genre) => [genre.id, genre]))
    const orderedGenres = selectedGenreIds.map((id) => selectedMap.get(id)).filter(Boolean)

    await supabase.from('featured_genre_tabs').delete().eq('is_locked', false)

    const rows = orderedGenres.map((genre, index) => ({
      genre_id: genre.id,
      label: genre.name,
      slug: genre.slug,
      is_locked: false,
      is_active: true,
      sort_order: (index + 1) * 10,
      updated_at: new Date().toISOString(),
    }))

    if (rows.length) {
      const { error: insertError } = await supabase.from('featured_genre_tabs').insert(rows)
      if (insertError) throw insertError
    }

    const { data: todayTab } = await supabase
      .from('featured_genre_tabs')
      .select('*')
      .eq('slug', 'today')
      .maybeSingle()

    if (!todayTab) {
      await supabase.from('featured_genre_tabs').insert({
        label: 'Today',
        slug: 'today',
        is_locked: true,
        is_active: true,
        sort_order: 0,
      })
    } else {
      await supabase
        .from('featured_genre_tabs')
        .update({
          label: 'Today',
          slug: 'today',
          is_locked: true,
          is_active: true,
          sort_order: 0,
          updated_at: new Date().toISOString(),
        })
        .eq('id', todayTab.id)
    }

    const { data: tabs, error: tabsError } = await supabase
      .from('featured_genre_tabs')
      .select('*, genre:genres(*)')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
      .limit(MAX_FEATURED_TABS)

    if (tabsError) throw tabsError

    await logAdminActivity({
      action: 'UPDATE',
      section_key: 'featured_genre_tabs',
      title: 'Featured Genre Tabs',
      actor,
      details: `${actor} updated featured genre tabs: ${orderedGenres.map((genre) => genre.name).join(', ') || 'Today only'}.`,
    })

    await notifyContentChange(['home', 'genres'])

    res.status(200).json({ ok: true, max_tabs: MAX_FEATURED_TABS, tabs: tabs || [] })
  } catch (error) {
    console.error('UPDATE FEATURED GENRE TABS ERROR:', error)
    res.status(500).json({ ok: false, message: 'Failed to update featured genre tabs' })
  }
}

router.get(
  '/',
  publicGenresCacheHitLimit,
  cacheGenresResponse,
  publicGenresReadSpamGuard,
  getGenres
)
router.get(
  '/featured-tabs',
  publicGenresCacheHitLimit,
  cacheGenresResponse,
  publicGenresReadSpamGuard,
  getFeaturedGenreTabs
)
router.get('/admin/records', getAdminGenres)

router.post(
  '/admin/upload-banner',
  (req, res) => res.status(410).json({ ok: false, code: 'LEGACY_MEDIA_UPLOAD_DISABLED', message: 'Use Cloudflare R2 Direct Upload.' }),
  uploadGenreBannerImage,
  cleanupTempFile,
  uploadGenreBanner
)

router.post(
  '/admin/records',
  invalidateGenresAfterMutation,
  createGenre
)
router.put(
  '/admin/records/:id',
  invalidateGenresAfterMutation,
  updateGenre
)
router.delete(
  '/admin/records/:id',
  invalidateGenresAfterMutation,
  deleteGenre
)
router.put(
  '/admin/featured-tabs',
  invalidateGenresAfterMutation,
  updateFeaturedGenreTabs
)

export default router
