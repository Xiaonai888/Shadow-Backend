import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const read = (relative) => readFileSync(new URL(relative, import.meta.url), 'utf8')
const stripImports = (code) => code.replace(/^import[\s\S]*?from '[^']+'\r?\n/gm, '')
  .replaceAll('export async function ', 'async function ')
  .replaceAll('export function ', 'function ')

const ids = Array.from({ length: 60 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`)
const buyer = '11111111-1111-4111-8111-111111111111'
const orderDbId = '22222222-2222-4222-8222-222222222222'
const validNow = new Date().toISOString()

function ownershipFixture({ paid = false, pending = false } = {}) {
  const tables = {
    author_store_products: ids.map((id) => ({ id, product_type: 'pdf' })),
    author_store_reader_downloads: paid ? [{ product_id: ids[35], buyer_id: buyer, order_id: orderDbId }] : [],
    author_store_orders: [
      ...(paid ? [{
        id: orderDbId, order_id: 'PAID-ORDER', buyer_id: buyer,
        status: 'confirmed', payment_status: 'paid', pdf_unlock_status: 'unlocked',
        created_at: validNow, expires_at: validNow, request_payload: {},
        items: [{ product_id: ids[35], product_type: 'pdf' }],
      }] : []),
      ...(pending ? [{
        id: '33333333-3333-4333-8333-333333333333', order_id: 'PENDING-ORDER', buyer_id: buyer,
        status: 'waiting_payment', payment_status: 'pending', pdf_unlock_status: 'pending',
        created_at: validNow, expires_at: new Date(Date.now() + 3600000).toISOString(), request_payload: {},
        items: [{ product_id: ids[45], product_type: 'pdf' }],
      }] : []),
    ],
  }
  const calls = []
  const supabase = {
    from(table) {
      calls.push(table)
      let rows = [...tables[table]]
      const q = {
        select() { return q },
        eq(field, value) { rows = rows.filter((r) => r[field] === value); return q },
        in(field, values) {
          rows = rows.filter((r) => field === 'items.product_id'
            ? r.items?.some((x) => values.includes(x.product_id))
            : values.includes(r[field]))
          return q
        },
        order(field, { ascending = false } = {}) {
          rows.sort((a, b) => String(a[field]).localeCompare(String(b[field])) * (ascending ? 1 : -1))
          return q
        },
        limit(n) { rows = rows.slice(0, n); return q },
        then(resolve, reject) { return Promise.resolve({ data: rows, error: null }).then(resolve, reject) },
      }
      return q
    },
  }
  const source = stripImports(read('../services/authorStorePdfOwnership.service.js'))
    + '\nthis.api = { getAuthorStorePdfOwnership, getSmartPdfRecommendationOwnership, authorStorePdfCheckoutDecision };'
  const ctx = { supabase }
  vm.runInNewContext(source, ctx, { timeout: 2000 })
  return { ...ctx.api, calls }
}

test('checkout retains maximum 30 products while internal recommendation accepts at most 60', async () => {
  const f = ownershipFixture()
  await assert.rejects(f.getAuthorStorePdfOwnership(buyer, ids.slice(0, 31)), { statusCode: 400 })
  const results = await f.getSmartPdfRecommendationOwnership(buyer, ids)
  assert.equal(results.length, 60)
  assert.equal(f.calls.length, 3, 'single 60-product ownership lookup uses three DB calls without grants')
  await assert.rejects(f.getSmartPdfRecommendationOwnership(buyer, [...ids, ids[0]]), { statusCode: 400 })
})

test('one internal 60-product lookup replaces two 30-product queries while preserving states', async () => {
  const f = ownershipFixture({ paid: true, pending: true })
  const merged = await f.getSmartPdfRecommendationOwnership(buyer, ids)
  assert.equal(f.calls.length, 4, 'products/grants/orders/linked orders = four calls')
  assert.equal(merged.find((x) => x.product_id === ids[35]).state, 'purchased')
  assert.equal(merged.find((x) => x.product_id === ids[45]).state, 'checking_payment')
  const first = await f.getAuthorStorePdfOwnership(buyer, ids.slice(0, 30))
  const second = await f.getAuthorStorePdfOwnership(buyer, ids.slice(30))
  assert.deepEqual(Array.from(merged, (x) => x.state), Array.from([...first, ...second], (x) => x.state))
  assert.equal(f.calls.length, 11, '2 public calls require 7 more queries with one linked order')
})

test('original payment restrictions and missing-product failure remain intact', async () => {
  const f = ownershipFixture({ paid: true })
  await assert.rejects(f.getAuthorStorePdfOwnership(buyer, ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa']), { statusCode: 404 })
  await assert.rejects(f.getSmartPdfRecommendationOwnership(buyer, ['bad-id']), { statusCode: 400 })
  const states = await f.getAuthorStorePdfOwnership(buyer, [ids[35]])
  assert.equal(f.authorStorePdfCheckoutDecision(states).code, 'PDF_ALREADY_PURCHASED')
})

const offerIds = Array.from({ length: 90 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`)
function makeCandidates() {
  return offerIds.map((product_id) => ({ product_id, genre: 'story', created_at: validNow }))
}

function runSelection(sourceFile, exported, { unavailable = new Set(), pending = new Set() } = {}) {
  const candidates = makeCandidates()
  const calls = []
  const ownership = async (_, batch) => {
    calls.push(batch.length)
    return batch.map((id) => ({ product_id: id, product_type: 'pdf',
      state: unavailable.has(id) ? 'purchased' : pending.has(id) ? 'checking_payment' : 'available' }))
  }
  const now = Date.now()
  const window = { slotStart: now - 1000, expiresAt: now + 3600000, rotationKey: 'window', rotation_key: 'window' }
  const mocked = {
    supabase: {}, SMART_PDF_POLICY: { maxRecommendations: 3, ownershipBatchSize: 30, maxOwnershipBatches: 3, maxCandidatePages: 4, pageSize: 100 },
    normalizeSmartPdfLanguage: (x) => x,
    getSmartPdfCatalogCount: async () => 90,
    readSmartPdfCandidatePage: async () => ({ records: candidates, scanned: candidates.length }),
    smartPdfStableHash: () => 0,
    selectSmartPdfCandidates: () => candidates,
    getAuthorStorePdfOwnership: ownership,
    getSmartPdfRecommendationOwnership: ownership,
    getDiscoverPromotionWindow: () => window,
    currentSmartPdfCampaignWindow: () => window,
    priceSmartPdfCandidate: (record) => ({ product_id: record.product_id }),
    buildSmartPdfCampaignResponse: (offers) => ({ offers }),
    readSmartPdfRecentExposure: async () => new Map(),
    readSmartPdfExposureTotals: async () => ({}),
  }
  const src = stripImports(read(sourceFile)).replace(`export async function ${exported}`, `async function ${exported}`)
    + `\nthis.run = ${exported}`
  const sandbox = { ...mocked }
  vm.runInNewContext(src, sandbox, { timeout: 2000 })
  return { run: sandbox.run, calls }
}

for (const [file, exported, args] of [
  ['../services/smartPdfRecommendation.service.js', 'getSmartPdfRecommendationCandidates', { readerId: buyer }],
  ['../services/smartPdfDelivery.service.js', 'selectSmartPdfPromotion', { readerIdentity: { readerId: buyer, readerHash: 'a'.repeat(64) } }],
]) {
  test(`${exported} uses one 30-product lookup when sufficient; otherwise adds one 60-product lookup`, async () => {
    const normal = runSelection(file, exported)
    const first = await normal.run(args)
    assert.deepEqual(normal.calls, [30])
    assert.equal((first.candidates || first.offers).length, 3)

    const disabled = new Set(ids.slice(0, 30))
    const fallback = runSelection(file, exported, { unavailable: disabled })
    const second = await fallback.run(args)
    assert.deepEqual(fallback.calls, [30, 60])
    assert.equal((second.candidates || second.offers).length, 3)
    assert.equal((second.candidates || second.offers)[0].product_id, ids[30])
  })
}
