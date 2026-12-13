import test from 'node:test'
import assert from 'node:assert/strict'
import { KH_GROUP, KH_SOLO } from '../src/services/telegramPromotion/khmerCaptionsV2.service.js'
import { GROUP_TOPICS, chooseGroupCaption } from '../src/services/telegramPromotion/captionLibraryV2.service.js'
import { buildGroupPromotionMessage } from '../src/services/telegramPromotion/groupMessageV2.service.js'
import { buildStoryPromotionV2 } from '../src/services/telegramPromotion/messageV2.service.js'
import { sendPromotionV2 } from '../src/services/telegramPromotion/telegramV2.service.js'

const now = Date.parse('2026-12-13T21:00:00+07:00')
const day = 86400000
const candidates = Array.from({length:5}, (_,i) => ({
  story: {
    id:String(i), title:'🌙 រឿង '+i+' & <3', story_language:'km', story_status:'Completed',
    status:'published', author_id:'a'+i, cover_url:'https://example.org/'+i+'.jpg',
    tags:['GL','romance'], total_views:10,
  },
  episode: {id:'e'+i, story_id:String(i), status:'published', published_at:'2026-12-10T00:00:00Z'},
  publishedEpisodeCount:6,
}))
const base = {now, language:'km', topic:'night', stories:candidates.slice(0,3).map(c=>c.story)}
const pick = opts => chooseGroupCaption({...base,...opts})

test('Khmer copy covers every topic and fits even with five full titles', () => {
  assert.deepEqual(Object.keys(KH_GROUP).sort(), [...GROUP_TOPICS].sort())
  const lines = [...Object.values(KH_GROUP).flat(), ...Object.values(KH_SOLO).flat()]
  assert.equal(lines.length, 226)
  assert.equal(new Set(lines).size, lines.length)
  for(const line of lines){
    assert.match(line, /[ក-អ]/u)
    assert.doesNotMatch(line, /[\r\n{}\uFFFD\u0E00-\u0E7F]|រឿងណែនាំមុនចូលគេង/u)
    assert.ok(line.length+5*106+100<1000)
  }
})

test('100 nights cycle by Cambodian date, independent of process state and retry seed', () => {
  const nights = Array.from({length:200}, (_,i) => pick({now:now+i*day,seed:String(i)}).intro)
  assert.equal(new Set(nights.slice(0,100)).size,100)
  assert.deepEqual(nights.slice(100),nights.slice(0,100))
  assert.equal(pick({now:now+3*3600000-1,seed:'retry'}).intro,nights[0])
  assert.equal(pick({now:now+3*3600000}).intro,nights[1])
})

test('reserved copies are excluded and exhausted topics return null', () => {
  for(const topic of GROUP_TOPICS){
    const history=[]
    for(let i=0;i<KH_GROUP[topic].length;i++){
      const copy=pick({topic,history})
      assert.equal(copy.heading,'')
      assert.ok(KH_GROUP[topic].includes(copy.intro))
      assert.ok(!history.some(h=>h.captionId===copy.captionId))
      history.push({language:'km',captionId:copy.captionId,sentAt:new Date(now).toISOString()})
    }
    assert.equal(pick({topic,history}),null)
    assert.ok(pick({topic,history,now:now+8*day}))
  }
})

test('Telegram album carries one natural opener, no empty bold range and intact UTF-16 links',async()=>{
  for(const count of [3,4,5]){
    const topic=count===3?'night':'gl'
    const rows=candidates.slice(0,count)
    const message=buildGroupPromotionMessage({candidates:rows,language:'km',topic,now})
    const fetchImpl=async (_,request)=>{
      const {media}=JSON.parse(request.body)
      const {caption,caption_entities:links}=media[0]
      assert.ok(KH_GROUP[topic].includes(caption.split('\n')[0]))
      assert.ok(caption.includes('\n\n01. '))
      assert.equal(links.length,count)
      for(const [i,entity] of links.entries()){
        assert.equal(entity.type,'text_link')
        assert.equal(caption.slice(entity.offset,entity.offset+entity.length),rows[i].story.title)
        assert.ok(entity.url.endsWith('/story/'+i))
        if(i)assert.equal(media[i].caption,undefined)
      }
      return {ok:true,json:async()=>({ok:true,result:rows.map((_,i)=>({message_id:i+1,media_group_id:'group',chat:{id:-100111}}))})}
    }
    const result=await sendPromotionV2({token:'1:mock',chatId:'-100111',message,fetchImpl})
    assert.equal(result.messageIds.length,count)
  }
})

test('English albums retain the heading and original caption IDs',()=>{
  const rows=candidates.slice(0,3).map(c=>({...c,story:{...c.story,story_language:'en'}}))
  const m=buildGroupPromotionMessage({candidates:rows,language:'en',topic:'night',now})
  assert.match(m.captionId,/^en:(night:0|shared:\d+)$/)
  assert.equal(m.media[0].caption_entities[0].type,'bold')
  assert.ok(m.media[0].caption.startsWith('🌙 Tonight’s Reading List\n\n'))
})

test('solo openers retain titles and four buttons while updates retain their stable header',()=>{
  for(const [topic,lines] of Object.entries(KH_SOLO)){
    const seen=new Set()
    for(const c of candidates){
      const m=buildStoryPromotionV2({...c,language:'km',postType:'solo',topic})
      seen.add(m.caption.split(' · ')[0])
      const e=m.caption_entities[0]
      assert.equal(m.caption.slice(e.offset,e.offset+e.length),c.story.title)
      assert.equal(m.reply_markup.inline_keyboard.flat().length,4)
    }
    assert.deepEqual(seen,new Set(lines))
  }
  assert.ok(buildStoryPromotionV2({...candidates[0],language:'km'}).caption.startsWith('🔔 Update Today · Novel'))
})
