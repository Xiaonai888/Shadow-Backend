// Explicit opt-in only. An omitted value is a compatibility no-op, not consent.
const invalid = (code, message, statusCode=400) => Object.assign(new Error(message), {code,statusCode})
const isTimestamp = value => typeof value==='string' && value.length<=40 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value))
export function characterSeoConsentArgs(body, operation) {
  if (!body || !Object.hasOwn(body,'seo_profile_consent')) return {}
  if (!['create','update'].includes(operation) || typeof body.seo_profile_consent!=='boolean') throw invalid('CHARACTER_SEO_CONSENT_INVALID','Invalid profile publication permission.')
  const allow=body.seo_profile_consent
  if (!allow) return {p_seo_profile_consent:false}
  if (body.visibility!=='public') throw invalid('CHARACTER_SEO_CONSENT_INVALID','Only a public character can publish a profile image.')
  if (operation==='create') return {p_seo_profile_consent:true}
  const expected=body.seo_profile_expected_updated_at
  if (!isTimestamp(expected)) throw invalid('CHARACTER_SEO_CONSENT_STALE','Reload this character before enabling image discovery.',409)
  // Keep PostgreSQL microseconds; never round with new Date().toISOString().
  return {p_seo_profile_consent:true,p_seo_expected_updated_at:expected}
}
