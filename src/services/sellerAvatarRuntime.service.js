// Called only from the existing authenticated media-direct init/finalize routes.
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const error=(statusCode,code)=>Object.assign(new Error(code),{statusCode,code});
const codes={SELLER_DISABLED:503,SELLER_FORBIDDEN:403,SELLER_STORE_NOT_AVAILABLE:404,SELLER_AVATAR_RATE_LIMIT:429,SELLER_INVALID_INPUT:400};
export function sellerAvatarReady(env=process.env){return env.SHADOW_SELLER_API_READY==='true'&&env.SHADOW_SELLER_CATALOG_READY==='true'&&env.SHADOW_SELLER_AVATAR_READY==='true'}
export function createSellerAvatarRuntime({db,env=process.env}={}){
 async function call(action,owner,key=null,url=null){
  if(!sellerAvatarReady(env)||typeof db?.rpc!=='function')throw error(503,'SELLER_AVATAR_NOT_READY');
  if(typeof owner!=='string'||!UUID.test(owner))throw error(403,'SELLER_FORBIDDEN');
  if(action==='register'){
   const base=String(env.R2_PUBLIC_URL||'').trim().replace(/\/+$/,'');let parsed;
   try{parsed=new URL(base)}catch{throw error(503,'SELLER_AVATAR_NOT_READY')}
   if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.search||parsed.hash||typeof key!=='string'||!new RegExp('^seller-stores/avatars/'+owner+'/[0-9]{10,16}-[0-9a-f-]{36}\\.(jpg|png|webp)$').test(key)||url!==base+'/'+key)throw error(400,'SELLER_INVALID_INPUT');
  }
  const {data,error:failure}=await db.rpc('shadow_seller_avatar_server_v1',{p_action:action,p_user:owner,p_key:key,p_url:url});
  if(failure){const code=Object.hasOwn(codes,failure.message)?failure.message:'SELLER_AVATAR_NOT_READY';throw error(codes[code]||503,code)}
  if(data?.ok!==true||typeof data.storeId!=='string'||!UUID.test(data.storeId))throw error(503,'SELLER_AVATAR_NOT_READY');
  return data.storeId;
 }
 return Object.freeze({check:owner=>call('check',owner),register:(owner,key,url)=>call('register',owner,key,url)});
}
