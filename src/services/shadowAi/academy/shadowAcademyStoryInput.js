import { createHash } from 'node:crypto'

export const ACADEMY_STORY_LIMITS=Object.freeze({candidates:50,results:5,shortEpisodes:20,summaryChars:600})
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
const unsafe=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
export const validAcademyStoryId=v=>typeof v==='string'&&uuid.test(v)
export function academyStoryText(value,max){
 if(typeof value!=='string'||Buffer.byteLength(value,'utf8')>max*4||unsafe.test(value))return null
 const text=value.normalize('NFC').trim()
 return text&&[...text].length<=max?text:null
}
export function academyStoryKey(value){return typeof value==='string'?value.normalize('NFKC').trim().replace(/^#+/u,'').replace(/\s+/gu,' ').toLowerCase():''}
const integer=v=>Number.isSafeInteger(v)&&v>=0&&v<=1000000
export function normalizeAcademyPublicStory(row){
 if(!row||!validAcademyStoryId(row.id)||row.status!=='published'||row.is_adult!==false||row.is_shadow_exclusive!==false||row.reader_visible!==true||!integer(row.total_episodes)||row.total_episodes<1)return null
 const title=academyStoryText(row.title,300),language=academyStoryText(row.story_language,40),genre=academyStoryText(row.main_genre,100)
 const updated=typeof row.updated_at==='string'&&row.updated_at.length<=40?Date.parse(row.updated_at):NaN
 if(!title||!language||!Number.isFinite(updated)||!['novel','manga','chat_story'].includes(row.story_type))return null
 const description=academyStoryText(row.description,12000)
 const tags=Array.isArray(row.tags)&&row.tags.length<=50?row.tags.map(v=>academyStoryText(v,100)).filter(Boolean):[]
 const groups=Array.isArray(row.relationship_groups)&&row.relationship_groups.length<=20?row.relationship_groups.map(v=>academyStoryText(v,100)).filter(Boolean):[]
 const version=createHash('sha256').update(JSON.stringify([row.id.toLowerCase(),new Date(updated).toISOString(),description])).digest('hex')
 return Object.freeze({id:row.id.toLowerCase(),title,language,type:row.story_type,genre,tags:Object.freeze(tags),groups:Object.freeze(groups),completed:academyStoryKey(row.story_status)==='completed',episodes:row.total_episodes,fully_free:row.fully_free_verified===true,description,source_version:version})
}
