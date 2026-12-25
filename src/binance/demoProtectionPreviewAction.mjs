import {normalizeDemoProtectionScope} from './demoProtectionDurableReader.mjs';
const response=(status,error)=>({status,body:{error,researchOnly:true,executionAllowed:false}});
export function createDemoProtectionPreviewAction({authorize,verifyPin,host,enabled=()=>false}={}){
 if([authorize,verifyPin,host,enabled].some(f=>typeof f!=='function'))throw Error('INVALID_PREVIEW_ACTION');
 let busy=false;
 return async req=>{
  if(req?.method!=='POST')return response(405,'METHOD_NOT_ALLOWED');
  if(busy)return response(429,'BUSY');
  busy=true;
  try{
   if(enabled()!==true)return response(503,'DISABLED');
   if(req.admin?.role!=='owner'||!await authorize(req))return response(403,'ACCESS_DENIED');
   const b=req.body;
   if(!b||Object.keys(b).sort().join(',')!=='accountId,pin,reservationId,symbol'||typeof b.pin!=='string'||!b.pin||b.pin.length>128)return response(400,'INVALID_INPUT');
   let scope;try{scope=normalizeDemoProtectionScope(b);}catch{return response(400,'INVALID_SCOPE');}
   if((await verifyPin(req,b.pin))?.ok!==true)return response(403,'ACCESS_DENIED');
   if(enabled()!==true)return response(503,'DISABLED');
   const r=await host().inspect(scope);
   if(enabled()!==true)return response(503,'DISABLED');
   if(r?.researchOnly!==true||r.executionAllowed!==false||typeof r.status!=='string'||!/^[A-Z_]{1,64}$/.test(r.status))return response(503,'INVALID_RESULT');
   return {status:r.status==='DISABLED'?503:r.status==='UNAUTHORIZED'?403:r.status==='BUSY'||r.status==='COOLDOWN'?429:200,body:{status:r.status,researchOnly:true,executionAllowed:false}};
  }catch{return response(503,'SERVICE_UNAVAILABLE');}finally{busy=false;}
 };
}
