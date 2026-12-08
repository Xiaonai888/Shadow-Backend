// Explicit allowlist. No public API, no reader scan endpoint.
export const DICTIONARY_ADMIN_PATH = '/api/admin/smart-dictionary';
export const DICTIONARY_ADMIN_PERMISSION = 'system_control.manage';
export const ROUTES = Object.freeze([
  ['get','/status','status'],
  ['get','/entries','entries'],
  ['get','/releases','releases'],
  ['get','/releases/:id','inspect'],
  ['post','/entries','create'],
  ['patch','/entries/:id','edit'],
  ['post','/entries/:id/review','review'],
  ['delete','/entries/:id','remove'],
  ['post','/releases/stage','stage'],
  ['post','/releases/:id/publish','publish'],
  ['post','/releases/:id/rollback','rollback'],
  ['post','/reconcile','reconcile'],
  ['post','/gemini/draft','geminiDraft'],
].map(Object.freeze));
export function privateResponse(req,res,next){res.set('Cache-Control','private, no-store');res.vary('Authorization');next();}
export function requireDictionaryOwner(req,res,next){
  if(req.admin?.role!=='owner'||typeof req.admin.admin_id!=='string'||!req.admin.admin_id.trim())return res.status(403).json({ok:false,code:'DICTIONARY_OWNER_REQUIRED',message:'Owner access required.'});
  return next();
}
export function requireJsonObject(req,res,next){
  if(!req.is('application/json'))return res.status(415).json({ok:false,code:'DICTIONARY_JSON_REQUIRED',message:'JSON body required.'});
  if(!req.body||typeof req.body!=='object'||Array.isArray(req.body))return res.status(400).json({ok:false,code:'DICTIONARY_INVALID',message:'Expected JSON object.'});
  if(Buffer.byteLength(JSON.stringify(req.body),'utf8')>16*1024)return res.status(413).json({ok:false,code:'DICTIONARY_BODY_LIMIT',message:'Dictionary request too large.'});
  return next();
}
export function registerDictionaryAdminRoutes({router,handlers,preAuth,authenticate,reads,writes,geminiLimit}){
  for(const fn of [preAuth,authenticate,reads,writes,geminiLimit])if(typeof fn!=='function')throw Error('Dictionary access middleware required');
  for(const [method,path,name] of ROUTES){
    if(typeof handlers?.[name]!=='function'||typeof router?.[method]!=='function')throw Error(`Missing dictionary route: ${name}`);
    const stack=[privateResponse,preAuth,authenticate,requireDictionaryOwner,method==='get'?reads:writes];
    if(name==='geminiDraft')stack.push(geminiLimit);
    if(method!=='get')stack.push(requireJsonObject);
    router[method](path,...stack,handlers[name]);
  }
  return router;
}
