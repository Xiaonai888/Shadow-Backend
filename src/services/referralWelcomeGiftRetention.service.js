import { REFERRAL_WELCOME_GIFT as gift } from './referralWelcomeGiftPolicy.service.js'
const ref=gift.referenceId
const reminder='daily_checkin_reminder_'
function timestamp(value) {
  if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) throw new TypeError('Invalid retention cutoff')
  return value
}
// All old mails still use the normal retention rules. Only an unclaimed exact
// welcome reference bypasses them. Call on the existing user-scoped query.
export function applyReferralWelcomeGiftRetention(query,{generalCutoff,reminderCutoff}) {
  const general=timestamp(generalCutoff), recent=timestamp(reminderCutoff)
  return query.or(`and(reference_id.eq.${ref},claimed_at.is.null),and(created_at.gte.${general},or(reference_id.is.null,reference_id.not.ilike.${reminder}%,created_at.gte.${recent}))`)
}
// Apply to the existing user-scoped general cleanup UPDATE before execution.
export function excludeUnclaimedReferralWelcomeGift(query) {
  return query.or(`reference_id.is.null,reference_id.neq.${ref},claimed_at.not.is.null`)
}
