export function createSharedPromotionDispatcher({store,enabled=()=>false,onError=()=>{}}={}){
  if(![store?.stage,enabled,onError].every(f=>typeof f==='function'))throw new TypeError('SHARED_DISPATCH_DEPENDENCIES')
  let running=false
  return {async run(){
    if(!enabled())return {state:'disabled',batches:0,added:0}
    if(running)return {state:'busy',batches:0,added:0}
    running=true
    let batches=0,added=0,more=false
    try{
      while(batches<3&&enabled()){
        const r=await store.stage()
        if(r?.state==='idle'){more=false;break}
        if(r?.state!=='staged'||!Number.isInteger(r.added)||r.added<0||r.added>50||typeof r.more!=='boolean')throw new Error('SHARED_DISPATCH_RESPONSE_INVALID')
        batches++
        added+=r.added
        more=r.more
      }
      return {state:'ok',batches,added,more:more||batches===3}
    }catch{
      try{onError({code:'SHARED_DISPATCH_STAGE_FAILED'})}catch{}
      return {state:'failed',batches,added}
    }finally{running=false}
  }}
}
