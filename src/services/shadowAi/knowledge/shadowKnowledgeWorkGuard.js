// Shared process-local guard for expensive document verification and preview.
export function createKnowledgeWorkGuard({maxConcurrent=1}={}){
 if(!Number.isSafeInteger(maxConcurrent)||maxConcurrent<1||maxConcurrent>4)throw new TypeError('Invalid concurrency');let active=0;
 return Object.freeze({async run(task){if(typeof task!=='function')throw new TypeError('Task required');if(active>=maxConcurrent)throw Object.assign(new Error('Knowledge work busy'),{code:'SHADOW_AI_QA_BUSY',statusCode:429});active++;try{return await task()}finally{active--}},get active(){return active}});
}
