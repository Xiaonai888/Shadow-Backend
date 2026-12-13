import { KH_GROUP } from './khmerCaptionsV2.service.js'

const TOPICS = Object.freeze({
  gl: '🌸 GL Picks',
  bl: '💙 BL Picks',
  romance: '💕 Romance Picks',
  fantasy: '✨ Fantasy Picks',
  comedy: '😄 Comedy Picks',
  trending: '🔥 Top This Week',
  hidden: '💎 Hidden Gems',
  completed: '✅ Completed Stories',
  short: '📕 Short & Completed',
  new: '🆕 Discover New Stories',
  similar: '✨ You May Also Like',
  night: '🌙 Tonight’s Reading List',
})
const EN = {
  gl: 'Looking for your next GL story?', bl: 'In the mood for a BL story?', romance: 'Make a little time for romance.', fantasy: 'Explore a different world through these fantasy stories.', comedy: 'Take a break with these comedy picks.', trending: 'These stories have been among the most read this week.', hidden: 'Discover stories you might have missed.', completed: 'No need to wait for the next episode: these stories are complete.', short: 'Looking for a shorter, completed story?', new: 'Discover stories that have started publishing recently.', similar: 'Explore more stories in a similar genre.', night: 'Looking for something to read before bed?',
}
const EN_SHARED = ['Here are {count} stories to explore today.','Which of these would you read first?','Your next favorite might be on this list.','Save a story for your next reading break.','Explore the collection and see what catches your eye.','Have you read any of these yet?','Find something new for your reading list.','Take a moment to browse today’s selection.','Pick a story that suits your mood.','Here are a few more stories to discover.']
const TAG_LABELS = {gl:['GL','GL'],bl:['BL','BL'],romance:['ស្នេហា','Romance'],comedy:['កំប្លែង','Comedy'],fantasy:['ស្រមើស្រមៃ','Fantasy'],horror:['រន្ធត់','Horror'],mystery:['អាថ៌កំបាំង','Mystery'],drama:['មនោសញ្ចេតនា','Drama'],action:['សកម្មភាព','Action'],'school life':['ជីវិតសាលារៀន','School Life'],historical:['ប្រវត្តិសាស្ត្រ','Historical'],'happy ending':['បញ្ចប់ដោយសុភមង្គល','Happy Ending']}
export const GROUP_TOPICS = Object.freeze(Object.keys(TOPICS))
export function normalizeTag(value) { return String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/[_-]+/g,' ').replace(/\s+/g,' ') }
const ALIASES = {'girls love':'gl',"girls' love":'gl','boys love':'bl',"boys' love":'bl','ស្នេហា':'romance','កំប្លែង':'comedy','ស្រមើស្រមៃ':'fantasy','រន្ធត់':'horror','អាថ៌កំបាំង':'mystery'}
export function storyTags(story) { return [...new Set([story?.main_genre,...(Array.isArray(story?.tags)?story.tags:[])].filter(v=>typeof v==='string').map(normalizeTag).filter(Boolean).map(v=>ALIASES[v]||v))] }
export function sharedStoryTags(stories) { return stories.length ? storyTags(stories[0]).filter(tag=>Object.hasOwn(TAG_LABELS,tag)&&stories.every(s=>storyTags(s).includes(tag))) : [] }
function hash(value) { let h=2166136261; for(const ch of String(value)){h=Math.imul(h^ch.codePointAt(0),16777619)} return h>>>0 }
export function chooseGroupCaption({topic,language,stories,history=[],now=Date.now(),seed=''}) {
  if(!Object.hasOwn(TOPICS,topic)||!['km','en'].includes(language)||!Array.isArray(stories)||!stories.length) throw new TypeError('Invalid group caption input')
  const kh=language==='km'; const count=stories.length
  const variants=kh?KH_GROUP[topic]:[EN[topic],...EN_SHARED]
  const cutoff=now-7*86400000
  const used=new Set(history.filter(h=>h.language===language&&Date.parse(h.sentAt)>=cutoff).map(h=>h.captionId))
  const options=variants.map((text,index)=>({
    text,
    id: kh ? `km:${topic}:v2:${index}` : index===0 ? `en:${topic}:0` : `en:shared:${index-1}`,
  }))
  let chosen
  if(kh && topic==='night'){
    // One slot per Cambodian date. Step 37 is coprime to the 100 entries.
    // A retry uses the same line. Check reservations even on this path.
    const day=Math.floor((now+7*3600000)/86400000)
    const start=((day*37)%options.length+options.length)%options.length
    for(let i=0;i<options.length;i++){
      const option=options[(start+i)%options.length]
      if(!used.has(option.id)){chosen=option;break}
    }
  }else{
    const available=options.filter(v=>!used.has(v.id))
    if(available.length)chosen=available[hash(`${seed}:${topic}:${language}`)%available.length]
  }
  if(!chosen)return null
  const tags=sharedStoryTags(stories).filter(t=>t!==topic).slice(0,2).map(t=>TAG_LABELS[t][kh?0:1])
  const tagLine=tags.length?`${kh?'🏷️':'Shared tags:'} ${tags.join(' · ')}`:''
  return {captionId:chosen.id,heading:kh?'':TOPICS[topic],intro:chosen.text.replaceAll('{count}',String(count)),tagLine}
}
