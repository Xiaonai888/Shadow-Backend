import { UUID } from './stock.mjs'
export const PREVIEW_ROOT = '/story-preview/'
export const INDEX_PATH = '/sitemap-stories.xml'
export const INDEX_ROBOTS = 'index,follow,nosnippet,noimageindex,max-image-preview:none,max-video-preview:0'
const esc = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const labels = {km:'ចូលគណនី ឬបង្កើតគណនី',en:'Log in or create an account',zh:'登录或注册',ko:'로그인 또는 계정 만들기',ja:'ログインまたはアカウントを作成'}
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n'
const NS = 'http://www.sitemaps.org/schemas/sitemap/0.9'
export function previewPath(id) {
  if (typeof id !== 'string' || !UUID.test(id)) throw Error('SEO_ID_INVALID')
  return PREVIEW_ROOT + id
}
export function renderPreview(row, origin) {
  const title = esc(row.title)
  // The existing app route stays untouched; its route gate must enforce login.
  // Same HTML for all visitors. No token, JavaScript, cover, synopsis, or episode list.
  return `<!doctype html><html lang="${esc(row.language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Shadow</title><meta name="robots" content="${INDEX_ROBOTS}"><link rel="canonical" href="${esc(origin+previewPath(row.id))}"></head><body><main><p>Shadow</p><h1>${title}</h1><a href="/story/${row.id}">${esc(labels[row.language])}</a></main></body></html>\n`
}
export function renderIndex(manifest, origin) {
  if (!manifest.shards.length) return XML+`<urlset xmlns="${NS}"></urlset>\n`
  return XML+`<sitemapindex xmlns="${NS}">${manifest.shards.map(s=>`<sitemap><loc>${esc(origin+`/sitemap-stories-${s.prefix}.xml`)}</loc></sitemap>`).join('')}</sitemapindex>\n`
}
export function renderShard(rows, origin) {
  return XML+`<urlset xmlns="${NS}">${rows.map(r=>`<url><loc>${esc(origin+previewPath(r.id))}</loc></url>`).join('')}</urlset>\n`
}
