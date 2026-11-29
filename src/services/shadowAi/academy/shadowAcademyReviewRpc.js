export const academyReviewFault=(code='SHADOW_AI_ACADEMY_UNAVAILABLE',statusCode=503)=>Object.assign(new Error(code),{code,statusCode})
export const invalidAcademyReview=()=>academyReviewFault('SHADOW_AI_ACADEMY_INVALID',400)
export function academyReviewAdmin(value){
 if(typeof value!=='string'||!value.trim()||value.trim().length>128||/[\u0000-\u001f\u007f]/u.test(value))throw invalidAcademyReview()
 return value.trim()
}
export function createAcademyReviewRpc(db){
 if(typeof db?.rpc!=='function')throw new TypeError('Academy database required')
 return async function rpc(name,args={}){
  let result
  try{result=await db.rpc(name,args).abortSignal(AbortSignal.timeout(5000))}catch{throw academyReviewFault()}
  if(result?.error?.code==='22023')throw invalidAcademyReview()
  if(result?.error||!result||!Object.hasOwn(result,'data'))throw academyReviewFault()
  return result.data
 }
}
export function checkAcademyReviewWrite(result){
 if(result?.ok===true)return result
 if(['SHADOW_AI_ACADEMY_CONFLICT','SHADOW_AI_ACADEMY_PROFILE_CONFLICT'].includes(result?.code))throw academyReviewFault(result.code,409)
 if(result?.code==='SHADOW_AI_ACADEMY_NOT_FOUND')throw academyReviewFault(result.code,404)
 throw academyReviewFault()
}
