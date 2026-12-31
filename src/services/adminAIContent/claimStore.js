// Trusted server-only RPC adapter. This does not publish anything, update content,
// start a timer or enable a feature flag. SQL checks the flag, schedule and quota.
import { LANGUAGES, slugPattern } from './model.js';

class ClaimError extends Error { constructor(code, status=503) { super(code); this.code=code; this.status=status; } }
async function executeClaim(query) {
  try {
    if (typeof query?.abortSignal === 'function') query = query.abortSignal(AbortSignal.timeout(8000));
    const result = await query;
    if (!result || result.error) throw new ClaimError('AIC_RESERVE_UNAVAILABLE');
    return result.data;
  } catch { throw new ClaimError('AIC_RESERVE_UNAVAILABLE'); }
}

export function createContentClaimStore(db) {
  if (typeof db?.rpc !== 'function') throw new TypeError('AIC_CLAIM_DB_REQUIRED');
  return Object.freeze({
    async reserve(language, categoryId, slot) {
      if (!LANGUAGES.includes(language) || typeof categoryId !== 'string' || !slugPattern.test(categoryId)) {
        throw new ClaimError('AIC_INVALID_SCOPE', 400);
      }
      if (!slot || typeof slot.slotAt !== 'string' || typeof slot.slotKey !== 'string'
        || slot.slotKey.length > 128 || !/^\d{4}-\d\d-\d\dT\d\d:\d\d@[^@]+$/.test(slot.slotKey)
        || !Number.isFinite(Date.parse(slot.slotAt))
        || new Date(slot.slotAt).toISOString() !== slot.slotAt) {
        throw new ClaimError('AIC_INVALID_SLOT', 400);
      }
      let query;
      try { query = db.rpc('shadow_aic_reserve_slot_v1', {
        p_language: language, p_category_id: categoryId,
        p_slot_at: slot.slotAt, p_slot_key: slot.slotKey,
      }); } catch { throw new ClaimError('AIC_RESERVE_UNAVAILABLE'); }
      const result = await executeClaim(query);
      if (!Array.isArray(result) || result.length > 1) throw new ClaimError('AIC_DATABASE_UNAVAILABLE');
      if (result.length === 0) return null;
      const row = result[0];
      if (!row || typeof row.job_id !== 'string' || typeof row.content_id !== 'string'
        || row.slot_key !== slot.slotKey || !['AI','MANUAL'].includes(row.source)) {
        throw new ClaimError('AIC_DATABASE_UNAVAILABLE');
      }
      return Object.freeze({jobId:row.job_id, contentId:row.content_id, slotKey:row.slot_key, source:row.source});
    },
  });
}
