import { supabase } from '../config/supabase.js'

function positiveInteger(value, fallback, max) {
  if (typeof value !== 'string' && typeof value !== 'number') return fallback
  const text = String(value)
  if (!/^\d+$/.test(text)) return fallback
  const n = Number(text)
  return Number.isSafeInteger(n) && n > 0 ? Math.min(max, n) : fallback
}

export async function getAdminCharacterRegistrationOverview(query = {}) {
  const { data, error } = await supabase.rpc('admin_character_registration_overview_v1', {
    p_search: typeof query.search === 'string' ? query.search.trim().slice(0, 100) : '',
    p_page: positiveInteger(query.page, 1, 100000),
    p_limit: positiveInteger(query.limit, 20, 50),
  })
  if (error || data?.ok !== true || !Array.isArray(data.items) || !data.summary) {
    console.error('[admin-character-registration]', error?.code || 'INVALID_RESPONSE')
    throw Object.assign(new Error('Character Registration monitoring is temporarily unavailable.'), {
      statusCode: 503, code: 'ADMIN_CHARACTER_REGISTRATION_UNAVAILABLE',
    })
  }
  return data
}

// Manual, bounded queue health and media inventory. No live Cloudflare calls.
export async function getAdminCharacterPipelineStatus() {
  const { data, error } = await supabase.rpc('admin_character_pipeline_status_v1').abortSignal(AbortSignal.timeout(15000))
  const queueKeys = ['tracked_shards','pending_shards','leased_shards','retry_shards','due_shards']
  const mediaKeys = ['private_active_refs','legacy_active_refs','legacy_active_bytes','retired_refs','cleanup_due_refs']
  const countsValid = (obj,keys) => keys.every(key=>Number.isSafeInteger(obj?.[key]) && obj[key]>=0)
  if (error || data?.ok !== true || !countsValid(data.seo,queueKeys) || !countsValid(data.media,mediaKeys) || data.seo.tracked_shards>256 || !Number.isFinite(Date.parse(data.checked_at))) {
    console.error('[admin-character-pipeline]',error?.code||'INVALID_RESPONSE')
    throw Object.assign(new Error('Character pipeline status is temporarily unavailable.'),{statusCode:503,code:'ADMIN_CHARACTER_PIPELINE_UNAVAILABLE'})
  }
  const enabled = key => process.env[key] === 'true'
  const configured = keys => keys.every(key=>Boolean(String(process.env[key]||'').trim()))
  const bucket = key=>String(process.env[key]||'').trim()
  const mediaBucket = bucket('CHARACTER_MEDIA_R2_BUCKET_NAME'), seoBucket = bucket('CHARACTER_SEO_R2_BUCKET_NAME'), publicBucket = bucket('R2_BUCKET_NAME')
  // Only explicit booleans are returned, never env values, keys, tokens, object paths or URLs.
  const flags = {
    seo_publisher_enabled: enabled('AUTHOR_CHARACTER_SEO_PUBLISHER_ENABLED'),
    seo_storage_configured: Boolean(publicBucket && seoBucket && seoBucket!==publicBucket && seoBucket!==mediaBucket && configured(['R2_ACCOUNT_ID','CHARACTER_SEO_R2_ACCESS_KEY_ID','CHARACTER_SEO_R2_SECRET_ACCESS_KEY'])),
    private_media_enabled: enabled('AUTHOR_CHARACTER_PRIVATE_MEDIA_ENABLED'),
    private_storage_configured: Boolean(publicBucket && mediaBucket && mediaBucket!==publicBucket && mediaBucket!==seoBucket && configured(['R2_ACCOUNT_ID','CHARACTER_MEDIA_R2_ACCESS_KEY_ID','CHARACTER_MEDIA_R2_SECRET_ACCESS_KEY']) && /^[0-9a-fA-F]{64}$/.test(process.env.CHARACTER_MEDIA_GRANT_SECRET||'')),
    cleanup_enabled: enabled('AUTHOR_CHARACTER_MEDIA_CLEANUP_ENABLED'),
    slot_purchase_enabled: enabled('AUTHOR_CHARACTER_SLOT_PURCHASE_ENABLED'),
  }
  return {ok:true,checked_at:data.checked_at,seo:Object.fromEntries([...queueKeys,'oldest_pending_change_at','last_queue_change_at'].map(key=>[key,data.seo[key]??null])),media:Object.fromEntries(mediaKeys.map(key=>[key,data.media[key]])),flags}
}
