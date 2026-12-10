import test from 'node:test'
import assert from 'node:assert/strict'
import {createSellerBrowserCapabilities} from '../services/sellerBrowserCapabilities.service.js'
const profileKeys=['SHADOW_SELLER_API_READY','SHADOW_SELLER_CATALOG_READY']
const fullKeys=['SHADOW_SELLER_STORY_READY','SHADOW_SELLER_PUBLIC_READY','SHADOW_SELLER_TRACKING_READY','SHADOW_SELLER_QUALIFIED_READ_READY','SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY','SHADOW_SELLER_EPISODE_ACCOUNTING_READY','SHADOW_SELLER_PDF_ACCOUNTING_READY']
const env={...Object.fromEntries([...profileKeys,...fullKeys].map(k=>[k,'true'])),SHADOW_DEPLOYMENT_ENV:'production',SHADOW_SELLER_GUEST_SECRET:'PRIVATE',SUPABASE_SERVICE_ROLE_KEY:'PRIVATE'}
const policy={enabled:true,author_eligibility_mode:'automatic',seller_discount_eligibility_mode:'same_as_referral'}
const off={ready:false,trackingReady:false,avatarReady:false,walletReady:false}
const profileOnly={...off,profileReady:true}
const full={...profileOnly,ready:true,trackingReady:true}
function fake(data=policy,error=null){let calls=0;const db={from(table){assert.equal(table,'shadow_seller_policy_v1');calls++;return {select(cols){assert.equal(cols,'enabled,profile_enabled,author_eligibility_mode,seller_discount_eligibility_mode');return {eq(key,id){assert.equal(key,'id');assert.equal(id,1);return {async maybeSingle(){return {data,error}}}}}}}}};return {db,get calls(){return calls}}}
test('missing profile flags fail closed without database access',async()=>{for(const key of profileKeys){const f=fake();assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env:{...env,[key]:'false'}})(),off);assert.equal(f.calls,0)}})
test('profile creation is independent of every full selling and accounting flag',async()=>{for(const key of fullKeys){const f=fake();assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env:{...env,[key]:'false'}})(),profileOnly)}})
test('mount conditions prevent advertising unmounted routes',async()=>{const f=fake();assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env,profileMounted:false})(),off);assert.equal(f.calls,0);assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env,fullRuntimeMounted:false})(),profileOnly)})
test('staging and conflicting bridges are not advertised',async()=>{for(const override of [{SHADOW_DEPLOYMENT_ENV:'staging'},{SHADOW_SELLER_PDF_SHARED_ABA_STAGING:'true'},{SHADOW_SELLER_PDF_ABA_STAGING_BRIDGE:'true'}]){const f=fake();assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env:{...env,...override}})(),off);assert.equal(f.calls,0)}})
test('database disabled and unavailable are all closed',async()=>{for(const f of [fake({...policy,enabled:false}),fake(null),fake(policy,new Error('private'))])assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env})(),off)})
test('unprepared sales policy allows profile only, never sales',async()=>{for(const override of [{author_eligibility_mode:'unconfirmed'},{seller_discount_eligibility_mode:'unconfirmed'}]){const f=fake({...policy,...override});assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env})(),profileOnly)}})
test('only five booleans returned, never secret or raw policy',async()=>{const f=fake({...policy,private:'secret'});assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env})(),full)})
test('avatar and wallet require full release and backend flags',async()=>{const f=fake();const all={...env,SHADOW_SELLER_AVATAR_READY:'true',SHADOW_REFERRAL_READ_API_READY:'true',SHADOW_REFERRAL_WRITE_API_READY:'true',SHADOW_REFERRAL_WITHDRAWAL_READY:'true'};assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env:all})(),{...full,avatarReady:true,walletReady:true});assert.equal((await createSellerBrowserCapabilities({db:f.db,env:{...all,SHADOW_REFERRAL_WITHDRAWAL_READY:'false'}})()).walletReady,false);assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env:{...all,SHADOW_SELLER_PDF_ACCOUNTING_READY:'false'}})(),profileOnly)})
test('concurrent callers share lookup and short cache expires',async()=>{const f=fake();let time=100;const read=createSellerBrowserCapabilities({db:f.db,env,now:()=>time});await Promise.all([read(),read(),read()]);await read();assert.equal(f.calls,1);time+=15001;await read();assert.equal(f.calls,2)})
test('disabled backend config overrides cached true immediately',async()=>{const f=fake(),flags={...env};const read=createSellerBrowserCapabilities({db:f.db,env:flags});assert.deepEqual(await read(),full);flags.SHADOW_SELLER_PDF_ACCOUNTING_READY='false';assert.deepEqual(await read(),profileOnly);flags.SHADOW_SELLER_API_READY='false';assert.deepEqual(await read(),off)})

test('profile policy can independently open creation while all financial capabilities remain off',async()=>{
 const f=fake({...policy,enabled:false,profile_enabled:true});
 assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env})(),profileOnly);
 assert.deepEqual(await createSellerBrowserCapabilities({db:f.db,env:{...env,SHADOW_SELLER_AVATAR_READY:'true',SHADOW_REFERRAL_READ_API_READY:'true',SHADOW_REFERRAL_WRITE_API_READY:'true',SHADOW_REFERRAL_WITHDRAWAL_READY:'true'}})(),profileOnly);
})
test('both policy switches false or absent remain off',async()=>{
 for(const profile_enabled of [false,null,undefined,'true'])assert.deepEqual(await createSellerBrowserCapabilities({db:fake({...policy,enabled:false,profile_enabled}).db,env})(),off);
})
