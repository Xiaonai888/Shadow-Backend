import {randomBytes,createHash} from 'node:crypto';
const digest=v=>createHash('sha256').update(v).digest('hex');
export function createOwnerGrantService({verifySession,verifyPasskey,clock=Date.now,accountId}={}){
 if(typeof verifySession!=='function'||typeof verifyPasskey!=='function'||!/^[A-Za-z0-9_-]{1,80}$/.test(accountId??''))throw Error('AUTH_DEPENDENCIES_REQUIRED');
 const grants=new Map();let busy=false;let nextAttempt=0;
 const valid=s=>s?.owner===true&&s.accountId===accountId&&typeof s.userId==='string'&&!!s.userId&&typeof s.sessionId==='string'&&!!s.sessionId&&Number.isFinite(s.expiresAt)&&s.expiresAt>clock();
 const prune=()=>{for(const [k,g] of grants)if(g.expiresAt<=clock())grants.delete(k);};
 return Object.freeze({async unlock(token,pin){
 if(typeof token!=='string'||!token||token.length>8192||typeof pin!=='string'||!/^\d{6}$/.test(pin))return null;
 const s=await verifySession(token);if(!valid(s)||busy||clock()<nextAttempt)return null;
 busy=true;nextAttempt=clock()+3000;
 try{if(await verifyPasskey({token,pin,session:s})!==true)return null;
 const fresh=await verifySession(token);if(!valid(fresh)||fresh.userId!==s.userId||fresh.sessionId!==s.sessionId)return null;
 prune();for(const [k,g] of grants)if(g.sessionId===s.sessionId&&g.userId===s.userId)grants.delete(k);
 if(grants.size>=32)return null;
 const issuedAt=clock(),expiresAt=Math.min(fresh.expiresAt,issuedAt+900000);if(expiresAt<=issuedAt)return null;
 const grant=randomBytes(32).toString('base64url'),sessionKey=randomBytes(16).toString('hex');
 grants.set(digest(grant),{scope:'binance:read',accountId,userId:s.userId,sessionId:s.sessionId,issuedAt,expiresAt});
 return {ownerVerified:true,scope:'binance:read',grant,sessionKey,expiresAt};
 }finally{busy=false;}
 },async verifyGrant(grant,s){prune();if(!valid(s)||typeof grant!=='string'||grant.length!==43)return null;const g=grants.get(digest(grant));return g&&g.userId===s.userId&&g.sessionId===s.sessionId?{...g}:null;},clear(){grants.clear();}});
}

// Server only. Verifiers must validate credentials against trusted server state.
export function createOwnerGuard({verifySession,verifyGrant,clock=Date.now}) {
 if(typeof verifySession!=='function'||typeof verifyGrant!=='function')throw Error('VERIFIERS_REQUIRED');
 return async function authorize({token,grant}) {
  if(typeof token!=='string'||!token||token.length>8192||typeof grant!=='string'||!grant||grant.length>8192)return null;
  const s=await verifySession(token); if(!s||s.owner!==true||typeof s.userId!=='string'||!s.userId||typeof s.sessionId!=='string'||!s.sessionId||!Number.isFinite(s.expiresAt)||s.expiresAt<=clock()||typeof s.accountId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(s.accountId))return null;
  const g=await verifyGrant(grant,s);const now=clock();
  if(!g||g.scope!=='binance:read'||g.userId!==s.userId||g.sessionId!==s.sessionId||g.accountId!==s.accountId||!Number.isFinite(g.issuedAt)||!Number.isFinite(g.expiresAt)||g.issuedAt>now||g.expiresAt<=now||s.expiresAt<=now||g.expiresAt-g.issuedAt>900000)return null;
  return Object.freeze({accountId:s.accountId,userId:s.userId});
 };
}

export function parseRead(path,query={}){
 const kind=({'/reports':'reports','/learning':'learning','/decisions':'decisions'})[path];
 if(!['reports','learning','decisions'].includes(kind))throw Error('NOT_FOUND');
 if(Object.keys(query).some(k=>!['limit','before','id'].includes(k)))throw Error('INVALID_QUERY');
 const raw=query.limit??'10';if(typeof raw!=='string'||!/^(10|[1-9])$/.test(raw))throw Error('INVALID_QUERY');
 const before=query.before??null,id=query.id??null;
 if((before===null)!==(id===null)||(before!==null&&(typeof before!=='string'||before.length>40||!Number.isFinite(Date.parse(before))||typeof id!=='string'||!id||id.length>200)))throw Error('INVALID_QUERY');
 return {kind,limit:Number(raw),before,id};
}

