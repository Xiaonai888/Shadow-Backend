// Preview only. No exchange order submission capability.
export function createDemoRuntimeSafety({activeAccount,probe,clock=Date.now,enabled=()=>false}={}){
 let busy=false,last=null;
 return Object.freeze({async inspect(){
  if(enabled()!==true)return {status:'DISABLED',executionAllowed:false};
  if(busy)return {status:'BUSY',executionAllowed:false};
  busy=true;
  try{
   const {id}=await activeAccount.current();
   if(!id)return {status:'NO_ACTIVE_ACCOUNT',executionAllowed:false};
   const now=clock();
   if(last?.id===id&&now>=last.at&&now-last.at<300000)return {...last.result,cached:true};
   const ok=await probe(id);
   if((await activeAccount.current()).id!==id)return {status:'ACCOUNT_CHANGED',executionAllowed:false};
   const result={status:ok===true?'PREVIEW_READY':'CONNECTION_FAILED',accountId:id,executionAllowed:false};
   last={id,at:clock(),result};return {...result,cached:false};
  }catch{return {status:'UNAVAILABLE',executionAllowed:false};}finally{busy=false;}
 }});
}
