import test from 'node:test'
import assert from 'node:assert/strict'
import {createAuthorAutoPostPremiumService} from '../src/services/socialMedia/authorAutoPostPremium.service.js'
import {createAuthorAutoPostReadService} from '../src/services/socialMedia/authorAutoPostRead.service.js'

const user='11111111-1111-4111-8111-111111111111'
const request='22222222-2222-4222-8222-222222222222'
const page='33333333-3333-4333-8333-333333333333'
const author='44444444-4444-4444-8444-444444444444'
const now='2026-11-29T07:00:00.000Z'
const expiry='2026-12-29T07:00:00.000Z'
const offer={diamonds:100,days:30,facebook_limit:5}
const free={state:'ok',author_id:author,plan:'free',server_time:now,premium_expires_at:null,facebook_limit:1,allowed_platforms:['telegram'],premium_offer:offer,credit_offer:{diamonds:100,credits:1000},connections:[],remaining_days:0}
const premium={...free,plan:'premium',premium_expires_at:expiry,facebook_limit:5,remaining_days:30}
const conn={id:page,platform:'telegram',display_name:'Channel',status:'connected',entitled:true,primary:false,paused:false,platform_enabled:true}
const oldFacebook={...conn,platform:'facebook',display_name:'Page',entitled:false,primary:true,platform_enabled:false}
const input={requestId:request,product:'premium',expectedDiamonds:100,expectedUnits:30}
const receipt={request_id:request,product:'premium',diamonds_spent:100,units:30,premium_expires_at:expiry,wallet_balance_after:900,created_at:now}
function setup(data){const calls=[];const db={async rpc(name,args){calls.push({name,args});return {data}}};return {calls,service:createAuthorAutoPostPremiumService({db}),read:createAuthorAutoPostReadService({db})}}
function overview(membership){return {state:'ok',membership,snapshot:{author_id:author,settings:{},credits:{},system:{enabled:true,weekly_free_posts:100,enabled_platforms:['telegram']}},summary:{published:0,queued:0,failed:0,needs_review:0,partial:0}}}

