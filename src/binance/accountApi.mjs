export function createAccountApi({authorize,manager,activeAccount}) {
 let active=0;
 return async req=>{
  if(active>=4)return {status:429,body:{error:'BUSY'}};
  active++;
  try {
   if(!await authorize(req))return {status:403,body:{error:'ACCESS_DENIED'}};
   if(req.path==='/accounts/active'&&req.method==='GET')return {status:200,body:await activeAccount().current()};
   if(req.path==='/accounts/active'&&req.method==='POST')return {status:200,body:await activeAccount().select(req.body?.id)};
   if(req.method==='GET')return {status:200,body:{accounts:await manager().list()}};
   if(req.method==='POST'&&req.path==='/accounts')return {status:201,body:{account:await manager().add(req.body)}};
   if(req.method==='POST'&&req.path==='/accounts/disconnect')return {status:200,body:{account:await manager().disconnect(req.body?.id)}};
   return {status:405,body:{error:'METHOD_NOT_ALLOWED'}};
  }catch(e){const code=e?.message;const statuses={INVALID_ACCOUNT:400,INVALID_ID:400,ACCOUNT_NOT_FOUND:404,ACCOUNT_BUSY:409,ACCOUNT_LIMIT:409,CONNECTION_FAILED:422};return {status:statuses[code]||503,body:{error:Object.hasOwn(statuses,code)?code:'SERVICE_UNAVAILABLE'}};}finally{active--;}
 };
}
