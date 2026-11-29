import test from 'node:test'
import assert from 'node:assert/strict'
import {buildEventSocialPost} from '../services/telegramEvent/socialEventPost.service.js'
import {createEventMetaPublisher} from '../services/telegramEvent/socialEventMetaPublisher.service.js'
import {createEventThreadsPublisher} from '../services/telegramEvent/socialEventThreadsPublisher.service.js'
import {createEventSocialPublisher} from '../services/telegramEvent/socialEventPublisher.service.js'
const base='https://media.shadowbook.site',key='telegram-events/images/admin/123-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.jpg',cid='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const job=(platform='facebook',extra={})=>({platform,connection_id:cid,language:'km',message:'សួស្តី',image_key:null,image_url:null,button_label:null,button_url:null,...extra})
const image={image_key:key,image_url:`${base}/${key}`}
const conn=platform=>({id:cid,owner_type:'admin',owner_id:'shadow',platform,status:'connected',assigned:true,external_id:'100',token_ciphertext:'encrypted',token_expires_at:platform==='facebook'?null:'2030-01-01T00:00:00Z'})
function setup({graphResult,threadsResult,publishResult,throwError}={}){
  const calls=[]
  const request=async input=>{calls.push(input);if(throwError)throw throwError;return graphResult??{id:'100_200'}}
  const meta=createEventMetaPublisher({requestMetaGraph:request,publishInstagramContainer:async input=>{calls.push(input);return publishResult??{state:'published',postId:'300'}}})
  const threads=createEventThreadsPublisher({requestThreadsGraph:async input=>{calls.push(input);return threadsResult??{id:'200'}},publishThreadsContainer:async input=>{calls.push(input);return publishResult??{state:'published',postId:'300'}}})
  const publisher=createEventSocialPublisher({meta,threads,publicUrl:base,clock:()=>Date.parse('2026-11-29'),decryptToken:(cipher,context)=>{assert.equal(cipher,'encrypted');assert.equal(context.externalId,'100');return 'secret-token'}})
  return {calls,advance:(j,c=conn(j.platform))=>publisher.advance({job:j,connection:c})}
}
test('Facebook text and button URL',async()=>{const {advance,calls}=setup();assert.deepEqual(await advance(job('facebook',{button_label:'Read',button_url:'https://www.shadowbook.site/'})),{state:'published',postId:'100_200'});assert.equal(calls[0].path,'100/feed');assert.match(calls[0].params.message,/Read\nhttps:/)})
test('Facebook image-only returns actual post ID',async()=>{const {advance,calls}=setup({graphResult:{id:'200',post_id:'100_300'}});assert.equal((await advance(job('facebook',{...image,message:''}))).postId,'100_300');assert.equal(calls[0].path,'100/photos');assert.equal(calls[0].params.url,image.image_url);assert.ok(!Object.hasOwn(calls[0].params,'caption'))})
test('Instagram creates container without publishing in same step',async()=>{const {advance,calls}=setup({graphResult:{id:'200'}});assert.deepEqual(await advance(job('instagram',image)),{state:'container_created',containerId:'200'});assert.equal(calls.length,1);assert.equal(calls[0].path,'100/media')})
test('Instagram resumes pending existing container',async()=>{const {advance,calls}=setup({publishResult:{state:'pending',containerId:'200'}});assert.deepEqual(await advance(job('instagram',{...image,container_id:'200'})),{state:'pending',containerId:'200'});assert.equal(calls.length,1);assert.equal(calls[0].containerId,'200')})
test('Instagram text only is rejected before API',async()=>{const {advance,calls}=setup();await assert.rejects(advance(job('instagram')),{code:'EVENT_SOCIAL_IG_IMAGE_REQUIRED'});assert.equal(calls.length,0)})
test('Instagram PNG requires JPEG',()=>{const png=key.replace(/jpg$/,'png');assert.throws(()=>buildEventSocialPost(job('instagram',{image_key:png,image_url:`${base}/${png}`}),{publicUrl:base}),{code:'EVENT_SOCIAL_IG_JPEG_REQUIRED'})})
test('WebP requires conversion for Facebook and Threads',()=>{const webp=key.replace(/jpg$/,'webp');for(const p of ['facebook','threads'])assert.throws(()=>buildEventSocialPost(job(p,{image_key:webp,image_url:`${base}/${webp}`}),{publicUrl:base}),{code:'EVENT_SOCIAL_IMAGE_CONVERSION_REQUIRED'})})
test('Threads text container uses TEXT',async()=>{const {advance,calls}=setup();assert.equal((await advance(job('threads'))).containerId,'200');assert.equal(calls[0].params.media_type,'TEXT')})
test('Threads image and resume publish',async()=>{const {advance,calls}=setup();await advance(job('threads',image));assert.equal(calls[0].params.media_type,'IMAGE');assert.deepEqual(await advance(job('threads',{...image,container_id:'200'})),{state:'published',postId:'300'});assert.equal(calls[1].containerId,'200')})
test('Threads caption limits count Unicode code points and preserve text',()=>{assert.equal(buildEventSocialPost(job('threads',{message:'😀'.repeat(500)})).caption,'😀'.repeat(500));assert.throws(()=>buildEventSocialPost(job('threads',{message:'😀'.repeat(501)})),{code:'EVENT_SOCIAL_CAPTION_TOO_LONG'})})
test('reject non-R2 image, incomplete button and empty content',()=>{for(const extra of [{...image,image_url:'https://wrong.site/'+key},{button_label:'Read'},{message:' '}])assert.throws(()=>buildEventSocialPost(job('facebook',extra),{publicUrl:base}))})
test('reject unassigned, wrong owner, wrong platform and expired connections',async()=>{const {advance,calls}=setup();for(const extra of [{assigned:false},{owner_type:'author'},{platform:'threads'},{token_expires_at:'2020-01-01T00:00:00Z'}])await assert.rejects(advance(job(),{...conn('facebook'),...extra}));assert.equal(calls.length,0)})
test('Facebook ambiguous result is not retried',async()=>{const {advance,calls}=setup({graphResult:{id:'200'}});await assert.rejects(advance(job('facebook',image)),e=>e.uncertain&&e.code==='EVENT_SOCIAL_FB_POST_ID_UNKNOWN');assert.equal(calls.length,1)})
test('unknown provider failure hides secret and marks uncertain',async()=>{const {advance,calls}=setup({throwError:new Error('secret-token')});await assert.rejects(advance(job()),e=>e.uncertain&&e.code==='EVENT_SOCIAL_PUBLISH_UNKNOWN'&&!e.message.includes('secret-token'));assert.equal(calls.length,1)})
test('no Facebook re-publish using container',async()=>{const {advance,calls}=setup();await assert.rejects(advance(job('facebook',{container_id:'200'})),{code:'EVENT_SOCIAL_CONTAINER_INVALID'});assert.equal(calls.length,0)})
test('unexpected resumed result is uncertain',async()=>{const {advance}=setup({publishResult:{state:'pending',containerId:'201'}});await assert.rejects(advance(job('threads',{container_id:'200'})),e=>e.uncertain===true)})
