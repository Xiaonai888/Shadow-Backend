const audiences=new Set(['admin','reader','author'])
export function createShadowAiSafetyObservation({monitor,onError=()=>{},timeoutMs=1500}={}){
  if(typeof monitor?.observe!=='function'||typeof onError!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<100||timeoutMs>5000)throw new TypeError('Monitoring dependencies required')
  let pending=0
  return async function observe(input){
    if(!audiences.has(input?.audience))return {observed:false,status:'invalid_audience'}
    if(pending>=2)return {observed:false,status:'busy'}
    pending++
    let timer
    const work=Promise.resolve().then(()=>monitor.observe({audience:input.audience,requestId:input.requestId,text:input.text,language:input.language})).then(result=>({observed:result?.observed===true,status:'completed'})).catch(()=>({observed:false,status:'unavailable'})).finally(()=>{pending--})
    try{
      const result=await Promise.race([work,new Promise(resolve=>{timer=setTimeout(()=>resolve({observed:false,status:'timeout'}),timeoutMs)})])
      if(result.status!=='completed'){try{onError(result.status)}catch{}}
      return result
    }finally{clearTimeout(timer)}
  }
}
