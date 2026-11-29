import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowAcademyStoryProvider } from './shadowAcademyStoryProvider.service.js'
import { createShadowAcademyDocumentUpload } from './shadowAcademyDocumentUpload.service.js'
import { createShadowAcademyBackend } from './shadowAcademyBackend.service.js'

const id='12345678-1234-1234-1234-123456789abc',other='12345678-1234-1234-1234-123456789abd'
const story={id,title:'Test story',story_language:'Khmer',story_type:'novel',main_genre:'Romance',tags:[],relationship_groups:[],story_status:'Completed',total_episodes:10,status:'published',is_adult:false,is_shadow_exclusive:false,updated_at:'2026-11-29T00:00:00Z',description:'Original public description'}
function fake({rows=[story],single=story,freeRows=[],error=null}={}){
 const calls=[]
 const db={from(name){calls.push(['from',name]);let one=false;const q={};for(const method of ['select','eq','is','or','gt','in','ilike','lte','order','limit'])q[method]=(...args)=>{calls.push([method,...args]);return q};q.maybeSingle=()=>{one=true;return q};q.abortSignal=async()=>({data:one?single:rows,error});return q},rpc(name,args){calls.push(['rpc',name,args]);return {abortSignal:async()=>({data:freeRows,error})}}}
 return {db,calls}
}
const pref={language:'Khmer',short:true,completed:true}
test('story provider reuses visible story view, bounded query and strict metadata allowlist',async()=>{
 const {db,calls}=fake({rows:[{...story,private_content:'secret'}]});const p=createShadowAcademyStoryProvider({db});const rows=await p.listVisibleStories({preferences:pref,limit:5});assert.equal(rows.length,1);assert.equal(rows[0].fully_free_verified,false);assert.equal(rows[0].reader_visible,true);assert.equal(rows[0].private_content,undefined);assert.equal(rows[0].description,undefined);assert.deepEqual(calls[0],['from','shadow_reader_visible_stories_v1']);assert.ok(calls.some(x=>x[0]==='limit'&&x[1]===5));assert.ok(calls.some(x=>x[0]==='lte'&&x[2]===20));assert.ok(!calls.find(x=>x[0]==='select')[1].includes('description'))
})
test('adult, exclusive and unpublished results fail closed; null legacy flags follow current visibility rules',async()=>{
 const {db}=fake({rows:[{...story,is_adult:true},{...story,is_shadow_exclusive:true},{...story,status:'draft'},{...story,is_adult:null,is_shadow_exclusive:null}]});const rows=await createShadowAcademyStoryProvider({db}).listVisibleStories({preferences:pref});assert.equal(rows.length,1);assert.equal(rows[0].is_adult,false)
})
test('free recommendation uses verified quick genre RPC, never assumes story access type',async()=>{
 const {db,calls}=fake({rows:[story,{...story,id:other}],freeRows:[{story_id:id,is_fully_free:true},{story_id:other,is_fully_free:false}]});const rows=await createShadowAcademyStoryProvider({db}).listVisibleStories({preferences:{...pref,free:true}});assert.equal(rows.length,1);assert.equal(rows[0].id,id);assert.equal(rows[0].fully_free_verified,true);assert.equal(calls[0][1],'get_genre_quick_story_ids_v1');assert.equal(calls[0][2].p_can_view_adult,false);assert.ok(calls.some(x=>x[0]==='in'&&x[2].length===1))
})
test('no verified free candidates does not run another query',async()=>{
 const {db,calls}=fake();assert.deepEqual(await createShadowAcademyStoryProvider({db}).listVisibleStories({preferences:{...pref,free:true}}),[]);assert.equal(calls.length,1)
})
test('read current visible story includes public description only; missing or restricted returns null',async()=>{
 let f=fake({single:{...story,episode_body:'secret'}});let p=createShadowAcademyStoryProvider({db:f.db});let row=await p.readVisibleStory({storyId:id});assert.equal(row.description,story.description);assert.equal(row.episode_body,undefined);assert.ok(f.calls.some(x=>x[0]==='eq'&&x[1]==='id'&&x[2]===id));for(const single of [null,{...story,is_adult:true},{...story,is_shadow_exclusive:true}]){f=fake({single});p=createShadowAcademyStoryProvider({db:f.db});assert.equal(await p.readVisibleStory({storyId:id}),null)}
})
test('provider rejects invalid ID, excess results and database failure',async()=>{
 let p=createShadowAcademyStoryProvider({db:fake({error:{code:'x'}}).db});await assert.rejects(p.readVisibleStory({storyId:id}),{statusCode:503});await assert.rejects(p.readVisibleStory({storyId:'bad'}),{statusCode:400});p=createShadowAcademyStoryProvider({db:fake({rows:[story,story]}).db});await assert.rejects(p.listVisibleStories({preferences:pref,limit:1}),{statusCode:503})
})
const file={filename:'guide.txt',mime:'text/plain',buffer:Buffer.from('Public guide text.'),title:'Guide',category:'platform',language:'en'}
test('document preview is read-only and save uses the verified admin identity and expected version',async()=>{
 const calls=[];const docs=createShadowAcademyDocumentUpload({knowledgeStore:{create:async(...args)=>{calls.push(args);return {version:1}},replace:async(...args)=>{calls.push(args);return {version:2}}}});const source=await docs.preview(file);assert.equal(source.text,'Public guide text.');assert.equal(calls.length,0);assert.deepEqual(docs.status().formats,['txt']);await docs.save('owner',{file});assert.deepEqual(calls[0],['owner',source]);await docs.save('owner',{file,id,expectedVersion:1});assert.deepEqual(calls[1],['owner',id,1,source]);await assert.rejects(docs.save('owner',{file,id,expectedVersion:0}),{statusCode:400})
})
test('unconfigured DOCX and PDF fail closed, injected parser is explicitly advertised',async()=>{
 const knowledgeStore={create:async()=>assert.fail(),replace:async()=>assert.fail()};const docs=createShadowAcademyDocumentUpload({knowledgeStore});const docx={...file,filename:'guide.docx',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from([80,75,3,4])};await assert.rejects(docs.preview(docx),{statusCode:415});const enabled=createShadowAcademyDocumentUpload({knowledgeStore,extractDocx:async()=> 'Verified parser output'});assert.deepEqual(enabled.status().formats,['txt','docx']);assert.equal((await enabled.preview(docx)).text,'Verified parser output')
})
test('document extraction concurrency is bounded and releases after failure',async()=>{
 let release;const docs=createShadowAcademyDocumentUpload({knowledgeStore:{create:async()=>{},replace:async()=>{}},extractDocx:()=>new Promise(r=>{release=r})});const docx={...file,filename:'guide.docx',mime:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:Buffer.from([80,75,3,4])};const first=docs.preview(docx);await assert.rejects(docs.preview(file),{statusCode:429});release('');await assert.rejects(first,{statusCode:422});assert.equal((await docs.preview(file)).text,file.buffer.toString())
})
test('backend factory initializes without database, external request, or scheduler start',async()=>{
 let starts=0,stops=0;const db={from:()=>assert.fail(),rpc:()=>assert.fail()};const service=createShadowAcademyBackend({db,env:{},fetchImpl:()=>assert.fail(),createScheduler:()=>({start:()=>++starts,stop:()=>++stops})});assert.equal(starts,0);assert.equal(service.schedulerStatus().enabled,false);assert.equal(service.management.curriculum().objectives.length,42);assert.equal(service.documents.status().formats[0],'txt');assert.equal((await service.runtime.respond({message:'hello',language:'en'})).kind,'greeting');assert.equal(service.start(),1);assert.equal(service.stop(),1)
})
