import { buildAcademyGeminiBatch, ACADEMY_GEMINI_LIMITS } from './shadowAcademyGeminiBatchPrompt.js'
import { parseAcademyGeminiResponse } from './shadowAcademyGeminiResponse.js'
import { verifyAcademyTeacherLessons } from './shadowAcademyLessonVerification.js'

export function createShadowAcademyGeminiBatchTeacher({generateStructured,env=process.env}={}){
  if(typeof generateStructured!=='function')throw new TypeError('Shared Gemini generation transport required')
  let busy=false
  return async function teachBatch(input){
    if(env.SHADOW_ACADEMY_BATCH_LEARNING_ENABLED!=='true'||env.SHADOW_GEMINI_ENABLED!=='true'||env.SHADOW_GEMINI_FREE_PROJECT_CONFIRMED!=='true'||env.SHADOW_GEMINI_ADULT_ADMIN_TOOL_CONFIRMED!=='true')throw Object.assign(new Error('Academy teacher disabled'),{code:'SHADOW_AI_ACADEMY_TEACHER_DISABLED',statusCode:503})
    const {body,objectiveIds}=buildAcademyGeminiBatch(input)
    if(busy)throw Object.assign(new Error('Academy teacher busy'),{code:'SHADOW_AI_ACADEMY_TEACHER_BUSY',statusCode:429})
    busy=true
    try{
      const response=await generateStructured({body,maxResponseBytes:ACADEMY_GEMINI_LIMITS.maxResponseBytes})
      const values=parseAcademyGeminiResponse(response)
      return verifyAcademyTeacherLessons(values,objectiveIds).lessons
    }finally{busy=false}
  }
}