export function createReadApi({authorize,readMemory}){
 if(typeof authorize!=='function'||typeof readMemory!=='function')throw Error('DEPENDENCIES_REQUIRED');
 let active=0;
 const response=(status,body)=>({status,headers:{'Cache-Control':'no-store','Content-Type':'application/json'},body});
 return async function handle(req){
 if(req.method!=='GET')return response(405,{error:'METHOD_NOT_ALLOWED'});
 if(active>=4)return response(429,{error:'BUSY'});active++;
 try{
 const principal=await authorize(req.credentials??{});if(!principal)return response(403,{error:'ACCESS_DENIED'});
 let args;try{args=parseRead(req.path,req.query);}catch(e){return response(e.message==='NOT_FOUND'?404:400,{error:e.message});}
 const rows=await readMemory({...args,accountId:principal.accountId});
 if(!Array.isArray(rows)||rows.length>args.limit||rows.some(r=>r?.account_id!==principal.accountId))throw Error('INVALID_RESPONSE');
 // Explicit allowlist: never serialize arbitrary database columns.
 const fields={reports:['report_day','net_pnl','fees','closed_trades'],learning:['id','created_at','episode_id','outcome','quality'],decisions:['id','created_at','symbol','action','reason_code']}[args.kind];
 return response(200,{rows:rows.map(r=>Object.fromEntries(fields.filter(k=>Object.hasOwn(r,k)&&['string','number','boolean'].includes(typeof r[k])).map(k=>[k,r[k]])))});
 }catch{return response(503,{error:'SERVICE_UNAVAILABLE'});}finally{active--;}
 };
}

export function memoryPage({accountId,kind,limit=10,before=null,id=null}) {
 if(typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(accountId)) throw Error('ACCOUNT');
 if(!['reports','learning','decisions'].includes(kind)) throw Error('KIND');
 if(!Number.isInteger(limit)||limit<1||limit>10) throw Error('LIMIT');
 if((before===null)!==(id===null)|| (before!==null && (typeof before!=='string'||!Number.isFinite(Date.parse(before))||typeof id!=='string'||!id||id.length>200))) throw Error('CURSOR');
 return {p_account:accountId,p_kind:kind,p_limit:limit,p_before:before,p_id:id};
}

export function createMemoryPageStore({rpc,now=Date.now}) {
 const cache=new Map(), pending=new Map();
 return {async read(input){const args=memoryPage(input),key=JSON.stringify(args),hit=cache.get(key);if(hit&&hit.until>now())return structuredClone(hit.rows);if(pending.has(key))return structuredClone(await pending.get(key));if(pending.size>=4)throw Error('BUSY');const task=Promise.resolve().then(async()=>{const {data,error}=await rpc('read_memory_page',args);if(error||!Array.isArray(data)||data.length>args.p_limit||data.some(r=>r?.account_id!==args.p_account))throw Error('READ_FAILED');const rows=structuredClone(data);cache.delete(key);cache.set(key,{rows,until:now()+(args.p_before?900000:300000)});while(cache.size>32)cache.delete(cache.keys().next().value);return rows;});pending.set(key,task);try{return structuredClone(await task);}finally{pending.delete(key);}}};
}

// Inject a server-only Supabase service-role client. Never expose it to the browser.
export function createScopedReadRpc(client){
 if(typeof client?.schema!=='function')throw Error('SERVER_DATABASE_REQUIRED');
 const schema=client.schema('public');if(typeof schema?.rpc!=='function')throw Error('RPC_REQUIRED');
 return async(name,args)=>{
 if(name!=='read_memory_page'||!args||!['reports','learning','decisions'].includes(args.p_kind)||!Number.isInteger(args.p_limit)||args.p_limit<1||args.p_limit>10)throw Error('RPC_DENIED');
 return await schema.rpc('shadow_binance_bot_read_memory_page',args);
 };
}

