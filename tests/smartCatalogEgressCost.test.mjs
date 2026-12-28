import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL = 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only-key'

const { enrichSmartAdCandidates } = await import(
  '../src/services/smartAdCatalog.service.js'
)

import { evaluateSmartAdEligibility } from '../src/services/smartAdEligibility.service.js'

const NOW = Date.parse('2026-12-28T10:00:00Z')
const makeStory = id => ({
  id, author_id: 'author-1', status: 'published', deleted_at: null,
  story_status: 'Completed', story_type: 'novel', title: 'Story',
  story_language: 'Khmer', cover_url: `https://cdn.example.com/${id}.jpg`,
  is_adult: false, is_shadow_exclusive: false, admin_visibility_status: 'active',
})
const episode = id => ({ story_id:id, first_episode_id:`episode-${id}`,
  published_episode_count:10,
  last_episode_published_at:new Date(NOW - 86400000).toISOString() })

function dbFixture({ slideRows = [], rpcRows = [], rpcError = null } = {}) {
  const calls = []
  const db = {
    rpc:async (name,args) => {
      calls.push({name,args})
      if (name === 'smart_ad_episode_summaries_v1')
        return {data:args.p_story_ids.map(episode),error:null}
      if (name === 'smart_ad_first_preview_images_v1') return {data:rpcRows,error:rpcError}
      throw Error(`Unexpected RPC ${name}`)
    },
    from(name) {
      calls.push({name})
      return {
        select() {return this},
        in() {return this},
        eq() {return this},
        order() {return Promise.resolve({data:name==='story_carousel_slides'?slideRows:[],error:null})},
        then(resolve,reject) {return Promise.resolve({data:name==='author_pages'?[]:[],error:null}).then(resolve,reject)},
      }
    },
  }
  return {db,calls}
}

async function withPreview(value, cb) {
  const previous=process.env.SHADOW_SMART_AD_PREVIEW_RPC_ENABLED
  if(value===null) delete process.env.SHADOW_SMART_AD_PREVIEW_RPC_ENABLED
  else process.env.SHADOW_SMART_AD_PREVIEW_RPC_ENABLED=value
  try {return await cb()}
  finally {
    if(previous===undefined) delete process.env.SHADOW_SMART_AD_PREVIEW_RPC_ENABLED
    else process.env.SHADOW_SMART_AD_PREVIEW_RPC_ENABLED=previous
  }
}

test('default-off keeps the exact legacy slide selection with empty image fallback', async()=>{
  const ids=['story-1','story-2'], stories=ids.map(makeStory)
  const f=dbFixture({slideRows:[
    {story_id:'story-1',image_url:'',sort_order:1},
    {story_id:'story-1',image_url:'https://cdn.example.com/good.jpg',sort_order:2},
    {story_id:'story-2',image_url:'https://cdn.example.com/other.jpg',sort_order:1},
  ]})
  const records=await withPreview(null,()=>enrichSmartAdCandidates(stories,{db:f.db,now:NOW}))
  assert.equal(records.length,2)
  assert.equal(records[0].preview_image_url,'https://cdn.example.com/good.jpg')
  assert.equal(records[1].preview_image_url,'https://cdn.example.com/other.jpg')
  assert.equal(f.calls.filter(x=>x.name==='story_carousel_slides').length,1)
  assert.equal(f.calls.filter(x=>x.name==='smart_ad_first_preview_images_v1').length,0)
})

test('opt-in requests one preview per story and preserves the external record shape', async()=>{
  const ids=['story-1','story-2'], stories=ids.map(makeStory)
  const f=dbFixture({rpcRows:[
    {story_id:'story-1',image_url:'https://cdn.example.com/good.jpg'},
    {story_id:'story-2',image_url:'https://cdn.example.com/other.jpg'},
  ]})
  const records=await withPreview('true',()=>enrichSmartAdCandidates(stories,{db:f.db,now:NOW}))
  assert.equal(records.length,2)
  assert.equal(records[0].preview_image_url,'https://cdn.example.com/good.jpg')
  assert.equal(records[1].preview_image_url,'https://cdn.example.com/other.jpg')
  assert.equal(f.calls.filter(x=>x.name==='story_carousel_slides').length,0)
  assert.equal(f.calls.filter(x=>x.name==='smart_ad_first_preview_images_v1').length,1)
})

test('no slide uses original story cover image in opt-in mode',async()=>{
  const f=dbFixture({rpcRows:[]})
  const records=await withPreview('true',()=>enrichSmartAdCandidates([makeStory('story-1')],{db:f.db,now:NOW}))
  assert.equal(records[0].preview_image_url,'https://cdn.example.com/story-1.jpg')
})

test('without media no preview or author queries are made',async()=>{
  const f=dbFixture()
  const records=await withPreview('true',()=>enrichSmartAdCandidates([makeStory('story-1')],{db:f.db,now:NOW,includeMedia:false}))
  assert.equal(records.length,1)
  assert.equal(f.calls.length,1)
})

test('unexpected preview rows fail closed rather than displaying cross-story assets',async()=>{
  for (const rpcRows of [[{story_id:'another',image_url:'url'}],[{story_id:'story-1',image_url:'a'},{story_id:'story-1',image_url:'b'}]]) {
    const f=dbFixture({rpcRows})
    await withPreview('true',async()=>{
      await assert.rejects(enrichSmartAdCandidates([makeStory('story-1')],{db:f.db,now:NOW}),/Invalid Smart Ad preview/)
    })
  }
})

test('RPC errors fail closed; do not silently add another query',async()=>{
  const f=dbFixture({rpcError:{message:'offline'}})
  await withPreview('true',async()=>{
    await assert.rejects(enrichSmartAdCandidates([makeStory('story-1')],{db:f.db,now:NOW}),/offline/)
  })
  assert.equal(f.calls.filter(x=>x.name==='story_carousel_slides').length,0)
})

test('SQL v3 contract keeps original filters and limits, and limits metadata payload',async()=>{
  const {readFileSync}=await import('node:fs')
  const sql=readFileSync(new URL('../sql/20261228_smart_promotion_catalog_trim_v3.sql',import.meta.url),'utf8')
  assert.match(sql,/left\(coalesce\(s\.description, ''\)::text, 500\)/i)
  assert.match(sql,/tag\.ordinality <= 12/i)
  assert.match(sql,/t\.locked_episode_count >= 5/)
  assert.match(sql,/least\(250, coalesce\(p_limit, 250\)\)/)
  assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.smart_promotion_catalog_v1/)
})

test('preview SQL returns one row per story, bounded 100 and service-role-only',async()=>{
  const {readFileSync}=await import('node:fs')
  const sql=readFileSync(new URL('../sql/20261228_smart_ad_first_preview_images_v1.sql',import.meta.url),'utf8')
  assert.match(sql,/DISTINCT ON \(slide\.story_id\)/)
  assert.match(sql,/cardinality\(p_story_ids\) BETWEEN 1 AND 100/)
  assert.match(sql,/slide\.is_active = true/)
  assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.smart_ad_first_preview_images_v1\(uuid\[\]\)\s+TO service_role/)
})
