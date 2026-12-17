import test from 'node:test'
import assert from 'node:assert/strict'
import {createSellerPicker} from '../services/sellerPicker.service.js'
import {registerSellerRuntimeExtensions} from '../routes/sellerRuntimeExtensions.routes.js'

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const user=id(1),store=id(2),story=id(3)
const row={storyId:story,title:'Book',authorName:'Page',storyType:'novel',totalEpisodes:10,coverUrl:'https://example.org/image',pdf:false}
const setup=(custom={})=>{
 const calls=[]
 const db={async rpc(name,args){
  calls.push({name,args})
  if(name==='shadow_seller_weekly_ids_v1')return {data:[story]}
  if(name==='shadow_seller_add_books_v1')return {data:{added:args.p_ids.length,count:args.p_ids.length}}
  return {data:{items:[row],count:0,hasNext:false},...custom}
 }}
 return {db,calls,picker:createSellerPicker(db,{env:{}})}
}
test('shared Monday pool, per-store reads, Cambodia week rollover',async()=>{
 const {db,calls}=setup()
 let now=Date.parse('2026-12-20T16:59:00Z')
 const picker=createSellerPicker(db,{now:()=>now,env:{}})
 await Promise.all([picker.read(user,store,{mode:'discover'}),picker.read(id(6),id(7),{mode:'weekly'})])
 assert.equal(calls.length,3)
 assert.equal(calls[0].name,'shadow_seller_weekly_ids_v1')
 assert.deepEqual(new Set(calls.slice(1).map(c=>c.args.p_user)),new Set([user,id(6)]))
 now+=60000
 await picker.read(user,store,{mode:'discover'})
 assert.equal(calls.length,5)
})
test('search sends ID or literal term to fixed RPC, no user supplied ID override',async()=>{
 const {picker,calls}=setup()
 await picker.read(user,store,{mode:'search',keyword:'  ស្នេហា  ',kind:'chat_story'})
 await picker.read(user,store,{mode:'search',storyId:story})
 assert.equal(calls[0].args.p_keyword,'ស្នេហា')
 assert.equal(calls[1].args.p_story,story)
 assert.equal(calls[0].args.p_kind,'chat_story')
 assert.ok(calls.every(x=>x.name==='shadow_seller_picker_v1'&&x.args.p_user===user&&x.args.p_pdf===false))
})
test('reject empty and conflicting searches, wrong type, page, mode and malformed IDs',async()=>{
 const {picker,calls}=setup()
 for(const query of [{mode:'search'},{mode:'search',storyId:story,keyword:'title'},{mode:'weekly',kind:'physical'},{mode:'discover',page:2},{mode:'weekly',page:0},{mode:'search',storyId:'bad'},{mode:'search',keyword:'a'.repeat(121)},{mode:'x'}])await assert.rejects(picker.read(user,store,query))
 assert.equal(calls.length,0)
})
test('response projection excludes internal fields; unsafe cover and disabled PDF unavailable',async()=>{
 const {picker}=setup({data:{items:[{...row,privateId:5,pdf:true,coverUrl:'data:text/html,hi'}],count:1,hasNext:false}})
 const {items:[book]}=await picker.read(user,store,{mode:'new'})
 assert.equal(book.pdf,false);assert.equal(book.privateId,undefined);assert.equal(book.coverUrl,null)
})
test('one insert-only RPC for bulk selection',async()=>{
 const {picker,calls}=setup()
 assert.deepEqual(await picker.add(user,store,[story,id(4)]),{count:2,added:2})
 assert.equal(calls.length,1)
 assert.deepEqual(calls[0],{name:'shadow_seller_add_books_v1',args:{p_user:user,p_store:store,p_ids:[story,id(4)],p_pdf:false}})
})
test('reject duplicate, empty, malformed and oversized batches before RPC',async()=>{
 const {picker,calls}=setup()
 for(const ids of [[],[story,story],['x'],null,Array.from({length:101},(_,n)=>id(n))])await assert.rejects(picker.add(user,store,ids))
 assert.equal(calls.length,0)
})
test('do not leak database errors or accept oversized results',async()=>{
 for(const custom of [{error:{message:'private text'}},{data:{items:Array(7).fill(row),count:1,hasNext:false}}]){
  const {picker}=setup(custom)
  await assert.rejects(picker.read(user,store,{mode:'discover'}),e=>e.status===503&&!e.message.includes('private'))
 }
})
test('route keeps authenticated actor, read limit, write limit and origin guard',async()=>{
 const {db,calls}=setup()
 const routes={},auth=()=>{},guard=()=>{},read=()=>{},write=()=>{}
 registerSellerRuntimeExtensions({get:(path,...args)=>{routes.read=args},put:(path,...args)=>{routes.write=args}},
 {db,requireUser:auth,writeGuard:guard,readerLimit:read,readerWriteLimit:write,storyReady:true})
 assert.deepEqual(routes.read.slice(1,3),[auth,read])
 assert.deepEqual(routes.write.slice(0,3),[guard,auth,write])
 const req={user:{type:'reader',user_id:user},params:{storeId:store}}
 const res={status(n){this.code=n;return this},json(data){this.data=data}}
 await routes.read.at(-1)({...req,query:{mode:'new',user:id(5)}},res);assert.equal(res.code,400)
 await routes.write.at(-1)({...req,body:{storyIds:[story],storyId:story}},res);assert.equal(res.code,400)
 await routes.write.at(-1)({...req,user:null,body:{storyIds:[story]}},res);assert.equal(res.code,401)
 assert.equal(calls.length,0)
 await routes.read.at(-1)({...req,query:{mode:'new'}},res);assert.equal(res.code,200)
 await routes.write.at(-1)({...req,body:{storyIds:[story]}},res);assert.equal(res.code,200)
 assert.ok(calls.every(c=>c.args.p_user===user))
})
