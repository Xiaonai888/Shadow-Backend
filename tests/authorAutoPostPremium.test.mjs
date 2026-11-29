import test from 'node:test'
import assert from 'node:assert/strict'
import {createAuthorAutoPostPremiumService} from '../src/services/socialMedia/authorAutoPostPremium.service.js'

const user='11111111-1111-4111-8111-111111111111'
const request='22222222-2222-4222-8222-222222222222'
const page='33333333-3333-4333-8333-333333333333'
const now='2026-11-29T07:00:00.000Z'
const expiry='2026-12-29T07:00:00.000Z'
const all=['facebook','telegram','instagram','tiktok','threads']
const offer={diamonds:100,days:30,facebook_limit:5}
const free={state:'ok',plan:'free',server_time:now,premium_expires_at:null,facebook_limit:1,allowed_platforms:['facebook'],premium_offer:offer,credit_offer:{diamonds:100,credits:1000},connections:[]}
const premium={...free,plan:'premium',premium_expires_at:expiry,facebook_limit:5,allowed_platforms:all}
const conn={id:page,platform:'facebook',display_name:'Page',status:'connected',entitled:true,primary:true,paused:false,platform_enabled:true}
const input={requestId:request,product:'premium',expectedDiamonds:100,expectedUnits:30}
const receipt={request_id:request,product:'premium',diamonds_spent:100,units:30,premium_expires_at:expiry,wallet_balance_after:900,created_at:now}
function setup(data){const calls=[];return {calls,service:createAuthorAutoPostPremiumService({db:{async rpc(name,args){calls.push({name,args});return {data}}}})}}

test('free membership shows one Facebook Page',async()=>{const {service,calls}=setup({...free,connections:[conn]});const result=await service.get(user);assert.equal(result.facebook_limit,1);assert.equal(result.remaining_days,0);assert.deepEqual(calls,[{name:'author_auto_post_membership_v1',args:{p_user_id:user}}])})
test('premium allows all platforms and computes days from server time',async()=>{const {service}=setup(premium);const r=await service.get(user);assert.equal(r.remaining_days,30);assert.equal(r.facebook_limit,5);assert.deepEqual(r.allowed_platforms,all)})
test('expired premium is free and retains paused connections',async()=>{const {service}=setup({...free,premium_expires_at:'2026-11-28T07:00:00Z',connections:[{...conn,platform:'telegram',primary:false,entitled:false}]});const r=await service.get(user);assert.equal(r.remaining_days,0);assert.equal(r.connections[0].entitled,false)})
test('rejects inconsistent free entitlement',async()=>{const {service}=setup({...free,connections:[{...conn,platform:'telegram'}]});await assert.rejects(service.get(user),{code:'AUTHOR_AUTO_POST_PREMIUM_RESPONSE_INVALID'})})
test('does not expose connection secrets',async()=>{const {service}=setup({...free,connections:[{...conn,token_ciphertext:'secret'}]});const r=await service.get(user);assert.equal('token_ciphertext' in r.connections[0],false)})
test('premium purchase uses one RPC and confirmed offer',async()=>{const {service,calls}=setup({state:'ok',duplicate:false,purchase:receipt});const r=await service.purchase(user,input);assert.equal(r.purchase.wallet_balance_after,900);assert.deepEqual(calls,[{name:'author_auto_post_purchase_v1',args:{p_user_id:user,p_request:request,p_product:'premium',p_expected_diamonds:100,p_expected_units:30}}])})
test('duplicate purchase returns original receipt',async()=>{const {service}=setup({state:'ok',duplicate:true,purchase:receipt});assert.equal((await service.purchase(user,input)).duplicate,true)})
test('credit product remains separate',async()=>{const {service}=setup({state:'ok',duplicate:false,purchase:{...receipt,product:'credits',units:1000,premium_expires_at:null}});assert.equal((await service.purchase(user,{...input,product:'credits',expectedUnits:1000})).purchase.units,1000)})
test('insufficient diamonds is explicit',async()=>{const {service}=setup({state:'insufficient_diamonds'});await assert.rejects(service.purchase(user,input),{code:'AUTHOR_AUTO_POST_INSUFFICIENT_DIAMONDS',status:409})})
test('price change requires new confirmation',async()=>{const {service}=setup({state:'price_changed',diamonds:120,units:30});await assert.rejects(service.purchase(user,input),e=>e.status===409&&e.details.diamonds===120)})
test('invalid offer does not call database',async()=>{const {service,calls}=setup(null);await assert.rejects(service.purchase(user,{...input,expectedUnits:-1}));assert.equal(calls.length,0)})
test('primary page selection uses authenticated owner',async()=>{const {service,calls}=setup({state:'ok',primary_facebook_connection_id:page});await service.setPrimary(user,page);assert.deepEqual(calls,[{name:'author_auto_post_set_primary_v1',args:{p_user_id:user,p_connection:page}}])})
test('cannot select a page owned by another author',async()=>{const {service}=setup({state:'not_found'});await assert.rejects(service.setPrimary(user,page),{status:404})})
