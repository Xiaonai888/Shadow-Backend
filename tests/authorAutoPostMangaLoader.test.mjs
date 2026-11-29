import test from 'node:test'
import assert from 'node:assert/strict'
import {createAuthorAutoPostMangaLoader} from '../src/services/socialMedia/authorAutoPostMangaLoader.service.js'
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const context={group:{id:id(1),claim_id:id(2),story_id:id(3),episode_id:id(4),content_percent:50,include_cover:true},content:{story:{id:id(3),story_type:'manga'},episode:{id:id(4)}}}
const url=n=>`https://cdn.shadow.test/${n}.webp`
const fixture=()=>({state:'ok',total:4,selected:2,pages:[{sort_order:0,image_url:url(0),parts:[]},{sort_order:1,image_url:url(1),parts:[{part_index:0,image_url:url(2)},{part_index:1,image_url:url(3)}]},{sort_order:2,image_url:null,parts:[]},{sort_order:3,image_url:null,parts:[]}]})
const loader=data=>createAuthorAutoPostMangaLoader({db:{rpc:async()=>({data})}})
test('one RPC and selected page parts only',async()=>{let calls=0;const run=createAuthorAutoPostMangaLoader({db:{rpc:async(name,args)=>{calls++;assert.equal(name,'author_auto_post_manga_pages_v1');assert.deepEqual(args,{p_group:id(1),p_claim:id(2)});return {data:fixture()}}}});const pages=await run(context);assert.equal(calls,1);assert.equal(pages[1].parts.length,2);assert.equal(pages[2].image_url,null)})
test('stale claim',async()=>assert.rejects(loader({state:'stale'})(context),{code:'AUTHOR_AUTO_POST_CONTEXT_CHANGED'}))
test('cross episode rejected before RPC',async()=>assert.rejects(loader(fixture())({...context,content:{...context.content,episode:{id:id(9)}}}),{code:'AUTHOR_AUTO_POST_MANGA_CONTEXT_INVALID'}))
test('out of preview data rejected',async()=>{const data=fixture();data.pages[2].image_url=url(5);await assert.rejects(loader(data)(context),{code:'AUTHOR_AUTO_POST_MANGA_PREVIEW_ISOLATION'})})
test('duplicate part position rejected',async()=>{const data=fixture();data.pages[1].parts[1].part_index=0;await assert.rejects(loader(data)(context),{code:'AUTHOR_AUTO_POST_MANGA_ORDER_INVALID'})})
test('duplicate page position rejected',async()=>{const data=fixture();data.pages[2].sort_order=1;await assert.rejects(loader(data)(context),{code:'AUTHOR_AUTO_POST_MANGA_ORDER_INVALID'})})
test('non https rejected',async()=>{const data=fixture();data.pages[0].image_url='http://cdn.shadow.test/0.webp';await assert.rejects(loader(data)(context),{code:'AUTHOR_AUTO_POST_MANGA_MEDIA_INVALID'})})
test('percentage mismatch rejected',async()=>{const data=fixture();data.selected=3;await assert.rejects(loader(data)(context),{code:'AUTHOR_AUTO_POST_MANGA_RESPONSE_INVALID'})})
test('empty selection with cover allowed',async()=>{const data={state:'ok',total:1,selected:0,pages:[{sort_order:0,image_url:null,parts:[]}]};assert.equal((await loader(data)(context)).length,1)})
test('empty selection without cover rejected',async()=>{await assert.rejects(loader({state:'empty_preview'})({...context,group:{...context.group,include_cover:false}}),{code:'AUTHOR_AUTO_POST_MANGA_PREVIEW_EMPTY'})})
test('database error is sanitized',async()=>{const run=createAuthorAutoPostMangaLoader({db:{rpc:async()=>({error:{message:'secret'}})}});await assert.rejects(run(context),{code:'AUTHOR_AUTO_POST_MANGA_DATABASE_FAILED'})})
