// Read-only descriptions of existing routes and intended access rules.
// No middleware, rate-limit counters or policy enforcement lives here.
const PUBLIC = 'src/routes/publicStories.routes.js'
const LEGACY = 'src/routes/books.routes.js'
const POLICY = 'src/services/seo/memberContentPolicy.service.js'
const RULES = [
  { id: 'episode_read', pattern: /^\/api\/public\/stories\/[^/]+\/episodes\/[^/]+$/i, route: 'GET /api/public/stories/:id/episodes/:id', section: 'Reading (Novel / Manga / Chat Story)', kind: 'content', policy: 'reader_required', source: PUBLIC, limit: '120 IP/min (episode detail); reader_read 300/60s; member gate adds 600 IP / 180 account per min when enabled' },
  { id: 'legacy_episode', pattern: /^\/api\/books\/episodes\/[^/]+$/i, route: 'GET /api/books/episodes/:id', section: 'Reading (legacy)', kind: 'content', policy: 'reader_required_intended', source: LEGACY, limit: 'reader_read 300/60s; legacy path outside member gate' },
  { id: 'legacy_episode_list', pattern: /^\/api\/books\/[^/]+\/episodes$/i, route: 'GET /api/books/:id/episodes', section: 'Reading (legacy)', kind: 'content_list', policy: 'reader_required_for_content_intended', source: LEGACY, limit: 'reader_read 300/60s; legacy path outside member gate' },
  { id: 'story_catalogue', pattern: /^\/api\/public\/stories$/i, route: 'GET /api/public/stories', section: 'Catalogue', kind: 'metadata', policy: 'member_flag', source: PUBLIC, limit: '1500 list-cache-hit/min; reader_read 300/60s after cache; member gate 600 IP / 180 account per min when enabled' },
  { id: 'distribution_pool', pattern: /^\/api\/public\/stories\/distribution-pool$/i, route: 'GET /api/public/stories/distribution-pool', section: 'Discover / distribution', kind: 'metadata', policy: 'member_flag', source: PUBLIC, limit: '60/min distribution; member gate limits when enabled' },
  { id: 'episode_list', pattern: /^\/api\/public\/stories\/[^/]+\/episodes$/i, route: 'GET /api/public/stories/:id/episodes', section: 'Episode list', kind: 'content_list', policy: 'member_flag', source: PUBLIC, limit: 'reader_read 300/60s; member gate limits when enabled' },
  { id: 'recommendations', pattern: /^\/api\/public\/stories\/[^/]+\/recommendations$/i, route: 'GET /api/public/stories/:id/recommendations', section: 'Recommendations', kind: 'metadata', policy: 'member_flag', source: PUBLIC, limit: 'reader_read 300/60s; member gate limits when enabled' },
  { id: 'story_detail', pattern: /^\/api\/public\/stories\/[^/]+$/i, route: 'GET /api/public/stories/:id', section: 'Story detail', kind: 'metadata', policy: 'member_flag', source: PUBLIC, limit: 'reader_read 300/60s; member gate limits when enabled' },
  { id: 'exclusive_list', pattern: /^\/api\/public\/shadow-exclusive\/stories$/i, route: 'GET /api/public/shadow-exclusive/stories', section: 'Shadow Exclusive', kind: 'metadata', policy: 'member_flag', source: PUBLIC, limit: 'reader_read 300/60s; member gate limits when enabled' },
  { id: 'exclusive_detail', pattern: /^\/api\/public\/shadow-exclusive\/stories\/[^/]+$/i, route: 'GET /api/public/shadow-exclusive/stories/:id', section: 'Shadow Exclusive', kind: 'metadata', policy: 'member_flag', source: PUBLIC, limit: 'reader_read 300/60s; member gate limits when enabled' },
  ...['weekly-updates','story-updates','latest-episodes'].map(id => ({
    id, pattern: new RegExp('^/api/public/' + id + '$','i'), route: 'GET /api/public/' + id,
    section: 'Updates', kind: 'metadata', policy: 'member_flag', source: PUBLIC, limit: 'reader_read 300/60s; member gate limits when enabled',
  })),
].map(rule => Object.freeze(rule))

