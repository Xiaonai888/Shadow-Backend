import { createHash } from 'node:crypto'
import { ACADEMY_CURRICULUM_VERSION, getAcademyObjective } from './shadowAcademyCurriculum.js'

export const ACADEMY_QUESTION_LIMITS=Object.freeze({queue:30,batch:10})

export function academyQuestionKey(value){
  if(typeof value!=='string'||!value.trim()||Buffer.byteLength(value,'utf8')>6000)throw new TypeError('Invalid Academy question')
  const normalized=value.normalize('NFKC').toLowerCase().replace(/[\u200b-\u200d\ufeff]/gu,'').replace(/[\p{P}\p{Z}\s]+/gu,' ').trim()
  if(!normalized)throw new TypeError('Invalid Academy question')
  return createHash('sha256').update(normalized).digest('hex')
}

export function generateAcademyQuestion(objectiveId){
  const objective=getAcademyObjective(objectiveId)
  if(!objective)throw new TypeError('Unknown Academy objective')
  const question=`How should a reading-platform assistant learn to ${objective.goal.charAt(0).toLowerCase()}${objective.goal.slice(1).replace(/\.$/u,'')}? Teach the intent, decision rules, flexible response patterns, common mistakes and a novel synthetic practice case. Use no real reader data, proprietary story text or invented Shadow facts.`
  return Object.freeze({id:objective.id,objective_id:objective.id,skill:objective.skill,category:objective.category,level:objective.level,curriculum_version:ACADEMY_CURRICULUM_VERSION,question,question_key:academyQuestionKey(question),language:'en',scope:'general_intelligence'})
}
