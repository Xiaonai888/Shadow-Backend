// Canonical URLs must be the reader-facing domain, not the API origin.
export const CHARACTER_SITE_ORIGIN = 'https://www.shadowerabook.site'
export const CHARACTER_SITEMAP_LIMIT = 10000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const PREFIX = /^[0-9a-f]{2}$/
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n'
const XML_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9'
export const seoEnabled = (env = process.env) => env.AUTHOR_CHARACTER_SEO_ENABLED === 'true'
export function validSitemapShard(value) { return typeof value === 'string' && (value === 'all' || PREFIX.test(value)) }
export function seoError(code = 'CHARACTER_SITEMAP_UNAVAILABLE', statusCode = 503) {
  return Object.assign(new Error('Character sitemap unavailable.'), { code, statusCode })
}
function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[ch]))
}
export function renderCharacterSitemapIndex(data) {
  const shards = data?.shards
  if (data?.ok !== true || !Array.isArray(shards) || shards.length > 256 || !shards.length || shards.some(x => !validSitemapShard(x)) || new Set(shards).size !== shards.length || (shards.includes('all') && shards.length !== 1)) throw seoError()
  return XML_HEAD + `<sitemapindex xmlns="${XML_NS}">\n` + [...shards].sort().map(shard => `<sitemap><loc>${escapeXml(`${CHARACTER_SITE_ORIGIN}/sitemap-characters-${shard}.xml`)}</loc></sitemap>`).join('\n') + '\n</sitemapindex>\n'
}
export function renderCharacterSitemapPage(data, shard) {
  if (!validSitemapShard(shard)) throw seoError('CHARACTER_SITEMAP_INVALID_SHARD', 404)
  if (data?.ok === false && data.code === 'CHARACTER_SITEMAP_OVERFLOW') throw seoError(data.code)
  const items = data?.items
  if (data?.ok !== true || !Array.isArray(items) || items.length > CHARACTER_SITEMAP_LIMIT) throw seoError()
  const seen = new Set()
  const urls = items.map(row => {
    if (!row || typeof row.id !== 'string' || !UUID.test(row.id) || (shard !== 'all' && !row.id.startsWith(shard)) || seen.has(row.id)) throw seoError()
    seen.add(row.id)
    if (typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))) throw seoError()
    const url = `${CHARACTER_SITE_ORIGIN}/event/characters/${row.id}`
    return `<url><loc>${escapeXml(url)}</loc><lastmod>${new Date(row.updated_at).toISOString()}</lastmod></url>`
  })
  return XML_HEAD + `<urlset xmlns="${XML_NS}">\n` + urls.join('\n') + '\n</urlset>\n'
}
