import test from 'node:test'
import assert from 'node:assert/strict'
import {createAuthorAutoPostGlobalSettings} from '../src/services/socialMedia/authorAutoPostGlobalSettings.service.js'
import {createAdminAuthorAutoPostSettingsHandlers} from '../src/routes/adminAuthorAutoPostSettingsHandlers.js'
const actor={adminId:'owner',hasAllPermissions:true}
const settings={enabled:false,enabled_platforms:['facebook','telegram'],weekly_free_posts:100,package_credits:1000,package_diamonds:100,premium_diamonds:100,premium_days:30,premium_facebook_limit:5,updated_at:'2026-11-29T13:00:00.123456+00:00'}
const body={...settings,revision:settings.updated_at,requestId:'11111111-1111-4111-8111-111111111111',reason:'Enable after testing'}
function setup(response={state:'ok',settings}){const calls=[];const service=createAuthorAutoPostGlobalSettings({db:{async rpc(name,args){calls.push({name,args});return {data:response,error:null}}}});return {service,calls}}
test('read uses one RPC and strips unknown fields',async()=>{const {service,calls}=setup({state:'ok',settings:{...settings,secret:'x'}});assert.deepEqual((await service.read(actor)).settings,settings);assert.equal(calls.length,1);assert.equal(calls[0].name,'author_auto_post_global_settings_v1')})
test('save maps UI values and preserves microsecond revision',async()=>{const {service,calls}=setup();await service.save(actor,body);assert.equal(calls.length,1);assert.equal(calls[0].args.p_revision,body.revision);assert.equal(calls[0].args.p_premium_days,30);assert.equal(calls[0].args.p_admin,'owner');assert.equal(calls[0].args.p_request,body.requestId)})
test('non-owner rejected before RPC',async()=>{const {service,calls}=setup();await assert.rejects(service.read({...actor,hasAllPermissions:false}),{status:403});assert.equal(calls.length,0)})
test('missing admin rejected',async()=>{const {service}=setup();await assert.rejects(service.save({},body),{status:401})})
for(const [name,patch] of Object.entries({limit:{premium_facebook_limit:6},negative:{weekly_free_posts:-1},duplicate:{enabled_platforms:['facebook','facebook']},unknown:{enabled_platforms:['youtube']},reason:{reason:' '},revision:{revision:'invalid'},key:{requestId:'bad'},boolean:{enabled:'true'}}))test('reject '+name,async()=>{const {service,calls}=setup();await assert.rejects(service.save(actor,{...body,...patch}),{status:400});assert.equal(calls.length,0)})
test('stale settings returns conflict',async()=>{const {service}=setup({state:'stale_settings'});await assert.rejects(service.save(actor,body),{status:409})})
test('duplicate result is exposed',async()=>{const {service}=setup({state:'ok',settings,duplicate:true});assert.equal((await service.save(actor,body)).duplicate,true)})
test('invalid response rejected',async()=>{const {service}=setup({state:'ok',settings:{}});await assert.rejects(service.read(actor),{status:503})})
test('handler uses authenticated actor and ignores injected body actor',async()=>{const {service,calls}=setup();const h=createAdminAuthorAutoPostSettingsHandlers(service);let data;const res={json(x){data=x;return this},status(){return this}};await h.save({admin:{admin_id:'owner',has_all_permissions:true},body:{...body,adminId:'other'}},res);assert.equal(data.ok,true);assert.equal(calls[0].args.p_admin,'owner')})
