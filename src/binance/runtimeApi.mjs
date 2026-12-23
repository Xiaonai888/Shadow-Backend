// Read-only runtime endpoint. No order execution or start command.
export function createRuntimeApi({authorize,runtime}){
 let busy=false;
 return async req=>{
  try{
   if(!await authorize(req))return {status:403,body:{error:'ACCESS_DENIED'}};
   if(req.method!=='GET'||req.path!=='/runtime/status')return {status:405,body:{error:'METHOD_NOT_ALLOWED'}};
   if(busy)return {status:429,body:{error:'BUSY'}};
   busy=true;
   try{
    const r=await runtime().inspect();
    return {status:200,body:{status:r.status,accountId:r.accountId??null,cached:r.cached===true,executionAllowed:false}};
   }finally{busy=false;}
  }catch{return {status:503,body:{error:'SERVICE_UNAVAILABLE'}};}
 };
}
