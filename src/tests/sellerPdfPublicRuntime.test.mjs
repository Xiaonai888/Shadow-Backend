import test from 'node:test'
import assert from 'node:assert/strict'
import {createSellerPublicRpc} from '../services/sellerPublicRpc.service.js'
import {sellerPdfStorefrontReady,normalizeSellerPdfOffer} from '../services/sellerPdfOffer.service.js'
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const flags=['API','PUBLIC','CATALOG','STORY','TRACKING','PDF_ACCOUNTING','PDF_STOREFRONT'].map(x=>`SHADOW_SELLER_${x}_READY`)
const env={SHADOW_DEPLOYMENT_ENV:'production',...Object.fromEntries(flags.map(x=>[x,'true'])),SHADOW_SELLER_GUEST_SECRET:Buffer.from(Array.from({length:32},(_,i)=>i)).toString('base64url')}
const offer={productId:id(8),priceUsd:'1.25',authorPageUsername:'writer.test',storageKey:'secret'}
const category={id:id(1),name:'Fantasy',displayOrder:0}
const store={slug:'moonbooks',name:'Moon',bio:'Books',avatarUrl:null,owner_user_id:id(999)}
const book=(n,pdf=null)=>({storyId:id(n+10),title:`Book ${n}`,coverUrl:null,authorId:id(2),authorName:'Writer',storyType:'Novel',storyLanguage:'English',storyStatus:'Completed',totalEpisodes:10,storyLength:'long',categoryIds:[category.id],pdf,secret:'hidden'})
function setup(items=[book(1)],config={},error=null){const calls=[];const db={async rpc(name,args){calls.push([name,args]);return {data:{store,categories:[category],items},error}}};return {api:createSellerPublicRpc(db,{env:config}),calls}}
test('release gates all required and exact',()=>{assert.equal(sellerPdfStorefrontReady({}),false);assert.equal(sellerPdfStorefrontReady(env),true);for(const f of flags)for(const value of [undefined,false,true,'TRUE','false'])assert.equal(sellerPdfStorefrontReady({...env,[f]:value}),false)})
test('disabled uses original RPC and hides PDF filter',async()=>{const f=setup();const r=await f.api.storefront(null,'moonbooks',{category:'pdf'});assert.equal(r.total,0);assert.equal(f.calls[0][0],'shadow_seller_public_server_v1')})
test('unexpected PDF fails closed while disabled',async()=>await assert.rejects(setup([book(1,offer)]).api.storefront(null,'moonbooks'),/SELLER_INVALID_DATABASE_RESPONSE/))
test('enabled uses fixed new RPC once and filters PDF only',async()=>{const f=setup([book(1),book(2,offer)],env);const r=await f.api.storefront(null,'moonbooks',{category:'pdf'});assert.deepEqual(f.calls,[['shadow_seller_public_pdf_server_v1',{p_slug:'moonbooks',p_viewer:null,p_story:null}]]);assert.equal(r.total,1);assert.deepEqual(r.items[0].pdf,{productId:offer.productId,priceUsd:'1.25',authorPageUsername:'writer.test'});assert.equal(r.bookCount,2)})
test('detail keeps navigation metadata and viewer id',async()=>{const b={...book(1,offer),description:'Review',firstEpisodeId:id(9)};const f=setup([b],env);const r=await f.api.bookDetail(id(7),'moonbooks',b.storyId);assert.equal(r.book.firstEpisodeId,id(9));assert.equal(r.book.pdf.productId,id(8));assert.equal(f.calls[0][1].p_viewer,id(7))})
test('null offer remains available as regular story',async()=>{const f=setup([book(1)],env);assert.equal((await f.api.storefront(null,'moonbooks')).items[0].pdf,null)})
test('invalid prices rejected',()=>{for(const p of ['0.00','-1.00','1','1.001','NaN','Infinity',1.25,'10000000000.00'])assert.throws(()=>normalizeSellerPdfOffer({...offer,priceUsd:p},true))})
test('invalid usernames and product identifiers rejected',()=>{for(const p of [{authorPageUsername:'../abc'},{authorPageUsername:'A B'},{productId:'not-id'}])assert.throws(()=>normalizeSellerPdfOffer({...offer,...p},true))})
test('error never falls back to old RPC',async()=>{const f=setup([],env,{message:'private db detail'});await assert.rejects(f.api.storefront(null,'moonbooks'),/SELLER_OPERATION_FAILED/);assert.equal(f.calls.length,1)})
test('guest and invalid viewer remain distinct',async()=>{const f=setup([],env);await assert.rejects(f.api.storefront(undefined,'moonbooks'));assert.equal(f.calls.length,0)})
test('pagination applies after PDF filter',async()=>{const f=setup(Array.from({length:45},(_,i)=>book(i,i%2?offer:null)),env);const r=await f.api.storefront(null,'moonbooks',{category:'pdf',page:2});assert.equal(r.total,22);assert.equal(r.items.length,2);assert.equal(r.hasNext,false)})
test('invalid guest tracking key prevents PDF publication',()=>{for(const key of [undefined,'bad',Buffer.alloc(32).toString('base64url')])assert.equal(sellerPdfStorefrontReady({...env,SHADOW_SELLER_GUEST_SECRET:key}),false)})

test('public PDF offer must agree with production settlement mode',()=>{for(const value of [undefined,'staging','development'])assert.equal(sellerPdfStorefrontReady({...env,SHADOW_DEPLOYMENT_ENV:value}),false);for(const flag of ['SHADOW_SELLER_PDF_SHARED_ABA_STAGING','SHADOW_SELLER_PDF_ABA_STAGING_BRIDGE'])assert.equal(sellerPdfStorefrontReady({...env,[flag]:'true'}),false)})
