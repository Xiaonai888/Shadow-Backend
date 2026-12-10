import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, copyFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

// Isolated regression tests: never connect to production Supabase, storage or wallet.
const root = await mkdtemp(join(tmpdir(),'cr-position-'))
after(async()=>{delete globalThis.crPositionRpc;delete globalThis.crPositionGrant;await rm(root,{recursive:true,force:true})})
const dir=join(root,'src/services/characterRelationships')
await mkdir(dir,{recursive:true});await mkdir(join(root,'src/config'),{recursive:true})
await writeFile(join(root,'package.json'),'{"type":"module"}')
await writeFile(join(root,'src/config/supabase.js'),'export const supabase={rpc:(...a)=>globalThis.crPositionRpc(...a)}')
await writeFile(join(root,'src/services/authorCharacterPrivateMedia.service.js'),'export const characterMediaGrant=(...a)=>globalThis.crPositionGrant(...a)')
for(const f of ['policy.js','rpc.js','structures.service.js','workspacePolicy.js','workspaceRpc.js','workspaceBase.service.js','graph.service.js','workspaceDraft.service.js'])
  await copyFile(fileURLToPath(new URL(`../src/services/characterRelationships/${f}`,import.meta.url)),join(dir,f))
const load=f=>import(pathToFileURL(join(dir,f)).href)
const {workspaceOperations,workspaceDraftInput}=await load('workspacePolicy.js')
const {createWorkspaceBaseService}=await load('workspaceBase.service.js')
const {readerGraph,grantMemberProfiles}=await load('graph.service.js')
const {createWorkspaceDraftService}=await load('workspaceDraft.service.js')
const id='12345678-1234-4234-8234-123456789012',a='12345678-1234-4234-8234-123456789013',b='12345678-1234-4234-8234-123456789014',d='12345678-1234-4234-8234-123456789015'
const swap={action:'swap_order',character_id:a,anchor_id:b}
const move={action:'relocate',character_id:a,scope:'branch',target_level:1}
const row={character_id:a,display_name:'A',level:0,available:true,layout_order:2,profile_url:'internal-ref',private_notes:'secret'}
const structure={id,name:'Family',visibility:'private',revision:4,member_count:1,member_limit:100}
const base=(item)=>createWorkspaceBaseService({enabled:()=>true,structure:async()=>({structure}),members:async()=>({items:[item],revision:4,used:1,limit:100,has_more:false}),edges:async()=>[],covers:async()=>({items:[]})})
test('adjacent-swap payload normalized; original operations still accepted',()=>{assert.deepEqual(workspaceOperations([swap,{action:'edit',character_id:a,display_name:' A '}]),[swap,{action:'edit',character_id:a,display_name:'A'}])})
test('relocate all three scopes; edge conversion defaults false',()=>{for(const scope of ['character','branch','level'])assert.deepEqual(workspaceOperations([{...move,scope}]),[{...move,scope,allow_edge_changes:false}])})
test('explicit edge conversion preserved',()=>assert.deepEqual(workspaceOperations([{...move,allow_edge_changes:true}]),[{...move,allow_edge_changes:true}]))
test('reject self-swaps, missing anchor, forged fields',()=>{for(const o of [{...swap,anchor_id:a},{action:'swap_order',character_id:a},{...swap,user_id:'forged'}])assert.throws(()=>workspaceOperations([o]),{code:'CR_INVALID_PAYLOAD'})})
test('reject invalid relocation level, scope and consent type',()=>{for(const o of [{...move,target_level:-1},{...move,target_level:10000},{...move,target_level:1.1},{...move,target_level:'1'},{...move,scope:'everything'},{...move,allow_edge_changes:'true'},{...move,allow_edge_changes:null},{...move,anchor_id:b}])assert.throws(()=>workspaceOperations([o]),{code:'CR_INVALID_PAYLOAD'})})
test('draft input preserves operations without new endpoint',()=>{const r=workspaceDraftInput(d,{structure_id:id,base_revision:4,expected_version:0,name:'Family',cover_id:null,operations:[swap,move]});assert.deepEqual(r.p_operations,[swap,{...move,allow_edge_changes:false}])})
test('restored draft round trips position operations',async()=>{const r=await createWorkspaceDraftService(async()=>({ok:true,draft:{id:d,structure_id:id,base_revision:4,version:1,name:'Family',cover_id:null,operations:[swap,move],updated_at:'2026-12-10',stale:false}})).get('owner',d);assert.deepEqual(r.draft.operations,[swap,{...move,allow_edge_changes:false}])})
test('owner base retains layout order and excludes private media fields',async()=>{const r=await base(row)('owner',id);assert.deepEqual(r.items,[{character_id:a,display_name:'A',level:0,layout_order:2,available:true}])})
test('owner base normalizes nullable and missing order',async()=>{for(const order of [null,undefined])assert.equal((await base({...row,layout_order:order})('owner',id)).items[0].layout_order,null)})
test('owner base rejects malformed ranks',async()=>{for(const order of [0,10001,1.5,'2'])await assert.rejects(base({...row,layout_order:order})('owner',id),{code:'CR_WORKSPACE_UNCONFIRMED'})})
test('reader authorized projection retains rank, never raw ref',async()=>{globalThis.crPositionRpc=async(name,args)=>{assert.equal(name,'cr_graph_v1');assert.equal(args.p_mode,'reader');assert.equal(args.p_user_id,'reader');return {data:{ok:true,items:[row],connections:[],retained_ids:[],has_more:false}}};globalThis.crPositionGrant=async(ref,kind)=>{assert.equal(ref,'internal-ref');assert.equal(kind,'profile');return {url:'signed',expires_in:300}};const r=await readerGraph('reader',id);assert.equal(r.items[0].layout_order,2);assert.equal(r.items[0].profile_media.url,'signed');assert.ok(!('profile_url' in r.items[0]));assert.ok(!('private_notes' in r.items[0]))})
test('media projection supports old search and nullable ranks',async()=>{globalThis.crPositionGrant=async()=>({url:'signed',expires_in:300});const {layout_order,...old}=row;const r=await grantMemberProfiles([old,{...row,layout_order:null}]);assert.equal(Object.hasOwn(r[0],'layout_order'),false);assert.equal(r[1].layout_order,null)})
test('invalid graph rank rejected before signing',async()=>{globalThis.crPositionGrant=()=>assert.fail('unexpected signing');await assert.rejects(grantMemberProfiles([{...row,layout_order:0}]),{code:'CR_SERVICE_UNAVAILABLE'})})
