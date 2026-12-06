import test from 'node:test';import assert from 'node:assert/strict';
import {sellerAvatarReady,createSellerAvatarRuntime} from '../services/sellerAvatarRuntime.service.js';
const owner='00000000-0000-4000-8000-000000000001',store='00000000-0000-4000-8000-000000000002';
const env={SHADOW_SELLER_API_READY:'true',SHADOW_SELLER_CATALOG_READY:'true',SHADOW_SELLER_AVATAR_READY:'true',R2_PUBLIC_URL:'https://media.example.com'};
const key=`seller-stores/avatars/${owner}/1790000000000-12345678-1234-4123-8123-123456789abc.webp`,url=env.R2_PUBLIC_URL+'/'+key;
function setup(failure=null,data={ok:true,storeId:store},e=env){const calls=[];const db={async rpc(...args){calls.push(args);return {data,error:failure}}};return {calls,api:createSellerAvatarRuntime({db,env:e})}}
test('default off',()=>assert.equal(sellerAvatarReady({}),false));
test('each parent required',()=>{for(const k of ['SHADOW_SELLER_API_READY','SHADOW_SELLER_CATALOG_READY','SHADOW_SELLER_AVATAR_READY'])assert.equal(sellerAvatarReady({...env,[k]:'false'}),false)});
test('disabled no RPC',async()=>{const {api,calls}=setup(null,undefined,{});await assert.rejects(api.check(owner),{statusCode:503});assert.equal(calls.length,0)});
test('authenticated owner check fixed RPC',async()=>{const {api,calls}=setup();assert.equal(await api.check(owner),store);assert.deepEqual(calls,[['shadow_seller_avatar_server_v1',{p_action:'check',p_user:owner,p_key:null,p_url:null}]])});
test('invalid actor fails before RPC',async()=>{const {api,calls}=setup();await assert.rejects(api.check('bad'),{statusCode:403});assert.equal(calls.length,0)});
test('finalized URL exact owner key',async()=>{const {api,calls}=setup();await api.register(owner,key,url);assert.equal(calls[0][1].p_key,key)});
test('foreign owner key rejected',async()=>{const {api,calls}=setup();await assert.rejects(api.register(store,key,url),{statusCode:400});assert.equal(calls.length,0)});
test('other domain, query, wrong folder refused',async()=>{const {api,calls}=setup();for(const bad of ['https://evil.example/'+key,url+'?x=1',url+'#x'])await assert.rejects(api.register(owner,key,bad),{statusCode:400});await assert.rejects(api.register(owner,'reader-profiles/'+key,url),{statusCode:400});assert.equal(calls.length,0)});
test('no HTTPS config fails closed',async()=>{const {api}=setup(null,undefined,{...env,R2_PUBLIC_URL:'http://media.example.com'});await assert.rejects(api.register(owner,key,'http://media.example.com/'+key),{statusCode:400})});
test('suspended / rate limit mapping',async()=>{for(const [message,statusCode] of [['SELLER_STORE_NOT_AVAILABLE',404],['SELLER_AVATAR_RATE_LIMIT',429]])await assert.rejects(setup({message}).api.check(owner),{statusCode})});
test('unknown database error redacted',async()=>{await assert.rejects(setup({message:'private details'}).api.check(owner),{message:'SELLER_AVATAR_NOT_READY',statusCode:503})});
test('bad RPC result rejected',async()=>{await assert.rejects(setup(null,{ok:true,storeId:'bad'}).api.check(owner),{statusCode:503})});
