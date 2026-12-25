// Explicit authenticated tick boundary; no scheduler or automatic startup.
export function createDemoPolicyRefreshTick({runtime,authenticate,enabled=()=>false}={}) {
 if(!['refreshPolicy','host','revokePolicy','close'].every(k=>typeof runtime?.[k]==='function')||typeof authenticate!=='function')throw Error('INVALID_RUNTIME');
 let pending=null, closed=false, closing=null;
 const active=()=>{try{return !closed&&enabled()===true;}catch{return false;}};
 const reply=(status,code=200)=>({status:code,body:{status,mode:'SPOT_DEMO',researchOnly:true,executionAllowed:false}});
 return Object.freeze({
  async handle(request){const auth=authenticate(request);if(auth.status!==200||auth.body?.status!=='PREVIEW_ONLY')return auth;
   if(!active())return reply('DISABLED');if(pending)return reply('BUSY',409);
   const verified={method:'POST',authorization:request.authorization,body:{mode:'SPOT_DEMO',scheduledTime:request.body.scheduledTime}};
   pending=Promise.resolve().then(async()=>{try{if(!active())return reply('DISABLED');const result=await runtime.refreshPolicy();if(!active()||result?.status!=='READY'||result.executionAllowed!==false||result.researchOnly!==true)return reply('DISABLED');const response=await runtime.host(verified);if(!active())return reply('DISABLED');if(response?.body?.executionAllowed!==false||response.body.researchOnly!==true)return reply('PREVIEW_BLOCKED',503);return response;}catch{return reply('WORKER_FAILED',503);}finally{runtime.revokePolicy();}});
   try{return await pending;}finally{pending=null;}
  },
  close(){if(!closing){closed=true;runtime.revokePolicy();closing=Promise.all([runtime.close(),pending]).then(()=>undefined);}return closing;}
 });
}
