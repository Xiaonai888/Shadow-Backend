import test from 'node:test'
import assert from 'node:assert/strict'
import {createShadowAdminChatReply} from './shadowAdminChatReply.service.js'
import {createShadowAdminChatSend} from './shadowAdminChatSend.service.js'
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const settings={mode:'full_knowledge',scope:'general',language:'km'}
const input={text:'What is Shadow?',settings,client_request_id:id}
const qa=async()=>({kind:'answer',answer:'Verified answer',source:'knowledge_exact',knowledge_version:3,test_only:true})
const sim=async()=>({test_only:true,order_created:false,payment_created:false,inventory_reserved:false,result:{intent:'question',question:'price',validation:{ready:false}}})
const engine=(qaTest=qa,simulate=sim)=>createShadowAdminChatReply({qaTest,simulate})
test('uses existing QA with requested settings',async()=>{let seen;const result=await engine(async x=>{seen=x;return qa()})(input,[]);assert.deepEqual(seen,{...settings,question:input.text});assert.equal(result.text,'Verified answer');assert.equal(result.knowledge_version,3)})
test('repeat reruns previous question against fresh knowledge',async()=>{let seen;const result=await engine(async x=>{seen=x;return {...await qa(),knowledge_version:4}})({...input,text:'repeat the last answer'},[{role:'user',text:'Previous question',scope:'general',language:'km'},{role:'assistant',text:'stale answer'}]);assert.equal(seen.question,'Previous question');assert.equal(result.knowledge_version,4)})
test('repeat cannot reuse a different scope or language',async()=>{const result=await engine(async()=>assert.fail('unexpected QA'))({...input,text:'repeat the last answer'},[{role:'user',text:'old',scope:'account',language:'km'}]);assert.equal(result.kind,'unknown')})
test('long questions are not silently truncated',async()=>{const result=await engine(async()=>assert.fail('unexpected QA'))({...input,text:'a'.repeat(241)},[]);assert.equal(result.kind,'unknown')})
test('simulation stays test only and non-teachable',async()=>{const result=await engine()({...input,settings:{...settings,mode:'preorder_simulation'}},[]);assert.equal(result.kind,'live');assert.match(result.text,/price/);await assert.rejects(engine(qa,async()=>({...await sim(),order_created:true}))({...input,settings:{...settings,mode:'preorder_simulation'}},[]),e=>e.statusCode===503)})
test('unknown and blocked are not invented answers',async()=>{for(const kind of ['unknown','blocked','live']){const result=await engine(async()=>({kind,test_only:true}))(input,[]);assert.equal(result.kind,kind);assert.ok(result.text)}})
test('send persists pair using store sequence, retries reuse saved answer',async()=>{let existing=[],calls=0;const store={context:async()=>({chat:{id},existing,messages:[],lastSeq:7}),append:async(actor,chat,raw,seq,answer)=>{assert.equal(actor,'owner');assert.equal(chat,id);assert.equal(seq,7);calls++;existing=[{role:'user',text:raw.text,scope:settings.scope,language:settings.language},{role:'assistant',text:answer.text}];return {chat:{id},messages:existing,test_only:true}}};const send=createShadowAdminChatSend({store,reply:engine()});assert.equal((await send('owner',id,input)).test_only,true);await send('owner',id,input);assert.equal(calls,1);await assert.rejects(send('owner',id,{...input,text:'different'}),e=>e.statusCode===409);await assert.rejects(send('owner',id,{...input,text:'/secret'}),e=>e.statusCode===400)})
test('parallel sends by same admin are rejected and lock released',async()=>{let release;const wait=new Promise(resolve=>release=resolve);const store={context:async()=>{await wait;return {existing:[],messages:[],lastSeq:0}},append:async()=>({test_only:true})};const send=createShadowAdminChatSend({store,reply:engine()});const pending=send('owner',id,input);await assert.rejects(send('owner',id,input),e=>e.statusCode===429);release();await pending;await send('owner',id,input)})

test('authenticated admin role is passed to reply without session or client data',async()=>{
  const history=[{role:'user',text:'Earlier message'}];let received,stored
  const store={context:async()=>({existing:[],messages:history,lastSeq:7}),append:async(actor,chat,raw,seq,answer)=>{stored={actor,chat,raw,seq,answer};return {test_only:true}}}
  const send=createShadowAdminChatSend({store,reply:async(...args)=>{received=args;return {text:'English response',language:'en',kind:'answer',source:'gemini_generated'}}})
  await send('owner',id,input,{admin_id:'owner',role:'owner',email:'private',session:'private'})
  assert.deepEqual(received,[input,history,{admin_id:'owner',role:'owner'}]);assert.equal(stored.answer.language,'en');assert.equal(stored.raw.settings.language,'km');assert.equal(stored.seq,7)
  await send('owner',id,input);assert.equal(received[2],null)
  await send('owner',id,input,{admin_id:'owner',role:'staff'});assert.equal(received[2].role,'staff')
})
test('rejects mismatched admin identity and client role spoofing before storage or model',async()=>{
  const send=createShadowAdminChatSend({store:{context:async()=>assert.fail('unexpected storage'),append:async()=>assert.fail('unexpected append')},reply:async()=>assert.fail('unexpected reply')})
  for(const actor of [{admin_id:'other',role:'owner'},{admin_id:'owner',role:'reader'},{role:'owner'}])await assert.rejects(send('owner',id,input,actor),e=>e.statusCode===403)
  await assert.rejects(send('owner',id,{...input,role:'owner'}),e=>e.statusCode===400)
})
test('saved model reply is returned on retry without invoking model again',async()=>{
  const existing=[{role:'user',text:input.text,scope:settings.scope,language:settings.language},{role:'assistant',text:'English response',language:'en',source:'gemini_generated'}]
  const send=createShadowAdminChatSend({store:{context:async()=>({chat:{id},existing}),append:async()=>assert.fail('unexpected append')},reply:async()=>assert.fail('unexpected model')})
  const result=await send('owner',id,input,{admin_id:'owner',role:'owner'});assert.equal(result.messages[1].language,'en')
})
