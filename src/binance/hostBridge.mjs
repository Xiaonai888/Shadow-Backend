import {createHash} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createOwnerGrantService,createOwnerGuard,createReadApi,createMemoryPageStore,createScopedReadRpc} from './readCore.mjs';
export function createHostBridge({accountId,client,verifyPin,resolveAccount,clock=Date.now}) {
 const context=new AsyncLocalStorage();
 const verifySession=async token=>{
  const req=context.getStore(), a=req?.admin;
  if(a?.role!=='owner'||typeof token!=='string'||!token||req.headers?.authorization!==`Bearer ${token}`||!a.admin_id||!Number.isFinite(a.exp)||a.exp*1000<=clock())return null;
  return {owner:true,accountId,userId:String(a.admin_id),sessionId:createHash('sha256').update(token).digest('hex'),expiresAt:a.exp*1000};
 };
 const grants=createOwnerGrantService({accountId,clock,verifySession,verifyPasskey:async({pin})=>(await verifyPin(context.getStore(),pin))?.ok===true});
 const store=createMemoryPageStore({rpc:createScopedReadRpc(client),now:clock});
 const authorize=createOwnerGuard({verifySession,verifyGrant:grants.verifyGrant,clock});
 const read=createReadApi({authorize:async credentials=>{const principal=await authorize(credentials);if(!principal)return null;const selected=await resolveAccount();if(!selected?.id)return null;return {...principal,accountId:selected.id};},readMemory:args=>store.read(args)});
 const token=req=>typeof req.headers?.authorization==='string'&&req.headers.authorization.startsWith('Bearer ')?req.headers.authorization.slice(7):null;
 return {authorize:req=>context.run(req,()=>authorize({token:token(req),grant:req.headers?.['x-binance-grant']})),unlock:req=>context.run(req,async()=>{try{if(!req.body||Object.keys(req.body).length!==1||typeof req.body.pin!=='string')return {status:403,body:{error:'ACCESS_DENIED'}};const g=await grants.unlock(token(req),req.body.pin);return g?{status:200,body:g}:{status:403,body:{error:'ACCESS_DENIED'}};}catch{return {status:503,body:{error:'SERVICE_UNAVAILABLE'}};}}),read:req=>context.run(req,()=>read({method:req.method,path:req.path,query:req.query,credentials:{token:token(req),grant:req.headers?.['x-binance-grant']}}))};
}
