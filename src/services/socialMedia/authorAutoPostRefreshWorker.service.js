export function createAuthorAutoPostRefreshWorker({store,refresh,onError=()=>{}}={}){
 if(![store?.claim,store?.finish,refresh,onError].every(f=>typeof f==='function'))throw new TypeError('AUTHOR_AUTO_POST_REFRESH_DEPENDENCIES')
 let running=false
 const report=(code,connectionId)=>{try{onError({code,connectionId})}catch{}}
 return {async run(){
  if(running)return {state:'busy'}
  running=true
  try{
   const row=await store.claim()
   if(row.state!=='claimed')return row
   let result
   try{result=await refresh(row)}catch(error){
    const code=typeof error?.code==='string'&&/^[A-Z0-9_]{1,100}$/.test(error.code)?error.code:'AUTHOR_AUTO_POST_REFRESH_FAILED'
    report(code,row.connection_id)
    return await store.finish(row,{reauth:true})
   }
   return await store.finish(row,result)
  }catch{report('AUTHOR_AUTO_POST_REFRESH_WORKER_FAILED',null);return {state:'error'}}finally{running=false}
 }}
}
