import { createAcademyReviewRpc,academyReviewFault,invalidAcademyReview } from './shadowAcademyReviewRpc.js'
import { normalizeAcademyHealthObservation,normalizeAcademyHealthRows } from './shadowAcademyHealthModel.js'
export function createShadowAcademyHealthStore({db}={}){
 const rpc=createAcademyReviewRpc(db)
 return Object.freeze({
  async record(input){
   let row
   try{row=normalizeAcademyHealthObservation(input)}catch{throw invalidAcademyReview()}
   const result=await rpc('shadow_ai_academy_health_write_v1',Object.fromEntries(Object.entries(row).map(([k,v])=>[`p_${k}`,v])))
   if(typeof result?.recorded!=='boolean')throw academyReviewFault()
   return {recorded:result.recorded}
  },
  async read(days=7){
   if(![7,30].includes(days))throw invalidAcademyReview()
   const result=await rpc('shadow_ai_academy_health_read_v1',{p_days:days})
   try{return {day:result.day,rows:normalizeAcademyHealthRows(result,days)}}catch{throw academyReviewFault()}
  },
 })
}
