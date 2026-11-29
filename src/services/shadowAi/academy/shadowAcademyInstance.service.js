import { supabase } from '../../../config/supabase.js'
import { createShadowGeminiDailyLearningScheduler } from '../gemini/shadowGeminiDailyLearningScheduler.js'
import { createShadowAcademyBackend } from './shadowAcademyBackend.service.js'

export const shadowAcademyInstance=createShadowAcademyBackend({db:supabase,createScheduler:createShadowGeminiDailyLearningScheduler,onError:event=>console.error(event.code)})
