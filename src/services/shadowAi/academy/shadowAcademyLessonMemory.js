import { getAcademyObjective } from './shadowAcademyCurriculum.js'

const fields=['objective_id','intent','decision_rules','response_patterns','common_mistakes','restrictions','practice']
const unsafe=/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u
const invalid=()=>new TypeError('Invalid Academy lesson')
function shape(value,keys){return value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k))}
function clean(value,max){
  if(typeof value!=='string'||unsafe.test(value)||Buffer.byteLength(value,'utf8')>max*4)throw invalid()
  const text=value.normalize('NFC').trim()
  if(!text||[...text].length>max)throw invalid()
  return text
}
function list(value,maxItems,maxChars){
  if(!Array.isArray(value)||value.length<1||value.length>maxItems)throw invalid()
  const result=value.map(x=>clean(x,maxChars))
  if(new Set(result.map(x=>x.toLowerCase())).size!==result.length)throw invalid()
  return result
}
export function normalizeAcademyLesson(value){
  if(!shape(value,fields)||!getAcademyObjective(value.objective_id)||!shape(value.practice,['question','expected_behaviors']))throw invalid()
  const lesson={objective_id:value.objective_id,intent:clean(value.intent,300),decision_rules:list(value.decision_rules,6,300),response_patterns:list(value.response_patterns,4,500),common_mistakes:list(value.common_mistakes,4,250),restrictions:list(value.restrictions,4,250),practice:{question:clean(value.practice.question,400),expected_behaviors:list(value.practice.expected_behaviors,5,250)}}
  if(Buffer.byteLength(JSON.stringify(lesson),'utf8')>18000)throw invalid()
  return lesson
}
export function normalizeAcademyLessonBatch(values,objectiveIds){
  if(!Array.isArray(values)||values.length>10||!Array.isArray(objectiveIds)||objectiveIds.length<1||objectiveIds.length>10||new Set(objectiveIds).size!==objectiveIds.length||!objectiveIds.every(id=>getAcademyObjective(id)))throw invalid()
  const allowed=new Set(objectiveIds),seen=new Set(),lessons=[]
  for(const value of values){
    const lesson=normalizeAcademyLesson(value)
    if(!allowed.has(lesson.objective_id)||seen.has(lesson.objective_id))throw invalid()
    seen.add(lesson.objective_id);lessons.push(lesson)
  }
  return lessons
}
