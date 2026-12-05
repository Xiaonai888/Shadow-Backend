import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

// Static regression checks, not an Express runtime/security proof.
const mount = "app.use('/api', directUploadIngressGuard)"
const marker = 'app.locals.directUploadIngressGuardMounted = true'
const ingressImport = "import { directUploadIngressGuard } from './src/middleware/directUploadIngressGuard.middleware.js'"
const disabled = "(req, res) => res.status(410).json({ ok: false, code: 'LEGACY_MEDIA_UPLOAD_DISABLED', message: 'Use Cloudflare R2 Direct Upload.' }),"
const count = (s, fragment) => s.split(fragment).length - 1
const once = (s, fragment, label) => assert.equal(count(s, fragment), 1, label)
const before = (s, a, b, label) => assert.ok(s.includes(a) && s.includes(b) && s.indexOf(a) < s.indexOf(b), label)
const has = (s, fragment, label) => assert.ok(s.includes(fragment), label)
const route = name => `src/routes/${name}.routes.js`

export function verifyUploadSources(read) {
  const server = read('server.js')
  once(server, ingressImport, 'Ingress import must exist exactly once')
  once(server, mount, 'Ingress mount must exist exactly once')
  once(server, marker, 'Ingress mounted marker must exist exactly once')
  before(server, 'app.use(ipsEnforcement)', mount, 'Keep IPS before ingress')
  before(server, mount, marker, 'Set mounted marker after ingress')
  for (const boundary of ['app.use(express.json(', 'app.use(express.urlencoded(', "'/api/payment-receipts',", "'/api/payment-receipt-campaigns',", "'/api/payment-receipt-review',", "'/api/payment-receipt-order-binding',", "'/api/payment-receipt-approval-readiness',", "app.use('/api', globalMediaUploadGuard)"]) {
    before(server, mount, boundary, `Ingress must precede ${boundary}`)
  }
  const system = read(route('adminSystemControl'))
  has(system, "'/snapshot',\n  snapshotGuard,\n  viewSystemControl,", 'System Control snapshot access must remain protected')
  once(system, '...getDirectUploadIngressSnapshot(),', 'Expose ingress counters once')
  has(system, 'guard_mounted: req.app.locals.directUploadIngressGuardMounted === true', 'Mounted status must not be hardcoded')

  // These two wrappers serve 7 reviewed metadata routes. Keep JSON/URL-only multipart.
  for (const [name, fn, uses] of [['slides','uploadSlideImage',2], ['advertisements','uploadAdvertisementImage',5]]) {
    const s = read(route(name))
    once(s, `function ${fn}(req, res, next) {\n  upload.none()(req, res, (error) => {`, `${name}: metadata-only parser`)
    assert.equal(count(s, `  ${fn},`), uses, `${name}: review changed metadata route inventory`)
    assert.ok(!/\bupload\s*\.\s*(?:single|array|fields|any)\s*\(/.test(s), `${name}: file parser restored`)
  }
  const mall = read(route('shadowMallProducts'))
  assert.equal(count(mall, 'runUpload(upload.none()),'), 7, 'Shadow Mall: all 7 metadata routes must use upload.none()')
  assert.ok(!/\brunUpload\s*\(\s*upload\s*\.\s*(?:single|fields|array|any)\s*\(/.test(mall), 'Shadow Mall: file parser restored')
  has(mall, 'handler(req, res, (error) => {', 'Shadow Mall: wrapper must invoke reviewed parser')

  // Retain old functions for rollback, but require the terminal 410 ahead of each parser.
  for (const [name, pre, next] of [
    ['authorMedia','  requireUser,','  uploadProfileImage,'],
    ['adminChatStoryGallery','  galleryLimiter,','  uploadGalleryImages,'],
    ['adminStickerLibrary','  canManage,','  acceptCover,'],
    ['genres',"  '/admin/upload-banner',",'  uploadGenreBannerImage,'],
    ['adminReaderMails','  requireAdmin,','  uploadReaderMailImage,'],
    ['adminNotifications','  requireAdmin,','  uploadNotificationImage,'],
    ['authorStories','  enforceAuthorStoryDailyLimit,','  uploadStoryMedia,'],
    ['readerStories','  enforceReaderStoryDailyLimit,','  uploadStoryMedia,'],
  ]) {
    const s = read(route(name))
    once(s, `${pre}\n  ${disabled}\n${next}`, `${name}: terminal 410 must precede legacy upload`)
  }
  const story = read(route('storyMedia'))
  has(story, "router.use(['/upload-novel-image', '/upload-manga-page', '/upload-manga-page-v2', '/upload-image'], (req, res, next) => {\n  if (req.method !== 'POST') return next()\n  return res.status(410).json({", 'Story media: all four legacy POST routes must remain disabled')
  assert.ok(!story.includes('MEDIA_LEGACY_UPLOAD_ENABLED'), 'Story media: do not re-enable fallback via ENV')
  before(story, 'router.use([\'/upload-novel-image\'', "router.post(\n  '/upload-novel-image'", 'Story media: rejection must precede upload')
  const apps = read(route('adminAppSettings'))
  has(apps, "if (String(req.params.appKey || '').trim() !== 'shadow-studio') return res.status(410).json(", 'App brush: reject non-Studio legacy')
  has(apps, "['shadow-studio', 'shadow-docs', 'shadow-fx', 'enhance-local', 'pic-to-art', 'qr-barcode'].includes", 'All six App profiles use direct proof')
  has(apps, "return res.status(404).json({ ok: false, message: 'App not found' })", 'Unknown app must not fall back')
  assert.ok(!apps.includes("return runSingle('profile')(req, res, next)"), 'App profile: legacy fallback restored')
}

// Inventory candidates only. A retained disabled helper is not automatically a live upload.
// Print filenames/line numbers, never request contents or source lines.
export function inventoryUploadParsers(root) {
  const findings = []
  function walk(dir) {
    for (const item of readdirSync(join(root, dir), { withFileTypes: true })) {
      const p = join(dir, item.name)
      if (item.isDirectory() && !['tests','__tests__','node_modules'].includes(item.name)) walk(p)
      else if (item.isFile() && /\.(?:js|mjs|cjs|ts)$/.test(p) && !/\.(?:test|spec)\./.test(p)) {
        const lines = readFileSync(join(root,p),'utf8').split(/\r?\n/)
        lines.forEach((line,i) => {
          if (/\bmulter\s*\(|\b(?:upload|coverUpload)\s*\.\s*(?:single|array|fields|any)\s*\(|\bexpress\s*\.\s*raw\s*\(|\bpipeline\s*\(\s*req\b/.test(line)) findings.push(`${p}:${i+1}`)
        })
      }
    }
  }
  walk('src/routes'); walk('src/middleware')
  return findings.sort()
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = process.cwd()
  verifyUploadSources(path => readFileSync(join(root,path),'utf8').replace(/\r\n/g,'\n'))
  console.log('Known upload guard invariants: PASS')
  const findings = inventoryUploadParsers(root)
  console.log(`Review-only parser candidates: ${findings.length}`)
  for (const item of findings) console.log(item)
  console.log('Review-only inventory is not a complete binary upload audit.')
}
