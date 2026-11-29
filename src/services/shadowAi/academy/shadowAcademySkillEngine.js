import { normalizeAcademyLesson } from './shadowAcademyLessonMemory.js'
import { understandAcademyMessage } from './shadowAcademyUnderstanding.js'
import { composeAcademyAdaptiveReply } from './shadowAcademyAdaptiveReplyComposer.js'

const allowed=Object.freeze({'communication.natural_reply':'greeting','communication.adaptive_tone':'greeting'})
const languages=new Set(['km','en','zh','ko','ja'])
const unsafe=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const invalid=()=>new TypeError('Invalid approved Academy skill profile')
export function compileAcademySkillProfiles(rows=[]){
 if(!Array.isArray(rows)||rows.length>10)throw invalid()
 const profiles=new Map()
 for(const row of rows){
  if(!row||row.status!=='approved'||row.reviewed_for_reader!==true||!Number.isSafeInteger(row.version)||row.version<1||!languages.has(row.language)||!Object.hasOwn(allowed,row.objective_id)||allowed[row.objective_id]!==row.intent)throw invalid()
  const lesson=normalizeAcademyLesson(row.lesson)
  if(lesson.objective_id!==row.objective_id||!Array.isArray(row.patterns)||row.patterns.length<2||row.patterns.length>4)throw invalid()
  const patterns=row.patterns.map(p=>{
   if(typeof p!=='string'||unsafe.test(p)||Buffer.byteLength(p,'utf8')>800||[...p.trim()].length<1||[...p.trim()].length>200||/https?:\/\/|www\.|[<>]|\{\{|\$\{/iu.test(p))throw invalid()
   return p.normalize('NFC').trim()
  })
  if(new Set(patterns.map(p=>p.toLowerCase())).size!==patterns.length)throw invalid()
  const key=`${row.language}:${row.intent}`
  if(profiles.has(key))throw invalid()
  profiles.set(key,Object.freeze({objective_id:row.objective_id,version:row.version,intent:row.intent,language:row.language,patterns:Object.freeze(patterns)}))
 }
 return Object.freeze({get:(language,intent)=>profiles.get(`${language}:${intent}`)??null})
}
export function createShadowAcademySkillEngine({approvedProfiles=[]}={}){
 const profiles=compileAcademySkillProfiles(approvedProfiles)
 return Object.freeze({respond({message,language='km',variant=0}={}){
  const understanding=understandAcademyMessage({message,language})
  const reply=composeAcademyAdaptiveReply({understanding,variant,skillProfile:profiles.get(language,understanding.intent)})
  return {scope:'general_intelligence',understanding,...reply,external_requests:0,reader_fallback_enabled:false}
 }})
}