export function protectionRuleFor(method, path) {
  if (method !== 'GET' || typeof path !== 'string' || path.length > 8192) return null
  const pathname = path.split('?', 1)[0].replace(/\/+$/, '')
  return RULES.find(rule => rule.pattern.test(pathname)) || null
}

export function protectionRuleCatalog() {
  return RULES.map(({ pattern, ...rule }) => ({ ...rule }))
}

export function expectedProtection(rule, memberEnabled) {
  if (rule.policy === 'member_flag') return memberEnabled ? 'Existing member gate requires a reader account' : 'Member gate disabled; public metadata is not an account violation'
  if (rule.policy === 'reader_required_for_content_intended') return 'Intended account-only story content; metadata may be public'
  return rule.policy === 'reader_required_intended' ? 'Intended account-only story content (legacy route)' : 'Reader account required for episode content'
}

function nonempty(value) {
  // Never stringify, copy, hash or store a content value.
  if (typeof value === 'string') return /\S/.test(value.slice(0, 512))
  return Array.isArray(value) && value.length > 0
}
function episodeHasContent(episode) {
  return !!episode && (nonempty(episode.content) || nonempty(episode.pages))
}

export function inspectProtectionPayload(rule, body, status) {
  if (!rule || status < 200 || status >= 300 || !body || typeof body !== 'object' || body.ok === false) return 'not_observed'
  if (rule.kind === 'content') {
    if (episodeHasContent(body.episode)) return 'content_field_present'
    return body.episode && typeof body.episode === 'object' ? 'no_content_field_observed' : 'unknown_payload'
  }
  if (rule.kind === 'content_list') {
    if (!Array.isArray(body.episodes)) return 'unknown_payload'
    for (let i = 0; i < Math.min(32, body.episodes.length); i++) {
      if (episodeHasContent(body.episodes[i])) return 'content_field_present'
    }
    return body.episodes.length > 32 ? 'list_sample_incomplete' : 'no_content_field_observed'
  }
  return body.ok === true ? 'successful_json' : 'unknown_payload'
}

export function readerAuthEvidence(req, status, verifyReader) {
  if (req?.user?.type === 'reader' && req.user.user_id) return 'reader_middleware'
  const header = req?.headers?.authorization
  if (!header) return 'no_authorization'
  // Verify only successful selected reads with an authorization header for which
  // the existing reader middleware has not established identity. No DB lookup.
  if (status < 200 || status >= 300) return 'credential_unverified'
  if (typeof header !== 'string' || header.length > 8192 || !header.startsWith('Bearer ')) return 'credential_invalid'
  try {
    const result = verifyReader?.(header.slice(7))
    if (result?.type === 'reader' && result.user_id) return 'reader_jwt_only'
    return result ? 'non_reader_jwt' : 'credential_unverified'
  } catch {
    return 'credential_invalid'
  }
}

export function protectionFinding(rule, { status, auth, payload, memberEnabled, supabaseCalls }) {
  if (status === 429) return 'rate_limited'
  if ([401, 403].includes(status)) return supabaseCalls > 0 ? 'denied_with_supabase_activity' : 'access_denied'
  if (status === 423) return 'locked'
  if (status < 200 || status >= 300) return 'other_response'
  const noReader = ['no_authorization','credential_invalid'].includes(auth)
  const unknownReader = ['credential_unverified','non_reader_jwt'].includes(auth)
  if (payload === 'content_field_present' && (noReader || unknownReader)) {
    return noReader ? 'confirmed_uncredentialed_content' : 'review_content_credential'
  }
  if (memberEnabled && rule.policy === 'member_flag' && auth !== 'reader_middleware') return 'review_member_gate_success'
  if (rule.policy === 'reader_required' && ((memberEnabled && auth !== 'reader_middleware') || noReader || unknownReader)) return 'review_member_gate_success'
  if (rule.kind === 'content' && ['unknown_payload','not_observed'].includes(payload) && (noReader || unknownReader)) return 'review_uninspected_success'
  return 'observed_success'
}

export const PROTECTION_RULE_SOURCE = POLICY
