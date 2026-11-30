const FORMATS=Object.freeze(['novel','chat_story','manga'])
export function promotionStoryFormat(story){
  const type=String(story?.story_type||'novel').trim().toLowerCase()
  if(['short','short_story','short_novel'].includes(type))return 'novel'
  return FORMATS.includes(type)?type:null
}
export function promotionActiveDays(story){return promotionStoryFormat(story)==='manga'?90:30}
export function promotionFormatPreference(slotKey){
  const match=/^(\d{4}-\d{2}-\d{2})T(11|18|21):00$/.exec(String(slotKey||''))
  if(!match)return null
  const date=Date.parse(`${match[1]}T00:00:00Z`)
  if(!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==match[1])return null
  const weekday=new Date(date).getUTCDay()
  if(weekday===0||match[2]==='21')return null
  const rotation=['novel','manga','chat_story']
  const index=(weekday-1)%3
  return match[2]==='11'?rotation[index]:rotation[(index+2)%3]
}
export function promotionFormatPriority(candidates,preferredType){
  if(!FORMATS.includes(preferredType))return [...candidates]
  return [...candidates.filter(c=>promotionStoryFormat(c.story)===preferredType),...candidates.filter(c=>promotionStoryFormat(c.story)!==preferredType)]
}
export function pickPromotionCandidate(list,selected,authors,{mix=false,pool=list}={}){
  const available=list.filter(c=>!selected.includes(c))
  if(mix){
    const formats=new Set(selected.map(c=>promotionStoryFormat(c.story)).filter(Boolean))
    const unused=c=>{const f=promotionStoryFormat(c.story);return f&&!formats.has(f)}
    const newType=available.filter(unused)
    const elsewhere=pool.filter(c=>!selected.includes(c)&&unused(c))
    const diverse=newType.length?newType:elsewhere
    if(diverse.length)return diverse.find(c=>!authors.has(c.story.author_id))||diverse[0]
  }
  return available.find(c=>!authors.has(c.story.author_id))||available[0]
}