test('free membership allows one Telegram connection',async()=>{const {service,calls}=setup({...free,connections:[conn]});const result=await service.get(user);assert.deepEqual(result.allowed_platforms,['telegram']);assert.equal(result.connections[0].entitled,true);assert.equal(result.facebook_limit,1);assert.equal(result.remaining_days,0);assert.deepEqual(calls,[{name:'author_auto_post_membership_v1',args:{p_user_id:user}}])})
test('existing premium retains expiry but Telegram is the only released platform',async()=>{const {service}=setup(premium);const r=await service.get(user);assert.equal(r.remaining_days,30);assert.equal(r.facebook_limit,5);assert.deepEqual(r.allowed_platforms,['telegram'])})
test('expired premium is free and retains old unavailable connections',async()=>{const {service}=setup({...free,premium_expires_at:'2026-11-28T07:00:00Z',connections:[oldFacebook]});const r=await service.get(user);assert.equal(r.remaining_days,0);assert.equal(r.connections[0].entitled,false)})
test('rejects inconsistent free entitlement',async()=>{const {service}=setup({...free,connections:[{...oldFacebook,entitled:true}]});await assert.rejects(service.get(user),{code:'AUTHOR_AUTO_POST_PREMIUM_RESPONSE_INVALID'})})
test('allows two entitled Telegram connections',async()=>{const {service}=setup({...free,connections:[conn,{...conn,id:request}]});assert.equal((await service.get(user)).connections.length,2)})
test('rejects three entitled Telegram connections',async()=>{const {service}=setup({...free,connections:[conn,{...conn,id:request},{...conn,id:author}]});await assert.rejects(service.get(user),{code:'AUTHOR_AUTO_POST_PREMIUM_RESPONSE_INVALID'})})
test('does not expose connection secrets',async()=>{const {service}=setup({...free,connections:[{...conn,token_ciphertext:'secret'}]});const r=await service.get(user);assert.equal('token_ciphertext' in r.connections[0],false)})
test('new premium purchase rejected by database is surfaced without success',async()=>{const {service,calls}=setup({state:'disabled'});await assert.rejects(service.purchase(user,input),{code:'AUTHOR_AUTO_POST_DISABLED',status:403});assert.deepEqual(calls,[{name:'author_auto_post_purchase_v1',args:{p_user_id:user,p_request:request,p_product:'premium',p_expected_diamonds:100,p_expected_units:30}}])})
test('duplicate purchase returns original receipt',async()=>{const {service}=setup({state:'ok',duplicate:true,purchase:receipt});assert.equal((await service.purchase(user,input)).duplicate,true)})
test('credit product remains separate',async()=>{const {service}=setup({state:'ok',duplicate:false,purchase:{...receipt,product:'credits',units:1000,premium_expires_at:null}});assert.equal((await service.purchase(user,{...input,product:'credits',expectedUnits:1000})).purchase.units,1000)})
test('insufficient diamonds is explicit for credits',async()=>{const {service}=setup({state:'insufficient_diamonds'});await assert.rejects(service.purchase(user,{...input,product:'credits',expectedUnits:1000}),{code:'AUTHOR_AUTO_POST_INSUFFICIENT_DIAMONDS',status:409})})
test('price change requires new confirmation for credits',async()=>{const {service}=setup({state:'price_changed',diamonds:120,units:1000});await assert.rejects(service.purchase(user,{...input,product:'credits',expectedUnits:1000}),e=>e.status===409&&e.details.diamonds===120)})
test('invalid offer does not call database',async()=>{const {service,calls}=setup(null);await assert.rejects(service.purchase(user,{...input,expectedUnits:-1}));assert.equal(calls.length,0)})
test('legacy primary page selection uses authenticated owner',async()=>{const {service,calls}=setup({state:'ok',primary_facebook_connection_id:page});await service.setPrimary(user,page);assert.deepEqual(calls,[{name:'author_auto_post_set_primary_v1',args:{p_user_id:user,p_connection:page}}])})
test('cannot select a page owned by another author',async()=>{const {service}=setup({state:'not_found'});await assert.rejects(service.setPrimary(user,page),{status:404})})
test('overview accepts free Telegram and retained unavailable Facebook',async()=>{const {read}=setup(overview({...free,connections:[{...conn,token_ciphertext:'secret'},{...oldFacebook,id:request}]}));const r=await read.overview(user);assert.deepEqual(r.membership.allowed_platforms,['telegram']);assert.equal(r.membership.connections[0].entitled,true);assert.equal(r.membership.connections[1].entitled,false);assert.equal('token_ciphertext' in r.membership.connections[0],false)})
test('overview accepts existing premium with Telegram only',async()=>{const {read}=setup(overview(premium));assert.deepEqual((await read.overview(user)).membership.allowed_platforms,['telegram'])})
test('overview rejects stale free Facebook policy',async()=>{const {read}=setup(overview({...free,allowed_platforms:['facebook']}));await assert.rejects(read.overview(user),{code:'AUTHOR_AUTO_POST_RESPONSE_INVALID'})})
test('overview rejects entitlement for unreleased platform',async()=>{const {read}=setup(overview({...free,connections:[{...oldFacebook,entitled:true}]}));await assert.rejects(read.overview(user),{code:'AUTHOR_AUTO_POST_RESPONSE_INVALID'})})

test('overview accepts two Telegram destinations',async()=>{const {read}=setup(overview({...free,connections:[conn,{...conn,id:request}]}));assert.equal((await read.overview(user)).membership.connections.length,2)})
test('overview rejects three entitled Telegram destinations',async()=>{const {read}=setup(overview({...free,connections:[conn,{...conn,id:request},{...conn,id:author}]}));await assert.rejects(read.overview(user),{code:'AUTHOR_AUTO_POST_RESPONSE_INVALID'})})
