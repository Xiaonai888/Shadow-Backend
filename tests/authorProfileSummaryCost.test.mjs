import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL ||= 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-only-key'
const { getAuthorProfileSummary } = await import('../src/services/authorProfileSummary.service.js')

const at = () => new Date('2026-12-28T20:15:00+07:00')
const rows = [
  { created_at: '2026-12-27T17:00:00.000Z', author_earned_diamonds: 10, author_net_payout_usd: 0.1 },
  { created_at: '2026-12-28T06:00:00.000Z', author_earned_diamonds: 20, author_net_payout_usd: 0.2 },
  { created_at: '2026-12-15T12:00:00.000Z', author_earned_diamonds: 50, author_net_payout_usd: 0.5 },
]
function fakeDb({ earnings = rows, notifications = [{ metadata: { quantity: 2 } }, { metadata: '{"quantity":3}' }], earningsError = null } = {}) {
  const calls = []
  const db = { from(table) {
    const call = { table, filters: [], fields: null }
    calls.push(call)
    const builder = {
      select(fields) { call.fields = fields; return this },
      eq(field, value) { call.filters.push(['eq', field, value]); return this },
      neq(field, value) { call.filters.push(['neq', field, value]); return this },
      in(field, value) { call.filters.push(['in', field, value]); return this },
      gte(field, value) { call.filters.push(['gte', field, value]); return this },
      then(resolve, reject) {
        if (table === 'author_earnings') {
          const since = Date.parse(call.filters.find(f=>f[0] === 'gte')[2])
          return Promise.resolve({ data: earnings.filter(r => Date.parse(r.created_at) >= since), error: earningsError }).then(resolve,reject)
        }
        return Promise.resolve({ data: notifications, error: null }).then(resolve,reject)
      },
    }
    return builder
  } }
  return { db, calls }
}

test('month summary retains today and month totals in exactly two DB requests', async () => {
  const { db, calls } = fakeDb()
  const output = await getAuthorProfileSummary('author-1', { db, now: at })
  assert.deepEqual(output, { today_diamonds: 30, this_month_usd: 0.8, monthly_gifts: 5 })
  assert.equal(calls.length, 2)
  assert.deepEqual(calls.map(c=>c.table).sort(), ['author_earnings','author_story_notifications'])
  assert.equal(calls.find(c=>c.table === 'author_earnings').filters.find(f=>f[0]==='gte')[2], '2026-11-30T17:00:00.000Z')
})

test('today-only path keeps a small projection, two DB calls and USD zero', async () => {
  const { db, calls } = fakeDb()
  const result = await getAuthorProfileSummary('author-1', { db, now:at, includeMonthUsd:false })
  assert.deepEqual(result, { today_diamonds:30, this_month_usd:0, monthly_gifts:5 })
  assert.equal(calls.length, 2)
  assert.equal(calls.find(c=>c.table==='author_earnings').fields, 'author_earned_diamonds')
  assert.equal(calls.find(c=>c.table==='author_earnings').filters.find(f=>f[0]==='gte')[2], '2026-12-27T17:00:00.000Z')
})

test('void, currency and income source filters remain mandatory', async () => {
  const { db, calls } = fakeDb()
  await getAuthorProfileSummary('author-1',{ db, now:at })
  const earnings = calls.find(c=>c.table==='author_earnings')
  assert.ok(earnings.filters.some(f=>f[0]==='eq'&&f[1]==='author_id'&&f[2]==='author-1'))
  assert.ok(earnings.filters.some(f=>f[0]==='eq'&&f[1]==='currency'&&f[2]==='diamond'))
  assert.ok(earnings.filters.some(f=>f[0]==='neq'&&f[1]==='earning_status'&&f[2]==='void'))
  assert.ok(earnings.filters.some(f=>f[0]==='in'&&f[1]==='source_type'&&f[2].join(',')==='diamond_unlock,diamond_gift'))
})

test('failed income query is never converted to a zero-balance success', async () => {
  const { db } = fakeDb({ earningsError: new Error('database temporarily unavailable') })
  await assert.rejects(getAuthorProfileSummary('author-1',{db,now:at}),/database temporarily unavailable/)
})

test('gift metadata quantity fallback retains legacy rules', async () => {
  const { db } = fakeDb({ notifications: [{ metadata:null },{ metadata:'invalid json' },{ metadata:{ quantity:0 } }] })
  const output = await getAuthorProfileSummary('author-1',{db,now:at})
  assert.equal(output.monthly_gifts,3)
})
