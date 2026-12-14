import test from 'node:test'
import assert from 'node:assert/strict'
import { queryQuickGenreSearch, loadQuickGenreTitleRows } from '../src/services/genreQuickSearch.service.js'
import { createGenreTitleIdResolver } from '../src/services/genreSearchTitleIds.service.js'

const id = '4c80648d-092e-40d3-84cf-c1ab125d6b28'
const title = 'កម្មសិទ្ធិអាល់ដូស៍'
const args = { p_mode: 'completed', p_search: 'កម្មសិទ្ធិអាលដូស៍', p_language: 'Khmer', p_story_type: 'novel', p_story_setting: 'modern', p_story_status: 'Completed', p_genre: 'Romance', p_relationship_group: '', p_can_view_adult: false, p_cursor_time: null, p_cursor_id: null }
const v1 = 'get_genre_quick_story_ids_v1'
const v2 = 'get_genre_quick_story_ids_search_v2'
function mock({v2Error, rows = [{id,title}], queryError} = {}) {
  const calls = [], queries = []
  const client = {
    async rpc(name, params) { calls.push([name, params]); return { data: [{story_id:id}], error: name === v2 ? v2Error || null : null } },
    from(table) {
      const steps = [['from',table]]; queries.push(steps)
      const q = { then(resolve,reject) { return Promise.resolve({data:rows,error:queryError}).then(resolve,reject) } }
      for (const method of ['select','eq','is','or','contains','ilike','overlaps','order','limit']) q[method] = (...values) => { steps.push([method,...values]); return q }
      return q
    },
  }
  return {client,calls,queries}
}
const quiet = () => {}

test('no search leaves V1 and makes no candidate query',async()=>{
  const {client,calls,queries}=mock();await queryQuickGenreSearch(client,{...args,p_search:''},{resolveIds:()=>assert.fail('resolver called')});assert.equal(calls[0][0],v1);assert.equal(queries.length,0)
})
test('real shared resolver forwards typo matches with all original cursor/filter args',async()=>{
  const {client,calls,queries}=mock();const a={...args,p_cursor_time:'2026-12-01T00:00:00Z',p_cursor_id:id};await queryQuickGenreSearch(client,a,{resolveIds:createGenreTitleIdResolver()});assert.deepEqual(calls,[[v2,{...a,p_search_story_ids:[id]}]]);assert.equal(queries.length,2)
})
test('candidate loader preserves language/type/visibility, genre branches, and bounded columns',async()=>{
  const {client,queries}=mock();await loadQuickGenreTitleRows(client,args,'title.ilike.*abc*');assert.equal(queries.length,2)
  for(const q of queries){for(const required of [['from','shadow_reader_visible_stories_v1'],['select','id,title'],['eq','status','published'],['is','deleted_at',null],['or','is_adult.is.null,is_adult.eq.false'],['or','is_shadow_exclusive.is.null,is_shadow_exclusive.eq.false'],['eq','story_language','Khmer'],['eq','story_type','novel'],['contains','story_settings',['modern']],['ilike','story_status','completed'],['limit',80]])assert.ok(q.some(x=>JSON.stringify(x)===JSON.stringify(required)),JSON.stringify(required))}
  assert.ok(queries[0].some(x=>x[0]==='ilike'&&x[1]==='main_genre'));assert.ok(queries[1].some(x=>x[0]==='overlaps'&&x[1]==='tags'))
})
test('all three modes use V2 with original mode intact',async()=>{
  for(const p_mode of ['wait_free','fully_free','completed']){const {client,calls}=mock();await queryQuickGenreSearch(client,{...args,p_mode},{resolveIds:async()=>[id]});assert.equal(calls[0][0],v2);assert.equal(calls[0][1].p_mode,p_mode)}
})
test('cursor pages share a scoped candidate cache; adult scope is isolated',async()=>{
  const {client,queries}=mock();const resolveIds=createGenreTitleIdResolver();await queryQuickGenreSearch(client,args,{resolveIds});await queryQuickGenreSearch(client,{...args,p_cursor_id:id,p_cursor_time:'2026-12-01'},{resolveIds});assert.equal(queries.length,2);await queryQuickGenreSearch(client,{...args,p_can_view_adult:true},{resolveIds});assert.equal(queries.length,4)
})
test('short/no matching titles use V1 only',async()=>{
  const {client,calls,queries}=mock();await queryQuickGenreSearch(client,{...args,p_search:'a'},{resolveIds:createGenreTitleIdResolver()});assert.equal(calls[0][0],v1);assert.equal(queries.length,0)
  const x=mock({rows:[{id,title:'Unrelated English story'}]});await queryQuickGenreSearch(x.client,args,{resolveIds:createGenreTitleIdResolver()});assert.equal(x.calls[0][0],v1)
})
test('invalid IDs are rejected and valid IDs are bounded and deduplicated',async()=>{
  const {client,calls}=mock();const ids=Array.from({length:100},(_,i)=>`00000000-0000-0000-0000-${String(i).padStart(12,'0')}`);await queryQuickGenreSearch(client,args,{resolveIds:async()=>['invalid',ids[0],...ids]});assert.equal(calls[0][1].p_search_story_ids.length,80);assert.equal(calls[0][1].p_search_story_ids[0],ids[0])
})
test('missing V2 falls back to V1; other SQL errors propagate to controller',async()=>{
  const x=mock({v2Error:{code:'PGRST202'}});await queryQuickGenreSearch(x.client,args,{resolveIds:async()=>[id],log:quiet});assert.deepEqual(x.calls.map(c=>c[0]),[v2,v1]);const y=mock({v2Error:{code:'42501'}});const r=await queryQuickGenreSearch(y.client,args,{resolveIds:async()=>[id],log:quiet});assert.equal(r.error.code,'42501');assert.equal(y.calls.length,1)
})
test('candidate database failure keeps old RPC available',async()=>{
  const {client,calls}=mock({queryError:{message:'database error'}});await queryQuickGenreSearch(client,args,{resolveIds:createGenreTitleIdResolver(),log:quiet});assert.equal(calls[0][0],v1)
})
