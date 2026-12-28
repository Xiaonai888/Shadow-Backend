import { supabase } from '../config/supabase.js'
import {
  getAuthorStorePdfOwnership,
  getSmartPdfRecommendationOwnership,
} from './authorStorePdfOwnership.service.js'
import { readSmartPdfCandidatePage, getSmartPdfCatalogCount } from './smartPdfCatalog.service.js'
import { currentSmartPdfCampaignWindow, priceSmartPdfCandidate, buildSmartPdfCampaignResponse } from './smartPdfCampaign.service.js'
import { readSmartPdfRecentExposure, readSmartPdfExposureTotals } from './smartPdfExposure.service.js'
import { SMART_PDF_POLICY, normalizeSmartPdfLanguage } from './smartPdfPolicy.service.js'
import { selectSmartPdfCandidates, smartPdfStableHash } from './smartPdfSelection.service.js'

const MAX_SELECTED = SMART_PDF_POLICY.ownershipBatchSize * SMART_PDF_POLICY.maxOwnershipBatches

export async function selectSmartPdfPromotion({
  readerIdentity, language = 'km', interests = {}, excludedProductIds = [],
  db = supabase, now = Date.now(),
} = {}) {
  const selectedLanguage = normalizeSmartPdfLanguage(language)
  if (!selectedLanguage) throw new TypeError('Invalid PDF Story Language')
  const readerHash = String(readerIdentity?.readerHash || '')
  if (!/^[0-9a-f]{64}$/.test(readerHash)) throw new TypeError('Verified PDF reader identity is required')
  const readerId = String(readerIdentity?.readerId || '')
  const window = currentSmartPdfCampaignWindow(now)
  const empty = () => buildSmartPdfCampaignResponse([], { language: selectedLanguage, window })
  const total = await getSmartPdfCatalogCount({ language: selectedLanguage, db, now })
  if (!total) return empty()
  const pages = Math.ceil(total / SMART_PDF_POLICY.pageSize)
  const start = smartPdfStableHash(`${readerHash}:${window.rotation_key}:${selectedLanguage}`) % pages
  const eligibleById = new Map()
  for (let offset = 0; offset < Math.min(SMART_PDF_POLICY.maxCandidatePages, pages); offset += 1) {
    const page = await readSmartPdfCandidatePage({
      language: selectedLanguage,
      offset: ((start + offset) % pages) * SMART_PDF_POLICY.pageSize,
      limit: SMART_PDF_POLICY.pageSize,
      db, now,
    })
    for (const record of page.records) {
      if (eligibleById.has(record.product_id)) continue
      const offer = priceSmartPdfCandidate(record, { window })
      if (offer) eligibleById.set(offer.product_id, { record, offer })
    }
    if (eligibleById.size >= MAX_SELECTED) break
  }
  if (!eligibleById.size) return empty()
  const [recentExposure, exposureTotals] = await Promise.all([
    readSmartPdfRecentExposure(readerHash, { db, now }),
    readSmartPdfExposureTotals([...eligibleById.keys()], { db, now }),
  ])
  const ranked = selectSmartPdfCandidates({
    candidates: [...eligibleById.values()].map((entry) => entry.record),
    readerKey: readerHash,
    slotKey: window.rotation_key,
    interests,
    recentExposure,
    exposureTotals,
    limit: Math.min(MAX_SELECTED, eligibleById.size),
    now,
  })
  const previouslyShown = new Set(excludedProductIds.map((id) => String(id).toLowerCase()))
  const ordered = [
    ...ranked.filter((record) => !previouslyShown.has(record.product_id)),
    ...ranked.filter((record) => previouslyShown.has(record.product_id)),
  ]
  const chosen = []
  if (!readerId) {
    for (const record of ordered.slice(0, SMART_PDF_POLICY.maxRecommendations)) {
      const offer = eligibleById.get(record.product_id)?.offer
      if (offer) chosen.push(offer)
    }
  } else {
    const firstSize = Math.min(SMART_PDF_POLICY.ownershipBatchSize, ordered.length)
    for (let offset = 0; offset < ordered.length && chosen.length < SMART_PDF_POLICY.maxRecommendations;) {
      const firstBatch = offset === 0
      const batch = firstBatch ? ordered.slice(0, firstSize) : ordered.slice(offset)
      const states = firstBatch
        ? await getAuthorStorePdfOwnership(readerId, batch.map((item) => item.product_id))
        : await getSmartPdfRecommendationOwnership(readerId, batch.map((item) => item.product_id))
      // Preserve existing delivery semantics: only purchased products are hidden.
      // Payment pending/recovery items are intentionally handled by checkout guards.
      const visible = new Set((Array.isArray(states) ? states : [])
        .filter((item) => item.product_type === 'pdf' && item.state !== 'purchased')
        .map((item) => String(item.product_id)))
      for (const record of batch) {
        if (!visible.has(record.product_id)) continue
        const offer = eligibleById.get(record.product_id)?.offer
        if (!offer) continue
        chosen.push(offer)
        if (chosen.length >= SMART_PDF_POLICY.maxRecommendations) break
      }
      offset += batch.length
    }
  }
  if (currentSmartPdfCampaignWindow().rotation_key !== window.rotation_key) {
    const error = new Error('PDF promotion slot changed during selection')
    error.statusCode = 409
    throw error
  }
  return buildSmartPdfCampaignResponse(chosen, { language: selectedLanguage, window })
}
