import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, copyFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

// Isolated integration tests: no production Supabase, credentials, R2 or wallet.
const root = await mkdtemp(join(tmpdir(), 'cr-graph-'))
after(async () => { delete globalThis.crGraphRpc; delete globalThis.crGraphGrant; await rm(root, { recursive: true, force: true }) })
const dir = join(root, 'src/services/characterRelationships')
await mkdir(dir, { recursive: true })
await mkdir(join(root, 'src/config'), { recursive: true })
await writeFile(join(root, 'package.json'), '{"type":"module"}')
await writeFile(join(root, 'src/config/supabase.js'), 'export const supabase = { rpc: (...args) => globalThis.crGraphRpc(...args) }')
await writeFile(join(root, 'src/services/authorCharacterPrivateMedia.service.js'), 'export const characterMediaGrant = (...args) => globalThis.crGraphGrant(...args)')
for (const f of ['policy.js','rpc.js','graph.service.js','members.service.js','structures.service.js']) {
  await copyFile(fileURLToPath(new URL(`../src/services/characterRelationships/${f}`, import.meta.url)), join(dir, f))
}
const load = f => import(pathToFileURL(join(dir, f)).href)
const { readerGraph, ownerGraph, readerMaps, searchCharacters, grantMemberProfiles } = await load('graph.service.js')
const { addMember, listMembers } = await load('members.service.js')
const { createStructure } = await load('structures.service.js')
const sid = '12345678-1234-4234-8234-123456789012'
const cid = '12345678-1234-4234-8234-123456789013'
const user = 'authenticated-reader'
const row = { character_id:cid, display_name:'Character', level:0, available:true, profile_url:'https://example.com/ref.webp', private_notes:'secret', biography:'not for graph' }
const response = (items = [row]) => ({ data:{ok:true,items,connections:[],retained_ids:[],has_more:false,structure:{id:sid,name:'Family',revision:0}},error:null })
const grant = async (ref,kind) => { assert.equal(kind,'profile'); return {url:'https://example.com/signed.webp',expires_in:300} }
const mock = fn => { globalThis.crGraphRpc = fn; globalThis.crGraphGrant = grant }

test('reader mode and authenticated identity cannot be overridden', async () => {
  mock(async (name,args) => { assert.equal(name,'cr_graph_v1'); assert.equal(args.p_mode,'reader'); assert.equal(args.p_user_id,user); return response() })
  const result = await readerGraph(user,sid,{mode:'owner',user_id:'forged'})
  assert.equal(result.items[0].profile_media.expires_in,300)
  for (const key of ['profile_url','private_notes','biography']) assert.equal(Object.hasOwn(result.items[0],key),false)
})
test('owner mode cannot be overridden', async () => {
  mock(async (_,args) => { assert.equal(args.p_mode,'owner'); return response() })
  await ownerGraph(user,sid,{mode:'reader'})
})
test('unavailable reader node rejected before signing', async () => {
  mock(async () => response([{...row,available:false}]))
  globalThis.crGraphGrant = () => assert.fail('Should not sign an unavailable reader node')
  await assert.rejects(readerGraph(user,sid),{code:'CR_SERVICE_UNAVAILABLE'})
})
test('reader privacy denial survives RPC error mapping', async () => {
  mock(async () => ({error:{message:'CR_NOT_FOUND'}}))
  await assert.rejects(readerGraph(user,sid),{statusCode:404})
})
test('initial page bounded to 30; next page bounded to 20; search bounded to 10', async () => {
  for (const [input,count] of [[{},31],[{page:2},21],[{search:'A'},11],[{anchor_id:cid},21]]) {
    mock(async () => response(Array(count).fill(row)))
    await assert.rejects(readerGraph(user,sid,input),{code:'CR_SERVICE_UNAVAILABLE'})
  }
})
test('anchor and search conflict rejected before RPC', async () => {
  mock(() => assert.fail('Unexpected RPC'))
  await assert.rejects(readerGraph(user,sid,{anchor_id:cid,search:'A'}),{code:'CR_INVALID_PAYLOAD'})
})
test('known nodes bounded to 120', async () => {
  mock(() => assert.fail('Unexpected RPC'))
  await assert.rejects(readerGraph(user,sid,{known_ids:Array(121).fill(cid)}),{code:'CR_INVALID_PAYLOAD'})
})
test('reader map list bounded to five', async () => {
  mock(async () => response(Array(6).fill(row)))
  await assert.rejects(readerMaps(user,cid),{code:'CR_SERVICE_UNAVAILABLE'})
})
test('character search uses authenticated user, search and structure ID', async () => {
  mock(async (name,args) => { assert.equal(name,'cr_search_characters_v1'); assert.equal(args.p_search,'Character'); assert.equal(args.p_structure_id,sid); assert.equal(args.p_user_id,user); return response() })
  await searchCharacters(user,{search:' Character ',structure_id:sid,user_id:'forged'})
})
test('profile signing limited to four concurrent operations', async () => {
  let active=0, peak=0
  globalThis.crGraphGrant = async (...args) => { active++; peak=Math.max(peak,active); await new Promise(r=>setImmediate(r)); active--; return grant(...args) }
  const result=await grantMemberProfiles(Array(13).fill(row))
  assert.equal(result.length,13); assert.equal(peak,4)
})
test('owner member list bounded to 20', async () => {
  mock(async () => response(Array(21).fill(row)))
  await assert.rejects(listMembers(user,sid),{code:'CR_SERVICE_UNAVAILABLE'})
})
test('root member and new structure use authenticated identity and exact revision', async () => {
  mock(async (name,args) => { assert.equal(args.p_user_id,user); if(name==='cr_members_v1'){assert.equal(args.p_revision,0); assert.equal(args.p_character_id,cid); assert.equal(args.p_anchor_id,undefined)} else {assert.equal(name,'cr_structures_v1');assert.equal(args.p_visibility,'private'); assert.equal(args.p_request_id,cid)} return {data:{ok:true},error:null} })
  await addMember(user,sid,{character_id:cid,display_name:'Character',revision:0,user_id:'forged'})
  await createStructure(user,{name:'Family',request_id:cid,user_id:'forged'})
})
