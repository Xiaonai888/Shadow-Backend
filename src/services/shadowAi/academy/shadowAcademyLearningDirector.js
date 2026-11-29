import { ACADEMY_CURRICULUM } from './shadowAcademyCurriculum.js'
import { ACADEMY_QUESTION_LIMITS, generateAcademyQuestion } from './shadowAcademyQuestionGenerator.js'
import { createAcademyLearningDedup } from './shadowAcademyLearningDedup.js'

const skills=new Set(ACADEMY_CURRICULUM.map(row=>row.skill))

export function planAcademyLearning({records=[],answeredObjectiveIds=[],answeredQuestions=[],assessments={},queueSize=0,limit=ACADEMY_QUESTION_LIMITS.batch}={}){
  if(!Number.isInteger(queueSize)||queueSize<0||queueSize>ACADEMY_QUESTION_LIMITS.queue||!Number.isInteger(limit)||limit<0||limit>ACADEMY_QUESTION_LIMITS.batch||!assessments||typeof assessments!=='object'||Array.isArray(assessments))throw new TypeError('Invalid Academy planning input')
  for(const [skill,score] of Object.entries(assessments))if(!skills.has(skill)||typeof score!=='number'||!Number.isFinite(score)||score<0||score>100)throw new TypeError('Invalid measured Academy assessment')
  const dedup=createAcademyLearningDedup({records,answeredObjectiveIds,answeredQuestions})
  const capacity=Math.min(limit,ACADEMY_QUESTION_LIMITS.queue-queueSize)
  const eligible=[],skipped={answered:0,duplicate:0,blocked:0,prerequisite:0}
  const existingKeys=new Set()
  for(const objective of ACADEMY_CURRICULUM){
    const candidate=generateAcademyQuestion(objective.id)
    const status=dedup.check(candidate)
    if(status!=='new'){
      if(status==='answered')skipped.answered++
      else if(status==='duplicate_text')skipped.duplicate++
      else skipped.blocked++
      continue
    }
    if(!objective.prerequisites.every(id=>dedup.mastered(id))){skipped.prerequisite++;continue}
    const measured=Object.hasOwn(assessments,objective.skill)
    const weakness=measured?100-assessments[objective.skill]:0
    const priority=objective.priority+weakness+(dedup.state(objective.id)==='retry_allowed'?15:0)
    eligible.push({...candidate,priority})
  }
  eligible.sort((a,b)=>b.priority-a.priority||a.level-b.level||a.objective_id.localeCompare(b.objective_id,'en'))
  const questions=[]
  for(const candidate of eligible){
    if(questions.length>=capacity)break
    if(existingKeys.has(candidate.question_key)){skipped.duplicate++;continue}
    existingKeys.add(candidate.question_key)
    questions.push(candidate)
  }
  return {scope:'general_intelligence',status:questions.length?'planned':capacity===0?'capacity_reached':'nothing_to_enqueue',questions,eligible_count:eligible.length,skipped,queue_limit:ACADEMY_QUESTION_LIMITS.queue,batch_limit:ACADEMY_QUESTION_LIMITS.batch,external_requests:0,reader_fallback_enabled:false}
}
