import test from 'node:test'
import assert from 'node:assert/strict'
import {adaptTikTokPromotionPost,adaptTikTokEventPost} from '../services/socialMedia/tiktokSharedPostAdapter.service.js'
import {createTikTokSharedContent} from '../services/socialMedia/tiktokSharedContent.service.js'
import {createTikTokPostingPreview} from '../services/socialMedia/tiktokPostingPreview.service.js'
import {createTikTokSharedSourceStore} from '../services/socialMedia/tiktokSharedSourceStore.service.js'
const id='12345678-1234-1234-1234-123456789abc',accountId='12345678-1234-1234-1234-123456789abd',requestId='12345678-1234-1234-1234-123456789abe',publicUrl='https://media.example.com',revision='2026-11-29T12:00:00Z',clock=()=>Date.parse(revision)+1000
const key='telegram-events/images/a/123-12345678-1234-1234-1234-123456789abc.jpg'
const event={id,name:'Event',status:'active',updated_at:revision},content={event_id:id,language:'km',enabled:true,message:'Event',image_key:key,image_url:publicUrl+'/'+key,updated_at:revision}
const post={platform:'facebook',language:'km',format:'cover',mediaType:'photo',caption:'Shared caption',photos:[publicUrl+'/cover.jpg'],storyIds:[id],episodeIds:[requestId],captionId:null}
const ctx={job:{rule_revision:revision,scheduled_at:revision,caption_id:null},rule:{},items:[{story_id:id,episode_id:requestId}]}
const fixture=(opts={})=>{const account={id:accountId,display_name:'Owner',refresh_state:'ready',promotion_language:'km',token_expires_at:'2026-11-30T12:00:00Z',refresh_expires_at:'2026-12-01T12:00:00Z',...opts.account};const store={event:async()=>({event,content}),promotion:async()=>ctx,account:async()=>account,...opts.store};const source=createTikTokSharedContent({store,loadPromotionPost:opts.load|| (async()=>post),publicUrl,clock});const jobs=[];const preview=createTikTokPostingPreview({source,store,queue:{enqueue:async j=>{jobs.push(j);return {id,created:true}}},clientKey:()=> 'client',enabled:opts.enabled??(()=>true),clock});return {source,preview,jobs}}
const input={source:'promotion',sourceId:id,accountId,language:'km'}
test('promotion adapter preserves shared caption and photos',()=>assert.equal(adaptTikTokPromotionPost({post,publicUrl}).description,post.caption))
test('promotion adapter rejects external media',()=>assert.throws(()=>adaptTikTokPromotionPost({post:{...post,photos:['https://other.example/a.jpg']},publicUrl}),{code:'SOCIAL_TIKTOK_MEDIA_OUTSIDE_VERIFIED_PREFIX'}))
test('event uses existing media key',()=>assert.equal(adaptTikTokEventPost({event,content,publicUrl}).photos[0],content.image_url))
test('event rejects png until prepared',()=>assert.throws(()=>adaptTikTokEventPost({event,content:{...content,image_key:key.replace('.jpg','.png'),image_url:content.image_url.replace('.jpg','.png')},publicUrl}),{code:'SOCIAL_TIKTOK_EVENT_PHOTO_REQUIRED'}))
test('event rejects disabled content',()=>assert.throws(()=>adaptTikTokEventPost({event,content:{...content,enabled:false},publicUrl})))
test('event rejects mismatched key',()=>assert.throws(()=>adaptTikTokEventPost({event,content:{...content,image_url:publicUrl+'/other.jpg'},publicUrl})))
test('promotion uses existing job and slot',async()=>{const f=fixture();const r=await f.source.load(input);assert.equal(r.scheduledAt,revision);assert.equal(r.content.description,post.caption)})
test('future promotion is not loaded',async()=>{const f=fixture({store:{promotion:async()=>({...ctx,job:{...ctx.job,scheduled_at:'2026-12-01T12:00:00Z'}})}});assert.equal(await f.source.load(input),null)})
test('wrong story is rejected',async()=>{const f=fixture({load:async()=>({...post,storyIds:[accountId]})});assert.equal(await f.source.load(input),null)})
test('event reads current content',async()=>{const f=fixture();assert.equal((await f.source.load({...input,source:'event'})).content.description,'Event')})
test('preview does not enqueue',async()=>{const f=fixture();assert.equal((await f.preview.preview(input)).autoPostAvailable,false);assert.equal(f.jobs.length,0)})
test('approval binds server content',async()=>{const f=fixture();const p=await f.preview.preview(input);await f.preview.approve({...input,requestId,confirmed:true,sourceRevision:p.sourceRevision,approvedDigest:p.approvedDigest,content:{fake:true}},{actorId:'owner'});assert.equal(f.jobs[0].content.description,post.caption);assert.equal(f.jobs[0].actorId,'owner')})
test('unconfirmed approval rejected',async()=>{const f=fixture();await assert.rejects(f.preview.approve({...input,requestId},{actorId:'owner'}),{code:'SOCIAL_TIKTOK_EXPLICIT_APPROVAL_REQUIRED'});assert.equal(f.jobs.length,0)})
test('stale digest rejected',async()=>{const f=fixture();await assert.rejects(f.preview.approve({...input,requestId,confirmed:true,sourceRevision:revision,approvedDigest:'a'.repeat(64)},{actorId:'owner'}),{code:'SOCIAL_TIKTOK_CONTENT_CHANGED'})})
test('disabled upload rejected',async()=>{const f=fixture({enabled:()=>false});await assert.rejects(f.preview.approve(input,{actorId:'owner'}),{code:'SOCIAL_TIKTOK_DRAFT_DISABLED'})})
test('wrong promotion language rejected',async()=>{const f=fixture({account:{promotion_language:'en'}});await assert.rejects(f.preview.preview(input),{code:'SOCIAL_TIKTOK_ACCOUNT_UNAVAILABLE'})})
test('expired account rejected',async()=>{const f=fixture({account:{token_expires_at:revision}});await assert.rejects(f.preview.preview(input),{code:'SOCIAL_TIKTOK_ACCOUNT_UNAVAILABLE'})})
test('source store uses admin scope',async()=>{const filters=[];const query={select(){return this},eq(k,v){filters.push([k,v]);return this},async maybeSingle(){return {data:null}}};const s=createTikTokSharedSourceStore({from:t=>{assert.equal(t,'social_media_jobs');return query}});assert.equal(await s.promotion(id,'km'),null);assert.deepEqual(filters,[['owner_type','admin'],['owner_id','shadow'],['id',id],['language','km']])})
