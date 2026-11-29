import { normalizeAcademyLesson } from './shadowAcademyLessonMemory.js'
import { generateAcademyQuestion, academyQuestionKey } from './shadowAcademyQuestionGenerator.js'

const invalid=()=>new TypeError('Invalid Academy verification batch')
export function verifyAcademyTeacherLessons(values,objectiveIds){
  if(!Array.isArray(values)||values.length>10||!Array.isArray(objectiveIds)||objectiveIds.length<1||objectiveIds.length>10||new Set(objectiveIds).size!==objectiveIds.length)throw invalid()
  const expected=new Map(objectiveIds.map(id=>[id,generateAcademyQuestion(id)])),counts=new Map()
  for(const value of values)if(expected.has(value?.objective_id))counts.set(value.objective_id,(counts.get(value.objective_id)??0)+1)
  const accepted=new Map(),rejected=new Map()
  for(const value of values){
    const id=value?.objective_id
    if(!expected.has(id))continue
    if(counts.get(id)!==1){rejected.set(id,'duplicate_objective');continue}
    try{
      const lesson=normalizeAcademyLesson(value)
      if(new Set(lesson.response_patterns.map(academyQuestionKey)).size<2){rejected.set(id,'insufficient_response_variation');continue}
      if(academyQuestionKey(lesson.practice.question)===expected.get(id).question_key){rejected.set(id,'repeated_training_question');continue}
      accepted.set(id,lesson)
    }catch{rejected.set(id,'invalid_lesson')}
  }
  return {lessons:objectiveIds.filter(id=>accepted.has(id)).map(id=>accepted.get(id)),rejected:objectiveIds.filter(id=>!accepted.has(id)).map(id=>({objective_id:id,reason:rejected.get(id)??'missing_lesson'})),verification:'structural_only',requires_admin_approval:true,knowledge_published:false}
}
