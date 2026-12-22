import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { characterProfileRelationshipArgs as args, normalizeCharacterProfileRelationships as normalize, assertProfileRelationshipRead as read } from '../src/services/authorCharacterProfileRelationships.service.js'

const source='44444444-4444-4444-8444-444444444444'
const target='33333333-3333-4333-8333-333333333333'
const id='11111111-1111-4111-8111-111111111111'
const id2='22222222-2222-4222-8222-222222222222'
const time='2026-12-18T02:30:00.123456+00:00'
const manual={id,target_character_id:null,target_name:'Anna',relationship_type:'Sister',description:'Close to her.',reverse_type:null}
const linked={id:id2,target_character_id:target,target_name:'Leo',relationship_type:'Son',description:'',reverse_type:'Father'}
const body=rows=>({profile_relationships:rows,profile_relationships_expected_updated_at:time})
const expect=(fn,code)=>assert.throws(fn,error=>error.code===code)

test('old and queued bodies without explicit structured relationships are compatibility no-ops',()=>{
  for(const input of [undefined,{}, {relationships:'original notes'}, {profile_relationships_changed:false}]) assert.deepEqual(args(input,'update',source),{})
  expect(()=>args({profile_relationships_changed:true},'update',source),'PROFILE_RELATIONSHIP_INVALID_PAYLOAD')
})
test('explicit empty list clears only outbound relationships; exact version required on updates',()=>{
  assert.deepEqual(args(body([]),'update',source),{p_profile_relationships:[],p_profile_relationships_expected_updated_at:time})
  assert.deepEqual(args({profile_relationships:[]},'create'),{p_profile_relationships:[]})
  for(const version of [null,undefined,'2026-12-18','not a timestamp',123])
    expect(()=>args({profile_relationships:[],profile_relationships_expected_updated_at:version},'update',source),'PROFILE_RELATIONSHIP_STALE')
})
test('manual and linked entries pass, without extra client-provided fields',()=>{
  assert.deepEqual(args(body([{...manual,secret:'ignore',owner_id:'forged'},linked]),'update',source),{p_profile_relationships:[manual,linked],p_profile_relationships_expected_updated_at:time})
  assert.deepEqual(args(body([linked]),'create'),{p_profile_relationships:[linked]})
})
test('no implicit reverse for free-text target',()=>{
  expect(()=>args(body([{...manual,reverse_type:'Brother'}]),'update',source),'PROFILE_RELATIONSHIP_INVALID_TARGET')
})
test('self link and malformed UUIDs rejected before calling RPC',()=>{
  expect(()=>args(body([{...linked,target_character_id:source}]),'update',source),'PROFILE_RELATIONSHIP_INVALID_TARGET')
  expect(()=>args(body([{...linked,target_character_id:'bad-id'}]),'update',source),'PROFILE_RELATIONSHIP_INVALID_PAYLOAD')
  expect(()=>normalize([{...manual,id:'bad-id'}]),'PROFILE_RELATIONSHIP_INVALID_PAYLOAD')
})
test('same registered name can represent distinct characters; same registered ID plus type is duplicate',()=>{
  const other={...linked,id,target_character_id:source}
  assert.equal(normalize([linked,other]).length,2)
  expect(()=>normalize([linked,{...linked,id}]),'PROFILE_RELATIONSHIP_DUPLICATE')
})
test('manual name duplicate is case and Unicode normalization insensitive',()=>{
  expect(()=>normalize([manual,{...manual,id:id2,target_name:'ＡＮＮＡ',relationship_type:'sister'}]),'PROFILE_RELATIONSHIP_DUPLICATE')
})
test('same person can have different relationships; manual versus registered never auto-merge',()=>{
  assert.equal(normalize([manual,{...manual,id:id2,relationship_type:'Friend'}]).length,2)
  assert.equal(normalize([manual,{...linked,target_name:'Anna',relationship_type:'Sister'}]).length,2)
})
test('limits and bad values fail before SQL',()=>{
  expect(()=>normalize(null),'PROFILE_RELATIONSHIP_INVALID_PAYLOAD')
  expect(()=>normalize(Array(1001).fill(manual)),'PROFILE_RELATIONSHIP_LIMIT')
  expect(()=>normalize([{...manual,target_name:' '}]),'PROFILE_RELATIONSHIP_INVALID_PAYLOAD')
  expect(()=>normalize([{...manual,description:'😀'.repeat(1001)}]),'PROFILE_RELATIONSHIP_INVALID_PAYLOAD')
  assert.equal(normalize([{...manual,description:'😀'.repeat(1000)}])[0].description,'😀'.repeat(1000))
})
test('only create/update can pass structured fields',()=>{
  expect(()=>args(body([linked]),'list'),'PROFILE_RELATIONSHIP_INVALID_PAYLOAD')
  expect(()=>args(body([linked]),'delete'),'PROFILE_RELATIONSHIP_INVALID_PAYLOAD')
})
const result={ok:true,character_id:source,updated_at:time,profile_relationships:[manual,linked],incoming_relationships:[{id,source_character_id:target,source_name:'Luna',relationship_type:'Mother',private_notes:'not returned'}],incoming_count:1,private_notes:'not returned'}
test('owner read returns outgoing and derived incoming but excludes unexpected fields',()=>{
  assert.deepEqual(read(result,source),{ok:true,character_id:source,updated_at:time,profile_relationships:[manual,linked],incoming_relationships:[{id,source_character_id:target,source_name:'Luna',relationship_type:'Mother'}],incoming_count:1})
})
test('malformed owner read and mismatched character id fail closed',()=>{
  for(const bad of [{...result,character_id:target},{...result,updated_at:'bad'},{...result,profile_relationships:null},{...result,incoming_count:0},{...result,incoming_relationships:[{...result.incoming_relationships[0],source_character_id:source}]}])
    expect(()=>read(bad,source),'CHARACTER_SERVICE_ERROR')
})
// Static wiring/contract checks only. These are not a substitute for applying
// the migration and testing the actual PostgreSQL transaction/RLS.
const sql=readFileSync(new URL('../sql/20261218_author_character_profile_relationships_v1.sql',import.meta.url),'utf8')
const service=readFileSync(new URL('../src/services/authorCharacter.service.js',import.meta.url),'utf8')
const route=readFileSync(new URL('../src/routes/authorCharacter.routes.js',import.meta.url),'utf8')
test('v5 wrapper retains v4, exact version fence, owner target validation and separate lazy read',()=>{
  assert.match(sql,/v_result:=public\.author_character_action_v4\(/)
  assert.match(sql,/v_updated is distinct from p_profile_relationships_expected_updated_at/)
  assert.match(sql,/t\.author_id=v_author and t\.deleted_at is null/)
  assert.match(sql,/if p_profile_relationships is null or v_existing is not null then return v_result/)
  assert.match(sql,/'profile_relationships_enabled',true/)
  assert.match(sql,/author_character_profile_relationships_read_v1/)
  assert.match(sql,/revoke all on public\.author_character_profile_relationships from public,anon,authenticated/)
  assert.match(sql,/enable row level security/)
})
test('backend wiring uses v5 once per mutation, old SEO args unchanged and authenticated owner read',()=>{
  assert.match(service,/invokeCharacterRpc\('author_character_action_v5'/)
  assert.match(service,/characterSeoConsentArgs\(body,'create'\)/)
  assert.match(service,/characterSeoConsentArgs\(body,'update'\)/)
  assert.match(service,/characterProfileRelationshipArgs\(body,'update',id\)/)
  assert.match(route,/router\.get\('\/me\/:id\/profile-relationships', preAuthIpLimiter, requireUser, userLimiter/)
})
