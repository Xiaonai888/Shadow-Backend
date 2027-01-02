import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createSocialPromotionContentSource
} from './socialPromotionContentSource.service.js'

const storyId = '11111111-1111-4111-8111-111111111111'
const episodeId = '22222222-2222-4222-8222-222222222222'

function fixture(free, content = null) {
  return {
    story: { id: storyId },
    episode: {
      id: episodeId,
      story_id: storyId,
      is_free_published: free,
      is_locked: !free,
      content
    },
    publishedEpisodeCount: 5
  }
}

function source(row) {
  return createSocialPromotionContentSource({
    async rpc(name, args) {
      assert.equal(
        name,
        'social_promotion_fresh_candidate_v4'
      )
      assert.equal(args.p_story_id, storyId)
      assert.equal(args.p_episode_id, episodeId)

      return { data: row, error: null }
    }
  })
}

function load(row, preview) {
  return source(row).fresh({
    storyId,
    episodeId,
    topic: 'update',
    preview
  })
}

test('Free episode without preview is accepted', async () => {
  const row = fixture(true)
  assert.deepEqual(await load(row, false), row)
})

test('Free episode with preview is accepted', async () => {
  const row = fixture(true, 'Public preview')
  assert.deepEqual(await load(row, true), row)
})

test('Locked episode without content is accepted', async () => {
  const row = fixture(false)
  assert.deepEqual(await load(row, true), row)
})

test('Locked episode content is rejected', async () => {
  await assert.rejects(
    load(fixture(false, 'Private content'), true),
    /SOCIAL_FRESH_PREVIEW_ISOLATION/
  )
})

test('Unexpected preview content is rejected', async () => {
  await assert.rejects(
    load(fixture(true, 'Unexpected content'), false),
    /SOCIAL_FRESH_PREVIEW_ISOLATION/
  )
})

test('Missing episode is rejected safely', async () => {
  assert.equal(await load(null, true), null)
})

test('Mismatched episode identity is rejected', async () => {
  const row = fixture(true)
  row.episode.story_id = episodeId

  await assert.rejects(
    load(row, true),
    /SOCIAL_FRESH_SOURCE_RESPONSE/
  )
})
