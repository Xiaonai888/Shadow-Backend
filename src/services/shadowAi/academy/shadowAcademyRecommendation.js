import { ACADEMY_STORY_LIMITS, academyStoryKey, academyStoryText, normalizeAcademyPublicStory } from './shadowAcademyStoryInput.js'

export function normalizeAcademyStoryPreferences(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new TypeError('Invalid story preferences')
 const {language,genre=null,type=null,short=false,completed=false,free=false,maxEpisodes=ACADEMY_STORY_LIMITS.shortEpisodes,limit=3}=input
 if(!academyStoryText(language,40)||(genre!==null&&!academyStoryText(genre,100))||(type!==null&&!['novel','manga','chat_story'].includes(type))||![short,completed,free].every(v=>typeof v==='boolean')||!Number.isSafeInteger(maxEpisodes)||maxEpisodes<1||maxEpisodes>100||!Number.isSafeInteger(limit)||limit<1||limit>ACADEMY_STORY_LIMITS.results)throw new TypeError('Invalid story preferences')
 return Object.freeze({language:academyStoryText(language,40),genre:genre===null?null:academyStoryText(genre,100),type,short,completed,free,maxEpisodes,limit})
}
export function recommendAcademyStories(rows,preferences){
 const p=normalizeAcademyStoryPreferences(preferences)
 if(!Array.isArray(rows)||rows.length>ACADEMY_STORY_LIMITS.candidates)throw new TypeError('Invalid story candidates')
 const seen=new Set(),results=[]
 for(const raw of rows){
  const s=normalizeAcademyPublicStory(raw)
  if(!s||seen.has(s.id)||academyStoryKey(s.language)!==academyStoryKey(p.language)||(p.type&&s.type!==p.type)||(p.completed&&!s.completed)||(p.free&&!s.fully_free)||(p.short&&s.episodes>p.maxEpisodes))continue
  const match=p.genre&&[s.genre,...s.tags,...s.groups].some(g=>academyStoryKey(g)===academyStoryKey(p.genre))
  if(p.genre&&!match)continue
  seen.add(s.id)
  const reasons=['language',...(p.genre?['genre']:[]),...(p.type?['type']:[]),...(p.short?['short']:[]),...(p.completed?['completed']:[]),...(p.free?['fully_free']:[])]
  results.push({story_id:s.id,title:s.title,language:s.language,story_type:s.type,genre:s.genre,total_episodes:s.episodes,completed:s.completed,fully_free:s.fully_free,reasons})
  if(results.length===p.limit)break
 }
 return results
}
