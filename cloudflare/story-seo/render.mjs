import { UUID, normalizeStoryPreview, publicStoryCover } from './stock.mjs'
export const PREVIEW_ROOT = '/story-preview/'
export const INDEX_PATH = '/sitemap-stories.xml'
// Keep text-only policy for rows without an approved public cover.
export const INDEX_ROBOTS = 'index,follow,nosnippet,noimageindex,max-image-preview:none,max-video-preview:0'
export const IMAGE_INDEX_ROBOTS = 'index,follow,nosnippet,max-image-preview:standard,max-video-preview:0'
export const robotsForStory = (row, mediaOrigin) => publicStoryCover(row,mediaOrigin) ? IMAGE_INDEX_ROBOTS : INDEX_ROBOTS
const esc = value => String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const labels = {km:'ចូលគណនី ឬបង្កើតគណនី',en:'Log in or create an account',zh:'登录或注册',ko:'로그인 또는 계정 만들기',ja:'ログインまたはアカウントを作成'}
const details = {
 km:{author:'អ្នកនិពន្ធ',type:'ប្រភេទរឿង',genre:'ចំណាត់ប្រភេទ',language:'ភាសា',summary:'សេចក្តីសង្ខេប',name:'ភាសាខ្មែរ',novel:'ប្រលោមលោក',manga:'Manga',chat_story:'Chat Story',locked:'ចូលគណនីដើម្បីអានរឿង និងមើលព័ត៌មានបន្ត។'},
 en:{author:'Author',type:'Format',genre:'Genre',language:'Language',summary:'Preview',name:'English',novel:'Novel',manga:'Manga',chat_story:'Chat Story',locked:'Sign in to read the story and explore more.'},
 zh:{author:'作者',type:'形式',genre:'类型',language:'语言',summary:'简介',name:'中文',novel:'小说',manga:'漫画',chat_story:'聊天故事',locked:'登录后阅读并查看更多内容。'},
 ko:{author:'작가',type:'형식',genre:'장르',language:'언어',summary:'소개',name:'한국어',novel:'소설',manga:'만화',chat_story:'채팅 소설',locked:'로그인하여 작품과 더 많은 정보를 확인하세요.'},
 ja:{author:'作者',type:'形式',genre:'ジャンル',language:'言語',summary:'あらすじ',name:'日本語',novel:'小説',manga:'漫画',chat_story:'チャット小説',locked:'ログインして作品や詳細をご覧ください。'}
}
const XML = '<?xml version="1.0" encoding="UTF-8"?>\n'
const NS = 'http://www.sitemaps.org/schemas/sitemap/0.9'
export function previewPath(id) {
  if (typeof id !== 'string' || !UUID.test(id)) throw Error('SEO_ID_INVALID')
  return PREVIEW_ROOT + id
}
export function renderPreview(row, origin, mediaOrigin) {
  const title = esc(row.title), l = details[row.language]
  // Same HTML for all visitors. No script, tracking, API call or episode data.
  // Existing title-only stock continues to render exactly as before.
  const cover = publicStoryCover(row,mediaOrigin)
  const image = cover ? `<img src="${esc(cover)}" alt="${title}" decoding="async" width="240">` : ''
  let extra = ''
  if (Object.hasOwn(row,'preview')) {
    const p = normalizeStoryPreview(row.preview)
    const fields = [[l.author,p.author],[l.type,p.type ? l[p.type] : null],[l.genre,p.genre],[l.language,l.name]]
    extra = `<dl>${fields.filter(([,v])=>v).map(([k,v])=>`<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>${p.summary?`<section><h2>${esc(l.summary)}</h2><p>${esc(p.summary)}</p></section>`:''}<p>${esc(l.locked)}</p>`
  }
  return `<!doctype html><html lang="${esc(row.language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | Shadow</title><meta name="robots" content="${robotsForStory(row,mediaOrigin)}"><link rel="canonical" href="${esc(origin+previewPath(row.id))}"></head><body><main><p>Shadow</p><h1>${title}</h1>${image}${extra}<a href="/story/${row.id}">${esc(labels[row.language])}</a></main></body></html>\n`
}
export function renderIndex(manifest, origin) {
  if (!manifest.shards.length) return XML+`<urlset xmlns="${NS}"></urlset>\n`
  return XML+`<sitemapindex xmlns="${NS}">${manifest.shards.map(s=>`<sitemap><loc>${esc(origin+`/sitemap-stories-${s.prefix}.xml`)}</loc></sitemap>`).join('')}</sitemapindex>\n`
}
export function renderShard(rows, origin, mediaOrigin) {
  const urls = rows.map(r=>{
    const cover = publicStoryCover(r,mediaOrigin)
    return `<url><loc>${esc(origin+previewPath(r.id))}</loc>${cover?`<image:image><image:loc>${esc(cover)}</image:loc></image:image>`:''}</url>`
  })
  const imageNs = rows.some(r=>publicStoryCover(r,mediaOrigin)) ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : ''
  return XML+`<urlset xmlns="${NS}"${imageNs}>${urls.join('')}</urlset>\n`
}
