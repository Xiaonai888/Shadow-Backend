import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { addWorkRealtimeClient, publishWorkRealtimeEvent, sendWorkRealtimeReady } from '../services/workRealtime.service.js'
import { subscribeAuthorPageNotificationSse, publishAuthorPageNotificationCreated, publishAuthorStoryStatsChanged } from '../services/authorPageNotificationSse.service.js'

class Response extends EventEmitter {
  frames = []
  blocked = false
  destroyed = false
  writableEnded = false
  write(frame) {
    this.frames.push(frame)
    return !this.blocked
  }
  destroy() {
    this.destroyed = true
    this.emit('close')
  }
}

test('work: ready and incident preserve event framing', () => {
  const r = new Response()
  const cleanup = addWorkRealtimeClient(r)
  try {
    sendWorkRealtimeReady(r)
    publishWorkRealtimeEvent('updated', { id: 'incident-1' })
    assert.equal(r.frames[0], 'retry: 5000\n')
    assert.match(r.frames[1], /^event: ready\ndata: .*\n\n$/)
    assert.match(r.frames[2], /^event: work-incident\ndata: .*\n\n$/)
    assert.equal(JSON.parse(r.frames[2].split('\n')[1].slice(6)).incident.id, 'incident-1')
  } finally { cleanup() }
})

test('work: blocked client is destroyed and healthy client still receives events', () => {
  const slow = new Response(), healthy = new Response()
  const a = addWorkRealtimeClient(slow), b = addWorkRealtimeClient(healthy)
  try {
    slow.blocked = true
    publishWorkRealtimeEvent('updated', { id: 1 })
    publishWorkRealtimeEvent('updated', { id: 2 })
    assert.equal(slow.destroyed, true)
    assert.equal(slow.frames.length, 1)
    assert.equal(healthy.frames.length, 2)
  } finally { a(); b() }
})

test('work: backpressure in ready stops further writes', () => {
  const r = new Response()
  r.blocked = true
  const cleanup = addWorkRealtimeClient(r)
  try {
    sendWorkRealtimeReady(r)
    publishWorkRealtimeEvent('updated', {})
    assert.equal(r.destroyed, true)
    assert.equal(r.frames.length, 1)
  } finally { cleanup() }
})

test('author: healthy connection receives notification and stats, other user isolated', () => {
  const r = new Response(), other = new Response()
  const a = subscribeAuthorPageNotificationSse('a', r), b = subscribeAuthorPageNotificationSse('b', other)
  try {
    assert.equal(publishAuthorPageNotificationCreated({ userId: 'a', notification: { id: 1 } }), 1)
    assert.equal(publishAuthorStoryStatsChanged({ userId: 'a', storyId: 's', stat: 'likes', delta: 1 }), 1)
    assert.match(r.frames[1], /^event: author-page-notification\ndata: .*\n\n$/)
    assert.match(r.frames[2], /^event: author-story-stats\ndata: .*\n\n$/)
    assert.equal(other.frames.length, 1)
  } finally { a(); b() }
})

test('author: blocked connection removed without dropping healthy connection', () => {
  const slow = new Response(), healthy = new Response()
  const a = subscribeAuthorPageNotificationSse('a', slow), b = subscribeAuthorPageNotificationSse('a', healthy)
  try {
    slow.blocked = true
    assert.equal(publishAuthorPageNotificationCreated({ userId: 'a' }), 1)
    assert.equal(publishAuthorPageNotificationCreated({ userId: 'a' }), 1)
    assert.equal(slow.destroyed, true)
    assert.equal(slow.frames.length, 2)
    assert.equal(healthy.frames.length, 3)
  } finally { a(); b() }
})

test('author: response close removes subscription even without controller cleanup', () => {
  const r = new Response()
  const cleanup = subscribeAuthorPageNotificationSse('a', r)
  try {
    r.destroy()
    assert.equal(publishAuthorPageNotificationCreated({ userId: 'a' }), 0)
    assert.equal(r.listenerCount('close'), 0)
    assert.equal(r.listenerCount('error'), 0)
  } finally { cleanup() }
})

test('author: initial backpressure removes subscription', () => {
  const r = new Response()
  r.blocked = true
  const cleanup = subscribeAuthorPageNotificationSse('a', r)
  try {
    assert.equal(r.destroyed, true)
    assert.equal(publishAuthorPageNotificationCreated({ userId: 'a' }), 0)
    assert.equal(r.frames.length, 1)
  } finally { cleanup() }
})
