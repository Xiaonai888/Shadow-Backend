import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAuthorPreOrderDraft, readPreOrderImageUrls } from '../services/authorPreOrderValidation.service.js'

process.env.R2_PUBLIC_URL = 'https://media.example.test/shadow'
const images = Array.from({ length: 10 }, (_, i) => `https://media.example.test/shadow/${i}.webp`)
const draft = () => ({ banner_url: images[0], signature_enabled: false, delivery_company_keys: ['jnt'], books: [{ title: 'Book 1', cover_url: images[1], editions: { standard: { enabled: true, price_usd: 5, quota: 10 }, limited: { enabled: false, price_usd: 0, quota: 0 } } }] })
const parse = extra => parseAuthorPreOrderDraft({ ...draft(), ...extra })

test('ten ordered images; first becomes banner', () => {
  const result = parse({ image_urls: images, banner_url: images[9] })
  assert.deepEqual(result.image_urls, images)
  assert.equal(result.banner_url, images[0])
})
test('empty gallery clears the banner', () => {
  const result = parse({ image_urls: [] })
  assert.deepEqual(result.image_urls, [])
  assert.equal(result.banner_url, '')
})
test('old Web omits new keys instead of erasing existing metadata', () => {
  const result = parse({})
  assert.equal(result.banner_url, images[0])
  assert.equal(Object.hasOwn(result, 'image_urls'), false)
  for (const key of ['description', 'genre', 'author_note']) assert.equal(Object.hasOwn(result.books[0], key), false)
})
test('reject eleven images', () => assert.throws(() => parse({ image_urls: [...images, 'https://media.example.test/shadow/10.webp'] }), { code: 'PRE_ORDER_INVALID_IMAGE_LIST' }))
test('reject malformed gallery and empty entries', () => {
  for (const image_urls of [null, {}, '', [null], [''], [42]]) assert.throws(() => parse({ image_urls }))
})
test('reject duplicate normalized URLs', () => assert.throws(() => parse({ image_urls: [images[0], images[0]] }), { code: 'PRE_ORDER_DUPLICATE_IMAGE' }))
test('reject off-storage and signed query URLs', () => {
  for (const url of ['https://other.example.test/image.webp', 'http://media.example.test/shadow/a.webp', 'https://media.example.test/other/a.webp', images[0]+'?token=1', images[0]+'#x']) assert.throws(() => parse({ image_urls: [url] }))
})
test('book details independent; explicit empty preserved', () => {
  const a = draft().books[0]
  const result = parse({ books: [{ ...a, description: ' First ', genre: 'Romance', author_note: '' }, { ...a, title: 'Book 2', description: 'Second', genre: 'Fantasy', author_note: 'Note' }] })
  assert.deepEqual(result.books.map(b => [b.title, b.description, b.genre, b.author_note]), [['Book 1','First','Romance',''],['Book 2','Second','Fantasy','Note']])
  assert.deepEqual(result.books[0].editions, a.editions)
})
test('reject invalid book details', () => {
  for (const details of [{ description: 'x'.repeat(501) }, { genre: 'x'.repeat(161) }, { author_note: 'x'.repeat(501) }, { description: null }, { genre: 1 }]) assert.throws(() => parse({ books: [{ ...draft().books[0], ...details }] }))
})
test('read old and new gallery without stale mismatched covers', () => {
  assert.deepEqual(readPreOrderImageUrls({ banner_url: images[0] }), [images[0]])
  assert.deepEqual(readPreOrderImageUrls({ banner_url: images[0], image_urls: images }), images)
  assert.deepEqual(readPreOrderImageUrls({ banner_url: images[1], image_urls: images }), [images[1]])
  assert.deepEqual(readPreOrderImageUrls({ banner_url: '', image_urls: [] }), [])
})
