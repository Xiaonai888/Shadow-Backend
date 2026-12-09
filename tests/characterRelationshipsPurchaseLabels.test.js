import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, copyFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
// Isolated copy with a fake Supabase client: never touches a real wallet or DB.
const root = await mkdtemp(join(tmpdir(), 'cr-tests-'))
after(() => rm(root, { recursive: true, force: true }))
const dir = join(root, 'src/services/characterRelationships')
await mkdir(dir, { recursive: true }); await mkdir(join(root, 'src/config'), { recursive: true })
await writeFile(join(root, 'package.json'), '{"type":"module"}')
await writeFile(join(root, 'src/config/supabase.js'), 'export const supabase = { rpc: (...args) => globalThis.crFakeRpc(...args) }')
for (const f of ['policy.js','rpc.js','purchases.service.js','labels.service.js']) await copyFile(fileURLToPath(new URL(`../src/services/characterRelationships/${f}`, import.meta.url)), join(dir,f))
const load = f => import(pathToFileURL(join(dir,f)).href)
const { purchaseArgs, purchaseSlot, purchaseEnabled } = await load('purchases.service.js')
const { listLabels, addLabel, editLabel, deleteLabel } = await load('labels.service.js')
const id = '12345678-1234-4234-8234-123456789012', sid = '12345678-1234-4234-8234-123456789013'
const base = { request_id:id, kind:'structure', expected_price:10 }
const owner = 'actual-reader'
const receipt = { ok:true, purchase_id:id, kind:'structure', structure_id:null, price:10, balance_after:90, purchased_slots_after:1, replayed:false }
const prior = process.env.CHARACTER_RELATIONSHIP_PURCHASE_ENABLED
after(() => { delete globalThis.crFakeRpc; if (prior === undefined) delete process.env.CHARACTER_RELATIONSHIP_PURCHASE_ENABLED; else process.env.CHARACTER_RELATIONSHIP_PURCHASE_ENABLED = prior })
test('purchase disabled by default', () => assert.equal(purchaseEnabled({}), false))
test('structure slot price is 10', () => assert.equal(purchaseArgs(base).p_expected_price,10))
test('member slot price is 1', () => assert.equal(purchaseArgs({...base,kind:'member',structure_id:sid,expected_price:1}).p_expected_price,1))
test('wrong price rejected', () => assert.throws(() => purchaseArgs({...base,expected_price:0}), {code:'CR_PRICE_CHANGED'}))
test('member requires structure', () => assert.throws(() => purchaseArgs({...base,kind:'member',expected_price:1})))
test('structure purchase cannot target member structure', () => assert.throws(() => purchaseArgs({...base,structure_id:sid})))
test('invalid request ID rejected', () => assert.throws(() => purchaseArgs({...base,request_id:'bad'})))
test('disabled purchase never calls RPC', async () => { delete process.env.CHARACTER_RELATIONSHIP_PURCHASE_ENABLED; globalThis.crFakeRpc = () => assert.fail('Unexpected RPC'); await assert.rejects(purchaseSlot(owner,base),{code:'CR_PURCHASE_DISABLED'}) })
test('purchase uses authenticated owner and same request ID on replay', async () => { process.env.CHARACTER_RELATIONSHIP_PURCHASE_ENABLED='true'; let calls=0; globalThis.crFakeRpc=async(name,args)=>{ assert.equal(name,'cr_purchase_slot_v1'); assert.deepEqual(args,{...purchaseArgs(base),p_user_id:owner}); return {data:{...receipt,replayed:++calls>1},error:null} }; assert.equal((await purchaseSlot(owner,{...base,user_id:'spoof'})).replayed,false); assert.equal((await purchaseSlot(owner,base)).replayed,true) })
test('available free slot is not charged by service', async () => { globalThis.crFakeRpc=async()=>({error:{message:'CR_FREE_SLOT_AVAILABLE'}}); await assert.rejects(purchaseSlot(owner,base),{code:'CR_FREE_SLOT_AVAILABLE'}) })
test('unknown receipt requires same-ID retry', async () => { globalThis.crFakeRpc=async()=>({data:{ok:true},error:null}); await assert.rejects(purchaseSlot(owner,base),{code:'CR_PURCHASE_UNCONFIRMED'}) })
test('insufficient diamonds preserved', async () => { globalThis.crFakeRpc=async()=>({error:{message:'INSUFFICIENT_DIAMONDS'}}); await assert.rejects(purchaseSlot(owner,base),{statusCode:402}) })
test('label list bounded to 10', async () => { globalThis.crFakeRpc=async()=>({data:{ok:true,items:Array(11).fill({})},error:null}); await assert.rejects(listLabels(owner),{code:'CR_SERVICE_UNAVAILABLE'}) })
test('label add trims and rejects forged owner', async () => { globalThis.crFakeRpc=async(n,a)=>{assert.equal(n,'cr_labels_v1'); assert.deepEqual(a,{p_action:'add',p_label:'Guardian',p_user_id:owner}); return {data:{ok:true,id,label:'Guardian'},error:null}}; assert.equal((await addLabel(owner,{label:' Guardian ',user_id:'spoof'})).label,'Guardian') })
test('invalid label limits rejected before RPC', () => { assert.throws(()=>addLabel(owner,{label:'a'.repeat(101)})); assert.throws(()=>addLabel(owner,{label:' '})) })
test('label edit and delete use exact action and ID', async () => { globalThis.crFakeRpc=async(n,a)=>{assert.equal(n,'cr_labels_v1'); assert.equal(a.p_id,id); assert.equal(a.p_user_id,owner); return {data:{ok:true,action:a.p_action},error:null}}; assert.equal((await editLabel(owner,id,{label:'Friend'})).action,'edit'); assert.equal((await deleteLabel(owner,id)).action,'delete') })
