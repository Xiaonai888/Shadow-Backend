import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  parseEpisodeViewEventId, episodeViewRequestIdentity, recordEpisodeViewIntegrity,
} from '../src/services/episodeViewIntegrity.service.js'

const eventId = '6e3909a7-d2a0-49e8-b5a9-851b823c2984'
const payload = {
  userId: 'reader', storyId: 'story', episodeId: 'episode', mode: 'fast',
  fastCooldownMinutes: 1, fastDailyLimit: 20, normalCooldownHours: 3,
}

test('legacy clients may omit the event ID', () => {
  assert.deepEqual(parseEpisodeViewEventId({ mode: 'fast' }), {ok: true, eventId: null})
  assert.deepEqual(parseEpisodeViewEventId(undefined), {ok: true, eventId: null})
})

test('event ID is a canonical UUID; malformed explicit IDs are rejected', () => {
  assert.deepEqual(parseEpisodeViewEventId({ view_event_id: eventId.toUpperCase() }), {ok: true, eventId})
  for (const id of [null, '', 'bad', 42, {}, [eventId], eventId+' ']) {
    assert.equal(parseEpisodeViewEventId({view_event_id:id}).ok, false)
  }
})

test('coalescing groups the same event only, and separates modes, accounts and targets', () => {
  const req = {token:'A',storyId:'s',episodeId:'e',mode:'fast',eventId}
  const k = episodeViewRequestIdentity(req)
  assert.equal(k, episodeViewRequestIdentity({...req}))
  for (const patch of [
    {token:'B'},{storyId:'s2'},{episodeId:'e2'},{mode:'qualified'},
    {eventId:'5b8d703d-4ea5-4d27-a628-6960bc800d5c'},{eventId:null},
  ]) assert.notEqual(k,episodeViewRequestIdentity({...req,...patch}))
})

test('old clients use one integrity RPC with original cooldown settings', async () => {
  const calls=[]
  const expected={counted:true,reason:'fast_counted',integrity_activity_date:'2026-12-21'}
  const db={rpc:async (...args)=>{calls.push(args);return {data:expected,error:null}}}
  assert.deepEqual(await recordEpisodeViewIntegrity(db,payload), expected)
  assert.deepEqual(calls,[['record_episode_view_integrity_v1',{
    p_user_id:'reader',p_story_id:'story',p_episode_id:'episode',p_mode:'fast',
    p_fast_cooldown_minutes:1,p_fast_daily_limit:20,p_normal_cooldown_hours:3,p_event_id:null,
  }]])
})

test('replay result, qualification and conflict stay distinct from transport failures', async () => {
  for (const data of [
    {counted:true,replayed:true},
    {counted:false,reason:'fast_cooldown'},
    {counted:false,reason:'qualified_view_required',requires_qualified_view:true},
    {counted:false,reason:'fast_view_available'},
    {counted:false,event_conflict:true},
  ]) {
    const calls=[]
    const db={rpc:async (name,args)=>{calls.push([name,args]);return {data,error:null}}}
    assert.deepEqual(await recordEpisodeViewIntegrity(db,{...payload,mode:'qualified',eventId}), data)
    assert.equal(calls.length,1)
    assert.equal(calls[0][1].p_event_id,eventId)
    assert.equal(calls[0][1].p_mode,'qualified')
  }
})

test('ambiguous failure never falls back to the old RPC or issues a duplicate count', async () => {
  for (const outcome of [{data:null,error:new Error('timeout')},{data:null,error:null},{data:{},error:null}]) {
    const calls=[]
    const db={rpc:async (name)=>{calls.push(name);return outcome}}
    await assert.rejects(recordEpisodeViewIntegrity(db,{...payload,eventId}))
    assert.deepEqual(calls,['record_episode_view_integrity_v1','enqueue_episode_view_recovery_v1'])
  }
})

test('controller integration guards replay side effects and positive daily double writes', () => {
  const c=readFileSync(new URL('../src/controllers/publicStories.controller.js',import.meta.url),'utf8')
  const functionBody=c.slice(c.indexOf('export async function countQualifiedEpisodeView('))
  assert.match(functionBody,/parseEpisodeViewEventId\(req\.body\)/)
  assert.match(functionBody,/alreadyRecorded: viewResult\.counted === true/)
  assert.match(functionBody,/if \(!replayed\) \{/)
  assert.match(functionBody,/sellerViewStartedAt && viewResult\.counted === true && !replayed/)
  assert.match(functionBody,/viewResult\.counted && story\.author_id && !replayed/)
  assert.match(functionBody,/res\.status\(409\)/)
  assert.match(c,/if \(alreadyRecorded\) \{[\s\S]*?return\s*\}/)
})

test('migration retains old policy function and restricts direct browser execution', () => {
  const sql=readFileSync(new URL('../src/sql/20261221_view_integrity_stage3.sql',import.meta.url),'utf8')
  assert.match(sql,/REVOKE EXECUTE ON FUNCTION public\.record_episode_view_v2\([^)]*\)\s+FROM PUBLIC, anon, authenticated/)
  assert.match(sql,/GRANT EXECUTE ON FUNCTION public\.record_episode_view_v2\([^)]*\)\s+TO service_role/)
  assert.match(sql,/v_result := public\.record_episode_view_v2\(/)
  assert.match(sql,/counted_views=d\.counted_views\+1/)
  assert.match(sql,/PRIMARY KEY \(user_id,event_id\)/)
  assert.match(sql,/v_previous\.result \|\| pg_catalog\.jsonb_build_object\('replayed',true\)/)
  assert.match(sql,/created_at < pg_catalog\.now\(\) - interval '72 hours'/)
  assert.match(sql,/0 23 \* \* \*/)
  assert.doesNotMatch(sql,/CREATE OR REPLACE FUNCTION public\.record_episode_view_v2\(/)
})
