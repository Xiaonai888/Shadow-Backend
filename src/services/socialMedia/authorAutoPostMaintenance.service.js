export function createAuthorAutoPostMaintenance({scheduler,consentStore=null,worker,admit,clock=Date.now,onError=()=>{}}={}){
 if(![scheduler?.run,worker?.runWorker,worker?.expireClaim,admit,clock,onError].every(f=>typeof f==='function')||(consentStore!==null&&typeof consentStore.expire!=='function'))throw new TypeError('AUTHOR_AUTO_POST_MAINTENANCE_DEPENDENCIES')
 let running=false,nextExpiry=0
 const report=code=>{try{onError({code})}catch{}}
 return {expireClaim:()=>worker.expireClaim(),async runWorker(){
  if(running)return {state:'busy'}
  running=true
  try{
   if(!admit()?.allowed)return {state:'busy'}
   try{await scheduler.run()}catch{report('AUTHOR_AUTO_POST_SCHEDULER_FAILED')}
   if(!admit()?.allowed)return {state:'busy'}
   const now=clock()
   if(!Number.isFinite(now))throw new Error('AUTHOR_AUTO_POST_MAINTENANCE_CLOCK_INVALID')
   if(consentStore&&now>=nextExpiry){
    nextExpiry=now+300000
    try{const result=await consentStore.expire();if(result?.state==='ok')nextExpiry=now+10000}catch{report('AUTHOR_AUTO_POST_TIKTOK_EXPIRY_FAILED')}
   }
   if(!admit()?.allowed)return {state:'busy'}
   return await worker.runWorker()
  }finally{running=false}
 }}
}
