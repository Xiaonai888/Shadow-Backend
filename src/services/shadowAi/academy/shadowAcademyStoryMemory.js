import { ACADEMY_STORY_LIMITS, academyStoryKey, academyStoryText, validAcademyStoryId } from './shadowAcademyStoryInput.js'

const hash=/^[a-f0-9]{64}$/u
function comparable(value){return academyStoryKey(value).replace(/[\p{P}\p{Z}\s]+/gu,'')}
function hasCopiedRun(summary,description){
 const s=[...comparable(summary)],d=comparable(description)
 if(!s.length||!d)return true
 if(d.includes(s.join('')))return true
 const width=45
 for(let i=0;i+width<=s.length;i++)if(d.includes(s.slice(i,i+width).join('')))return true
 return false
}
export function validateAcademyStoryMemory(row,story){
 if(!row||!story||!validAcademyStoryId(row.story_id)||row.story_id.toLowerCase()!==story.id||!hash.test(story.source_version)||row.source_version!==story.source_version||row.status!=='approved'||row.reviewed_for_reader!==true||row.spoiler_free!==true||row.source_kind!=='public_description'||row.language!==story.language||!story.description)return null
 const summary=academyStoryText(row.summary,ACADEMY_STORY_LIMITS.summaryChars)
 if(!summary||hasCopiedRun(summary,story.description))return null
 return Object.freeze({story_id:story.id,source_version:story.source_version,language:story.language,summary,source_kind:'public_description'})
}
export function createShadowAcademyStoryMemory({readApproved}={}){
 if(typeof readApproved!=='function')throw new TypeError('Approved story memory reader required')
 return Object.freeze({async read(story){
  if(!story||!validAcademyStoryId(story.id)||!hash.test(story.source_version)||!story.description)return null
  const row=await readApproved({storyId:story.id,sourceVersion:story.source_version})
  return validateAcademyStoryMemory(row,story)
 }})
}
