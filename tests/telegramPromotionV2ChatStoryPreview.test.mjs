import test from 'node:test'
import assert from 'node:assert/strict'
import {chatStoryPreviewLines,extractChatStoryPreview} from '../src/services/telegramPromotion/chatStoryPreview.service.js'
import {buildStoryPromotionV2} from '../src/services/telegramPromotion/messageV2.service.js'
const chat=(i,text='តើឯងសុខសប្បាយជាទេ?')=>({type:'chat',character_id:i%2?'a':'b',text,sort_order:i})
const fixture=messages=>({format:'shadow_chat_story_v1',characters:[{id:'a',nickname:'សុខ',avatar_url:'https://example.com/private.jpg'},{id:'b',nickname:'សៅ'}],messages})
const many=fixture(Array.from({length:100},(_,i)=>chat(i)))
const story={id:'s',title:'Test',story_language:'Khmer',story_type:'chat_story',cover_url:'https://example.com/cover.jpg'}
const episode={id:'e',story_id:'s',title:'P1'}
test('reader order, dialogue names, aside and ignored types',()=>{
  const messages=[chat(2,'Hello'),{type:'aside',text:'They walk.',sort_order:3},chat(1,'Hi'),...['notification','image','sticker','audio','voice','author_note'].map(type=>({type,text:'OMIT',character_id:'a',sort_order:0}))]
  assert.deepEqual(chatStoryPreviewLines(JSON.stringify(fixture(messages))),[{prefix:'សុខ ៖ ',body:'Hi'},{prefix:'សៅ ៖ ',body:'Hello'},{prefix:'',body:'They walk.'}])
})
test('malformed JSON and unknown format never leak',()=>{for(const value of ['{broken','ordinary text',{format:'other',messages:[chat(1)]},null])assert.equal(extractChatStoryPreview(value),'')})
test('counts only valid dialogue and aside, never more than 30 percent or 15 lines',()=>{
  for(const n of [4,20,40,50,100]){
    const rows=Array.from({length:n},(_,i)=>chat(i,'Hello'))
    const data=fixture([...rows,...Array.from({length:50},()=>({type:'notification',text:'ignore'}))])
    const result=extractChatStoryPreview(data)
    assert.equal(result.split('\n').length,Math.min(15,Math.floor(n*.3)))
    const total=chatStoryPreviewLines(data).map(x=>x.prefix+x.body).join('\n').length
    assert.ok(result.slice(0,-3).length<=Math.floor(total*.3))
  }
})
test('long first dialogue is truncated without broken emoji and honors caption budget',()=>{
  const data=fixture([chat(1,'😀'.repeat(200)),chat(2),chat(3),chat(4)])
  const result=extractChatStoryPreview(data,{budget:40})
  assert.ok(result.startsWith('សុខ ៖ '));assert.ok(result.length<=40);assert.ok(!/\p{Surrogate}/u.test(result))
})
test('prefers complete messages when another does not fit',()=>{
  const data=fixture([chat(1,'Hi'),chat(2,'x'.repeat(100)),...Array.from({length:18},(_,i)=>chat(i+3,'hello'))])
  assert.equal(extractChatStoryPreview(data,{budget:30}),'សុខ ៖ Hi...')
})
test('V2 update and solo use text preview and keep link styles',()=>{
  for(const postType of ['update','solo']){
    const payload=buildStoryPromotionV2({story,episode,language:'km',postType,content:JSON.stringify(many)})
    assert.ok(payload.caption.includes('សៅ ៖ '));assert.ok(!payload.caption.includes('shadow_chat_story_v1'));assert.ok(!payload.caption.includes('avatar_url'))
    assert.equal(payload.caption_entities.filter(e=>e.type==='text_link').length,postType==='update'?4:0)
    assert.equal(payload.reply_markup.inline_keyboard.flat().length,postType==='solo'?4:0)
    for(const e of payload.caption_entities)assert.ok(e.offset+e.length<=payload.caption.length)
  }
})
test('malformed Chat Story retains header and links, no raw text',()=>{
  const payload=buildStoryPromotionV2({story,episode,language:'km',content:'{"format":"shadow_chat_story_v1" BROKEN'})
  assert.ok(!payload.caption.includes('BROKEN'));assert.equal(payload.caption_entities.filter(e=>e.type==='text_link').length,4)
})
test('adult episode remains restricted',()=>{
  const payload=buildStoryPromotionV2({story,episode:{...episode,is_adult:true},language:'km',content:many,safeCoverUrl:'https://example.com/safe.jpg'})
  assert.ok(!payload.caption.includes('សៅ ៖ '));assert.equal(payload.photo,'https://example.com/safe.jpg')
})
