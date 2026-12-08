// Backend-only compatibility adapter for the compact Seller configuration.
// Existing consumers keep their original strict flag checks. No DB writes,
// no public configuration output, and no change to Referral environment keys.
const MASTER = 'SHADOW_SELLER_ENABLED'
const ACCOUNTING = 'SHADOW_SELLER_ACCOUNTING_ENABLED'
const UI_FLAGS = Object.freeze([
  'SHADOW_SELLER_API_READY',
  'SHADOW_SELLER_CATALOG_READY',
  'SHADOW_SELLER_STORY_READY',
  'SHADOW_SELLER_PUBLIC_READY',
  'SHADOW_SELLER_TRACKING_READY',
  'SHADOW_SELLER_QUALIFIED_READ_READY',
  'SHADOW_SELLER_ADMIN_READ_READY',
  'SHADOW_SELLER_ADMIN_STATUS_READY',
  'SHADOW_SELLER_AVATAR_READY',
])
const ACCOUNTING_FLAGS = Object.freeze([
  'SHADOW_SELLER_EPISODE_ACCOUNTING_READY',
  'SHADOW_SELLER_PDF_ACCOUNTING_READY',
  'SHADOW_SELLER_PDF_STOREFRONT_READY',
])
const STAGING_FLAGS = Object.freeze([
  'SHADOW_SELLER_PDF_SHARED_ABA_STAGING',
  'SHADOW_SELLER_PDF_ABA_STAGING_BRIDGE',
])
function validSecret(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false
  const bytes = Buffer.from(value, 'base64url')
  return bytes.length === 32 && bytes.toString('base64url') === value && new Set(bytes).size > 1
}
const validSwitch = value => value === undefined || value === 'true' || value === 'false'

// Run exactly once at startup, after loading dotenv and before other server
// modules evaluate. Generated aliases live only in the Node process. Do not
// persist them to Render, log the secret, or use them to enable DB policy.
export function applySellerCompactEnvironment(env = process.env) {
  if (env[MASTER] === undefined && env[ACCOUNTING] === undefined) {
    return Object.freeze({ mode: 'legacy', reason: 'LEGACY_UNCHANGED' })
  }
  const master = env[MASTER]
  const accounting = env[ACCOUNTING]
  const explicitMode = env.SHADOW_DEPLOYMENT_ENV
  const deployment = explicitMode === undefined && env.RENDER === 'true'
    ? 'production' : explicitMode
  const stagingConflict = STAGING_FLAGS.some(key => env[key] === 'true')
  let reason = 'READY'
  let enabled = false
  let accountingEnabled = false
  if (!validSwitch(master) || !validSwitch(accounting)) reason = 'INVALID_SWITCH'
  else if (deployment !== 'production' || stagingConflict) reason = 'PRODUCTION_MODE_REQUIRED'
  else if (master !== 'true') reason = 'MASTER_DISABLED'
  else if (!validSecret(env.SHADOW_SELLER_GUEST_SECRET)) reason = 'GUEST_SECRET_INVALID'
  else {
    enabled = true
    if (accounting !== 'true') reason = 'ACCOUNTING_DISABLED'
    else if (env.SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY !== 'true') reason = 'REFERRAL_ACCOUNTING_REQUIRED'
    else accountingEnabled = true
  }
  // Compact mode owns these aliases, including stale legacy values. Preserve
  // all unrelated settings and the existing shared Referral switches.
  for (const key of UI_FLAGS) env[key] = String(enabled)
  for (const key of ACCOUNTING_FLAGS) env[key] = String(accountingEnabled)
  for (const key of STAGING_FLAGS) env[key] = 'false'
  // Keep production drain mode even if new checkout issuance is disabled.
  // Never override an explicitly configured non-production deployment.
  if (deployment === 'production') env.SHADOW_DEPLOYMENT_ENV = 'production'
  return Object.freeze({ mode: 'compact', enabled, accountingEnabled, reason })
}
