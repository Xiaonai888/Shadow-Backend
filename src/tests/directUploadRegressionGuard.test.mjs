import test from 'node:test'
import assert from 'node:assert/strict'
import { verifyUploadSources, inventoryUploadParsers } from '../../scripts/check-direct-upload-guard.mjs'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const mount = "app.use('/api', directUploadIngressGuard)"
const marker = 'app.locals.directUploadIngressGuardMounted = true'
const imp = "import { directUploadIngressGuard } from './src/middleware/directUploadIngressGuard.middleware.js'"
const guard = "  (req, res) => res.status(410).json({ ok: false, code: 'LEGACY_MEDIA_UPLOAD_DISABLED', message: 'Use Cloudflare R2 Direct Upload.' }),"
const route = name => `src/routes/${name}.routes.js`
function fixture() {
  const f = {
    'server.js': [imp,'app.use(ipsEnforcement)',mount,marker,...['payment-receipts','payment-receipt-campaigns','payment-receipt-review','payment-receipt-order-binding','payment-receipt-approval-readiness'].map(p=>`app.use(\n  '/api/${p}', router\n)`),'app.use(express.json({ limit: "10mb" }))','app.use(express.urlencoded({ extended: true }))',"app.use('/api', globalMediaUploadGuard)"].join('\n'),
    [route('adminSystemControl')]: "'/snapshot',\n  snapshotGuard,\n  viewSystemControl,\n...getDirectUploadIngressSnapshot(),\nguard_mounted: req.app.locals.directUploadIngressGuardMounted === true",
    [route('slides')]: 'function uploadSlideImage(req, res, next) {\n  upload.none()(req, res, (error) => {\n'+'  uploadSlideImage,\n'.repeat(2),
    [route('advertisements')]: 'function uploadAdvertisementImage(req, res, next) {\n  upload.none()(req, res, (error) => {\n'+'  uploadAdvertisementImage,\n'.repeat(5),
    [route('shadowMallProducts')]: 'handler(req, res, (error) => {\n'+'runUpload(upload.none()),\n'.repeat(7),
    [route('storyMedia')]: "router.use(['/upload-novel-image', '/upload-manga-page', '/upload-manga-page-v2', '/upload-image'], (req, res, next) => {\n  if (req.method !== 'POST') return next()\n  return res.status(410).json({\nrouter.post(\n  '/upload-novel-image'",
    [route('adminAppSettings')]: "if (String(req.params.appKey || '').trim() !== 'shadow-studio') return res.status(410).json(\n['shadow-studio', 'shadow-docs', 'shadow-fx', 'enhance-local', 'pic-to-art', 'qr-barcode'].includes\nreturn res.status(404).json({ ok: false, message: 'App not found' })",
  }
  for (const [name, pre, next] of [
    ['authorMedia','  requireUser,','  uploadProfileImage,'],
    ['adminChatStoryGallery','  galleryLimiter,','  uploadGalleryImages,'],
    ['adminStickerLibrary','  canManage,','  acceptCover,'],
    ['genres',"  '/admin/upload-banner',",'  uploadGenreBannerImage,'],
    ['adminReaderMails','  requireAdmin,','  uploadReaderMailImage,'],
    ['adminNotifications','  requireAdmin,','  uploadNotificationImage,'],
    ['authorStories','  enforceAuthorStoryDailyLimit,','  uploadStoryMedia,'],
    ['readerStories','  enforceReaderStoryDailyLimit,','  uploadStoryMedia,'],
  ]) f[route(name)] = `${pre}\n${guard}\n${next}`
  return f
}
const verify = f => verifyUploadSources(p => { assert.ok(Object.hasOwn(f,p),p); return f[p] })
test('reviewed source anchors pass',()=>verify(fixture()))
for (const [label,path,from,to] of [
  ['duplicate import','server.js',imp,`${imp}\n${imp}`],
  ['duplicate mount','server.js',mount,`${mount}\n${mount}`],
  ['missing mount','server.js',mount,''],
  ['missing marker','server.js',marker,''],
  ['mount too late','server.js',`${mount}\n${marker}`,''],
  ['snapshot permission removed',route('adminSystemControl'),'  viewSystemControl,',''],
  ['false mounted indicator',route('adminSystemControl'),'req.app.locals.directUploadIngressGuardMounted === true','true'],
  ['slide binary upload restored',route('slides'),'upload.none()','upload.single("image")'],
  ['ad binary upload restored',route('advertisements'),'upload.none()','upload.single("image")'],
  ['Mall binary upload restored',route('shadowMallProducts'),'runUpload(upload.none())','runUpload(upload.fields(fields))'],
  ['Story ENV fallback restored',route('storyMedia'),"if (req.method !== 'POST')","if (req.method !== 'POST' || process.env.MEDIA_LEGACY_UPLOAD_ENABLED === 'true')"],
  ['App fallback restored',route('adminAppSettings'),"return res.status(404).json({ ok: false, message: 'App not found' })","return runSingle('profile')(req, res, next)"],
  ...['authorMedia','adminChatStoryGallery','adminStickerLibrary','genres','adminReaderMails','adminNotifications','authorStories','readerStories'].map(n=>[`${n} terminal guard removed`,route(n),guard,'']),
]) test(label,()=>{const f=fixture(); assert.ok(f[path].includes(from)); f[path]=f[path].replace(from,to); assert.throws(()=>verify(f),{name:'AssertionError'})})
test('mount present but behind parser is rejected',()=>{const f=fixture();f['server.js']=f['server.js'].replace(`${mount}\n${marker}\n`,'')+`\n${mount}\n${marker}`;assert.throws(()=>verify(f),/Ingress must precede/);})
test('inventory reports candidate paths only and excludes tests',()=>{const root=mkdtempSync(join(tmpdir(),'shadow-upload-inventory-'));try{for(const dir of ['src/routes','src/routes/tests','src/middleware'])mkdirSync(join(root,dir),{recursive:true});writeFileSync(join(root,'src/routes/file.js'),"const upload = multer({})\nupload.single('secret')\n");writeFileSync(join(root,'src/routes/tests/fixture.js'),'multer({})');writeFileSync(join(root,'src/middleware/raw.js'),'express.raw({})');assert.deepEqual(inventoryUploadParsers(root),['src/middleware/raw.js:1','src/routes/file.js:1','src/routes/file.js:2']);}finally{rmSync(root,{recursive:true,force:true})}})
