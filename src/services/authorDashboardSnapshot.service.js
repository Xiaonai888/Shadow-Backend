import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const source = (await readFile(new URL('../src/services/authorDashboardSnapshot.service.js', import.meta.url), 'utf8'))
  .replace("import { supabase } from '../config/supabase.js'", 'const supabase = null')
const { readAuthorDashboardSnapshot } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'))
const args = { userId: 'user', authorPageId: 'page', startKey: '2026-11-04', endKey: '2026-12-01' }
const base = {author_page_id:'page',summary:{posts:2},analytics:[],top_stories:[],latest_post:null,recent_comments:[],notifications:[],unread_updates:3}
const call = (data, error = null) => readAuthorDashboardSnapshot({...args,db:{rpc:async()=>({data,error})}})
test('one RPC and exact argument names and response adapter',async()=>{
  let calls=0
  const result=await readAuthorDashboardSnapshot({...args,db:{rpc:async(name,params)=>{
    calls++;assert.equal(name,'shadow_author_dashboard_snapshot_v1');assert.deepEqual(params,{p_user_id:'user',p_author_page_id:'page',p_start_date:'2026-11-04',p_end_date:'2026-12-01'});return {data:base,error:null}
  }}})
  assert.equal(calls,1);assert.equal(result.length,7);assert.deepEqual(result[0].data,[{posts:2}]);assert.equal(result[6].count,3)
})
test('valid empty dashboard',async()=>assert.equal((await call({...base,unread_updates:0}))[6].count,0))
test('reject null or wrong owner page',async()=>{await assert.rejects(call(null));await assert.rejects(call({...base,author_page_id:'other'}))})
test('reject invalid unread count',async()=>{for(const count of [-1,null,1.5,'3'])await assert.rejects(call({...base,unread_updates:count}))})
test('reject oversized lists',async()=>{await assert.rejects(call({...base,top_stories:Array(6).fill({})}));await assert.rejects(call({...base,recent_comments:Array(4).fill({})}))})
test('reject missing fields',async()=>{await assert.rejects(call({...base,latest_post:undefined}));await assert.rejects(call({...base,summary:null}))})
test('propagate database errors',async()=>{const error=new Error('database failed');await assert.rejects(call(null,error),e=>e===error)})
