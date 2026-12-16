import test from 'node:test'
import assert from 'node:assert/strict'
import { globalMediaUploadGuard } from '../src/middleware/globalMediaUploadGuard.middleware.js'

const cdn = 'https://cdn.example.invalid'
const facebook = { platform: 'facebook', value: '@writer', url: 'https://www.facebook.com/writer' }
const telegram = { platform: 'telegram', value: 'writer', url: 'https://t.me/writer' }
function check(details, expected, options = {}) {
  const body = { page_name: 'Author', page_username: 'author', profile_details: details }
  const original = structuredClone(body)
  const req = {
    method: options.method || 'PUT',
    originalUrl: options.url || '/api/authors/me',
    body, query: options.query || {},
  }
  let status, result, calls = 0
  const res = {
    status(code) { status = code; return this },
    json(data) { result = data },
  }
  globalMediaUploadGuard(req, res, () => { calls++ })
  assert.equal(req.body, body)
  assert.deepEqual(body, original)
  assert.equal(calls, expected ? 1 : 0)
  if (!expected) {
    assert.equal(status, 400)
    assert.equal(result.code, 'INVALID_MEDIA_STORAGE')
  }
}

test('author profile social links and media checks', async t => {
  const previous = process.env.R2_PUBLIC_URL
  process.env.R2_PUBLIC_URL = cdn
  t.after(() => {
    if (previous === undefined) delete process.env.R2_PUBLIC_URL
    else process.env.R2_PUBLIC_URL = previous
  })
  for (const link of [facebook, telegram]) {
    await t.test(link.platform, () => check({ social_links: [link] }, true))
  }
  await t.test('multiple links and approved images with a query string', () => {
    check({
      social_links: [facebook, telegram, { platform: 'wechat', url: '' }],
      store_banner_url: cdn + '/banner.webp',
      facebook_page_image_url: cdn + '/photo.webp',
    }, true, {url: '/api/authors/me/?edit=1'})
  })
  await t.test('clearing links and saving ordinary details', () => {
    check({ social_links: [], phone: '123' }, true)
    check({ telegram: 'https://t.me/writer' }, true)
    check({ store_banner_url: cdn + '/banner.webp' }, true)
  })
  await t.test('do not exempt other media in the same request', () => {
    for (const key of ['store_banner_url', 'facebook_page_image_url', 'avatar_url']) {
      check({ social_links: [facebook], [key]: facebook.url }, false)
    }
    check({ social_links: [{ ...facebook, image_url: facebook.url }] }, false)
    check({ social_links: [{ ...facebook, photo: { url: telegram.url } }] }, false)
    check({ social_links: [facebook], banner: { url: telegram.url } }, false)
    check({ social_links: [facebook] }, false, { query: { image_url: facebook.url } })
  })
  await t.test('invalid links, embedded credentials and inline content remain blocked', () => {
    for (const url of [
      'data:image/png;base64,QQ==', 'blob:https://example.org/demo',
      'javascript:void(0)', 'https://facebook.com.example.org/writer',
      'https://user@facebook.com/writer', 'https://example.org/foo',
      'https://t.me:8080/foo', 'https://notfacebook.com/writer',
    ]) check({ social_links: [telegram, { ...facebook, url }] }, false)
    check({ social_links: [{ ...facebook, value: 'data:text/plain;base64,QQ==' }] }, false)
  })
  await t.test('the exception is restricted to the profile update endpoint', () => {
    check({ social_links: [facebook] }, false, { method: 'POST' })
    check({ social_links: [facebook] }, false, { url: '/api/authors/me/other' })
    check({ social_links: [facebook] }, false, { url: '/api/users/me' })
  })
})
