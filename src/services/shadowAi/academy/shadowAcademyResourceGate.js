export function createAcademyResourceGate({maxConcurrent=4}={}){
 if(!Number.isInteger(maxConcurrent)||maxConcurrent<1||maxConcurrent>8)throw new TypeError('Invalid Academy concurrency limit')
 let active=0
 return Object.freeze({async run(fn){
  if(typeof fn!=='function')throw new TypeError('Academy task required')
  if(active>=maxConcurrent)throw Object.assign(new Error('Academy temporarily busy'),{code:'SHADOW_AI_ACADEMY_BUSY',statusCode:429})
  active++
  try{return await fn()}finally{active--}
 },status:()=>({active,max_concurrent:maxConcurrent,queued:0})})
}
