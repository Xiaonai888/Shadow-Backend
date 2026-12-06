import test from 'node:test'
import assert from 'node:assert/strict'
import {createSellerGuestTokenCodec,SELLER_GUEST_COOKIE} from '../services/sellerGuestToken.service.js'
import {createSellerGuestClickRpc} from '../services/sellerGuestClickRpc.service.js'
import {registerSellerGuestClickRoute} from '../routes/sellerGuestClickRuntime.routes.js'
const storyId='00000000-0000-4000-8000-000000000001',slug='moonbooks',now=Date.UTC(2026,11,6)
const codec=createSellerGuestTokenCodec({secret:Buffer.alloc(32,9),now:()=>now})
const input={slug,storyId,headers:{}}
function setup(data=true,error=null){const calls=[],db={async rpc(...a){calls.push(a);return {data,error}}};return {calls,db,click:createSellerGuestClickRpc({db,codec})}}
const cookie=v=>`${SELLER_GUEST_COOKIE}=${v.token}`
test('successful guest click calls exactly one fixed RPC with signed digest',async()=>{const f=setup(),r=await f.click(input);assert.equal(r.tracked,true);assert.match(r.cookieHeader,/Secure; HttpOnly; SameSite=None$/);const v=codec.readCookie(r.cookieHeader);assert.deepEqual(f.calls,[['shadow_seller_guest_click_server_v1',{p_slug:slug,p_story:storyId,p_digest:v.digest,p_cookie_expires:v.expiresAt}]]);assert.ok(!JSON.stringify(f.calls).includes(r.cookieHeader.split(';')[0]))})
test('existing signed cookie is reused without renewal',async()=>{const f=setup(),v=codec.issue();assert.deepEqual(await f.click({...input,headers:{cookie:cookie(v)}}),{tracked:true,cookieHeader:null});assert.equal(f.calls[0][1].p_digest,v.digest)})
test('no cookie issued on rejected listing',async()=>{const f=setup(false);assert.deepEqual(await f.click(input),{tracked:false,cookieHeader:null})})
test('tampered cookie cannot choose digest',async()=>{const f=setup(),v=codec.issue();await f.click({...input,headers:{cookie:cookie(v)+'x'}});assert.notEqual(f.calls[0][1].p_digest,v.digest)})
test('ambiguous or oversized cookie rejected before database',async()=>{const f=setup(),c=cookie(codec.issue());for(const raw of [c+'; '+c,'x'.repeat(16385),['x']])await assert.rejects(f.click({...input,headers:{cookie:raw}}));assert.equal(f.calls.length,0)})
test('authenticated requests never become guest touches',async()=>{const f=setup();for(const authorization of ['Bearer token','','invalid'])await assert.rejects(f.click({...input,headers:{authorization}}),/SELLER_READER_TRACKING_NOT_READY/);assert.equal(f.calls.length,0)})
test('invalid story and slug rejected before database',async()=>{const f=setup();await assert.rejects(f.click({...input,storyId:'bad'}));await assert.rejects(f.click({...input,slug:'admin'}));assert.equal(f.calls.length,0)})
test('SQL errors are sanitized and policy disable is preserved',async()=>{for(const message of ['SELLER_DISABLED','private data'])await assert.rejects(setup(null,{message}).click(input),e=>e.status===503&&!e.message.includes('private data'))})
test('reject non-boolean RPC output',async()=>assert.rejects(setup({tracked:true}).click(input),/SELLER_INVALID_DATABASE_RESPONSE/))
test('disabled route registration requires no dependencies',()=>assert.equal(registerSellerGuestClickRoute(null),false))
test('ready requires guard and abuse limiter',()=>assert.throws(()=>registerSellerGuestClickRoute({post(){}},{ready:true,db:setup().db,codec})))
function route(){let args;const f=setup(),writeGuard=()=>{},guestWriteLimit=()=>{};assert.equal(registerSellerGuestClickRoute({post(...a){args=a}},{ready:true,db:f.db,codec,writeGuard,guestWriteLimit}),true);assert.deepEqual(args.slice(0,3),['/tracking/click',writeGuard,guestWriteLimit]);return {f,handle:args[3]}}
function response(){return {cookies:[],append(k,v){this.cookies.push([k,v])},status(n){this.code=n;return this},json(v){this.body=v;return this}}}
test('route response excludes cookie and digest from JSON',async()=>{const {handle}=route(),res=response();await handle({headers:{},body:{slug,storyId},query:{},res},res);assert.equal(res.code,200);assert.deepEqual(res.body,{ok:true,data:{tracked:true}});assert.equal(res.cookies.length,1);assert.equal(res.cookies[0][0],'Set-Cookie')})
test('request body or query cannot inject guest identity',async()=>{const {f,handle}=route();for(const req of [{body:{slug,storyId,digest:'fake'},query:{}},{body:{slug,storyId},query:{userId:storyId}}]){const res=response();await handle({...req,headers:{},res},res);assert.equal(res.code,400);assert.equal(res.cookies.length,0)}assert.equal(f.calls.length,0)})
