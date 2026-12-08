// Server-owned targets only. Never build probe URLs from request parameters.
const READER = 'https://www.shadowerabook.site'
const ADMIN = 'https://admin.shadowerabook.site'
const BACKEND = 'https://shadow-backend-kucw.onrender.com'
const CDN = 'https://cdn.shadowerabook.site'
export const READER_ORIGIN = READER

function directDeployment(value) {
  if (!value) return null
  try {
    const url = new URL(String(value).trim())
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.vercel.app') ||
        url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) return null
    return url.origin
  } catch { return null }
}

// Only an existing public, non-sensitive image may be used. No upload/delete.
function canaryKey(value) {
  const key = String(value || '').trim()
  if (!/^(?:monitoring|story-covers|author-page\/(?:avatars|covers))\/[a-zA-Z0-9._/-]{1,480}$/.test(key)) return null
  if (key.split('/').some(part => !part || part === '.' || part === '..')) return null
  return key
}

export function buildInfrastructureTargets(env = process.env) {
  const key = canaryKey(env.SHADOW_INFRA_R2_CANARY_KEY)
  const readerDirect = directDeployment(env.SHADOW_INFRA_READER_VERCEL_URL)
  const adminDirect = directDeployment(env.SHADOW_INFRA_ADMIN_VERCEL_URL)
  const target = (id, kind, url, extra = {}) => ({ id, kind, url, ...extra })
  return [
    target('reader_domain', 'html', READER),
    target('admin_domain', 'html', ADMIN),
    target('reader_vercel', 'html', readerDirect, { optional: true, protectedDeployment: true }),
    target('admin_vercel', 'html', adminDirect, { optional: true, protectedDeployment: true }),
    target('render_health', 'health', `${BACKEND}/health`),
    target('public_api', 'stories', `${BACKEND}/api/public/stories?limit=1`, { origin: READER }),
    target('supabase_db', 'database', null),
    target('r2_object', 'r2', null, { key, optional: true }),
    target('cdn_image', 'image', key ? `${CDN}/${key.split('/').map(encodeURIComponent).join('/')}` : null, { optional: true }),
    target('cdn_delivery', 'cdn_samples', `${BACKEND}/api/public/stories?limit=5`, { origin: READER }),
    ...['www.shadowerabook.site', 'admin.shadowerabook.site', 'cdn.shadowerabook.site'].map((hostname, i) => ({ id: ['reader_dns', 'admin_dns', 'cdn_dns'][i], kind: 'dns', hostname })),
  ]
}
