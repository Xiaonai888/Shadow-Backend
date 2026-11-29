import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeTikTokGrantedScopes,requestedTikTokScopes,tikTokPostingCapabilities} from '../services/socialMedia/tiktokPostingScopes.service.js'
import {buildTikTokDraftMedia,tikTokDraftDigest} from '../services/socialMedia/tiktokPostingMedia.service.js'
import {createTikTokDraftPublisher} from '../services/socialMedia/tiktokDraftPublisher.service.js'
const env={SOCIAL_TIKTOK_DRAFT_UPLOAD_ENABLED:'true',R2_PUBLIC_URL:'https://cdn.shadow.com/media'}
const accountId='12345678-1234-1234-1234-123456789abc'
const credentials={scope:'user.info.basic,video.upload',accessToken:'secret-token',expiresAt:'2027-01-01T00:00:00Z'}
const content={language:'km',source:'promotion',mediaType:'photo',title:'Story',description:'Read more',photos:['https://cdn.shadow.com/media/a.webp']}
const approval=(c=content)=>tikTokDraftDigest(accountId,buildTikTokDraftMedia(c,{publicUrl:env.R2_PUBLIC_URL}))
const args={accountId,credentials,content,approvedDigest:approval()}
function setup(data={publish_id:'p_pub_url~v2.123'},status=200,error={code:'ok',log_id:'log123'},customFetch){const calls=[];const pub=createTikTokDraftPublisher({env,clock:()=>Date.parse('2026-11-29T00:00:00Z'),fetchImpl:customFetch??(async(url,init)=>{calls.push({url,init});return new Response(JSON.stringify({data,error}),{status})})});return {pub,calls}}
test('basic remains default',()=>assert.equal(requestedTikTokScopes({}),'user.info.basic'))
test('upload opt in never requests direct post',()=>assert.equal(requestedTikTokScopes(env),'user.info.basic,video.upload'))
test('canonical granted scopes',()=>assert.equal(normalizeTikTokGrantedScopes('video.upload,user.info.basic'),'user.info.basic,video.upload'))
test('reject unknown and duplicate grants',()=>{for(const s of ['video.upload','user.info.basic,other','user.info.basic,user.info.basic'])assert.throws(()=>normalizeTikTokGrantedScopes(s))})
test('direct post never enabled',()=>assert.equal(tikTokPostingCapabilities('user.info.basic,video.publish',env).autoPostAvailable,false))
test('photo draft posts to correct endpoint',async()=>{const {pub,calls}=setup();assert.equal((await pub.upload(args)).state,'processing');assert.equal(calls[0].url,'https://open.tiktokapis.com/v2/post/publish/content/init/');assert.equal(JSON.parse(calls[0].init.body).post_mode,'MEDIA_UPLOAD');assert.equal(calls[0].init.headers.Authorization,'Bearer secret-token')})
test('video upload uses inbox endpoint',async()=>{const {pub,calls}=setup();const c={language:'en',source:'event',mediaType:'video',title:'',description:'',videoUrl:'https://cdn.shadow.com/media/v.mp4'};await pub.upload({...args,content:c,approvedDigest:approval(c)});assert.match(calls[0].url,/inbox\/video\/init\/$/)})
test('no upload without approved content digest',async()=>{const {pub,calls}=setup();await assert.rejects(pub.upload({...args,approvedDigest:'bad'}),{code:'SOCIAL_TIKTOK_EXPLICIT_APPROVAL_REQUIRED'});assert.equal(calls.length,0)})
test('changed content invalidates approval',async()=>{const {pub,calls}=setup();await assert.rejects(pub.upload({...args,content:{...content,title:'Changed'}}),{code:'SOCIAL_TIKTOK_EXPLICIT_APPROVAL_REQUIRED'});assert.equal(calls.length,0)})
test('no upload with basic scope only',async()=>{const {pub,calls}=setup();await assert.rejects(pub.upload({...args,credentials:{...credentials,scope:'user.info.basic'}}),{code:'SOCIAL_TIKTOK_DRAFT_SCOPE_REQUIRED'});assert.equal(calls.length,0)})
test('reject expired token',async()=>{const {pub,calls}=setup();await assert.rejects(pub.upload({...args,credentials:{...credentials,expiresAt:'2026-01-01'}}),{code:'SOCIAL_TIKTOK_ACCESS_EXPIRED'});assert.equal(calls.length,0)})
test('reject untrusted origin and prefix',()=>{for(const url of ['https://cdn.shadow.com.evil.com/media/a.jpg','https://cdn.shadow.com/media2/a.jpg','https://cdn.shadow.com/media/%2e%2e/a.jpg'])assert.throws(()=>buildTikTokDraftMedia({...content,photos:[url]},{publicUrl:env.R2_PUBLIC_URL}))})
test('reject PNG and duplicates',()=>{for(const photos of [['https://cdn.shadow.com/media/a.png'],[...content.photos,...content.photos]])assert.throws(()=>buildTikTokDraftMedia({...content,photos},{publicUrl:env.R2_PUBLIC_URL}))})
test('inbox delivered is not published',async()=>{const {pub}=setup({status:'SEND_TO_USER_INBOX'});assert.equal((await pub.status({credentials,publishId:'p1'})).state,'awaiting_user')})
test('publish complete is published',async()=>{const {pub}=setup({status:'PUBLISH_COMPLETE'});assert.equal((await pub.status({credentials,publishId:'p1'})).state,'published')})
test('failed status exposes safe provider reason',async()=>{const {pub}=setup({status:'FAILED',fail_reason:'picture_size_check_failed'});assert.equal((await pub.status({credentials,publishId:'p1'})).errorCode,'picture_size_check_failed')})
test('provider rejection preserves code without raw message',async()=>{const {pub}=setup({},403,{code:'url_ownership_unverified',message:'secret-token',log_id:'log123'});await assert.rejects(pub.upload(args),e=>e.providerCode==='url_ownership_unverified'&&!e.uncertain&&!JSON.stringify(e).includes('secret-token'))})
test('network failure uncertain and no automatic retry',async()=>{let n=0;const {pub}=setup(undefined,200,undefined,async()=>{n++;throw Error('network')});await assert.rejects(pub.upload(args),e=>e.uncertain===true);assert.equal(n,1)})
test('missing publish id is uncertain',async()=>{const {pub}=setup({});await assert.rejects(pub.upload(args),e=>e.code==='SOCIAL_TIKTOK_PUBLISH_ID_UNKNOWN'&&e.uncertain)})
