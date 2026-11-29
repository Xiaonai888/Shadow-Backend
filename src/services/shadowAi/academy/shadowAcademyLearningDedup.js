import { getAcademyObjective } from './shadowAcademyCurriculum.js'
import { academyQuestionKey } from './shadowAcademyQuestionGenerator.js'

const statuses=new Set(['queued','in_progress','pending_review','approved','covered','rejected','retry_allowed'])
const maxHistory=1000
const hash=/^[0-9a-f]{64}$/u

export function createAcademyLearningDedup({records=[],answeredObjectiveIds=[],answeredQuestions=[]}={}){
  if(!Array.isArray(records)||records.length>maxHistory||!Array.isArray(answeredObjectiveIds)||answeredObjectiveIds.length>maxHistory||!Array.isArray(answeredQuestions)||answeredQuestions.length>maxHistory)throw new TypeError('Invalid Academy evidence')
  const states=new Map(),keys=new Set(),approved=new Set()
  for(const id of answeredObjectiveIds){
    if(!getAcademyObjective(id))throw new TypeError('Unknown covered objective')
    approved.add(id)
  }
  for(const q of answeredQuestions)keys.add(academyQuestionKey(q))
  for(const row of records){
    if(!row||!getAcademyObjective(row.objective_id)||!statuses.has(row.status)||states.has(row.objective_id)||(row.question_key!==undefined&&!hash.test(row.question_key)))throw new TypeError('Invalid or duplicate Academy record')
    states.set(row.objective_id,row.status)
    if(['approved','covered'].includes(row.status))approved.add(row.objective_id)
    if(row.status!=='retry_allowed'&&row.question_key)keys.add(row.question_key)
  }
  return Object.freeze({
    mastered:id=>approved.has(id),
    state:id=>states.get(id)??null,
    check(candidate){
      if(!candidate||!getAcademyObjective(candidate.objective_id)||!hash.test(candidate.question_key)||candidate.question_key!==academyQuestionKey(candidate.question))throw new TypeError('Invalid Academy candidate')
      if(approved.has(candidate.objective_id))return 'answered'
      const state=states.get(candidate.objective_id)
      if(state&&state!=='retry_allowed')return state
      if(keys.has(candidate.question_key))return 'duplicate_text'
      return 'new'
    },
  })
}
