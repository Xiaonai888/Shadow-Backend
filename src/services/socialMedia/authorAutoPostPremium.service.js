const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const platforms=new Set(['facebook','telegram','instagram','tiktok','threads'])
const fail=(code,status=400,details)=>Object.assign(new Error(code),{code,status,...(details?{details}:{})})
const id=(value,status=400)=>{if(typeof value!=='string'||!uuid.test(value))throw fail(status===401?'AUTHOR_AUTO_POST_UNAUTHORIZED':'AUTHOR_AUTO_POST_INVALID',status);return value.toLowerCase()}
const validDate=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))
const positive=value=>Number.isSafeInteger(value)&&value>0
const responseError=()=>fail('AUTHOR_AUTO_POST_PREMIUM_RESPONSE_INVALID',503)

export function createAuthorAutoPostPremiumService({db}={}){
 if(typeof db?.rpc!=='function')throw new TypeError('AUTHOR_AUTO_POST_PREMIUM_DB_REQUIRED')
 async function call(name,args){
  const {data,error}=await db.rpc(name,args)
  if(error||!data||typeof data.state!=='string')throw fail('AUTHOR_AUTO_POST_DATABASE_ERROR',503)
  if(data.state==='ok')return data
  const codes={invalid:400,not_found:404,disabled:403,suspended:403,premium_required:403,conflict:409,price_changed:409,insufficient_diamonds:409}
  throw fail('AUTHOR_AUTO_POST_'+(Object.hasOwn(codes,data.state)?data.state.toUpperCase():'DATABASE_ERROR'),Object.hasOwn(codes,data.state)?codes[data.state]:503,data.state==='price_changed'?{diamonds:data.diamonds,units:data.units}:undefined)
 }
 return {
  async get(userId){
   const data=await call('author_auto_post_membership_v1',{p_user_id:id(userId,401)})
   if(!['free','premium'].includes(data.plan)||!validDate(data.server_time)||(data.premium_expires_at!==null&&!validDate(data.premium_expires_at))||!positive(data.facebook_limit)||data.facebook_limit>5||(data.plan==='free'&&data.facebook_limit!==1)||!Array.isArray(data.allowed_platforms)||!data.allowed_platforms.every(x=>platforms.has(x))||!Array.isArray(data.connections)||!positive(data.premium_offer?.diamonds)||!positive(data.premium_offer?.days)||!positive(data.premium_offer?.facebook_limit)||data.premium_offer.facebook_limit>5||!positive(data.credit_offer?.diamonds)||!positive(data.credit_offer?.credits))throw responseError()
   const active=data.plan==='premium'
   if(active!==(data.premium_expires_at!==null&&Date.parse(data.premium_expires_at)>Date.parse(data.server_time))||(!active&&(data.allowed_platforms.length!==1||data.allowed_platforms[0]!=='telegram')))throw responseError()
   const connections=data.connections.map(c=>{
    if(!c||typeof c.id!=='string'||!uuid.test(c.id)||!platforms.has(c.platform)||typeof c.display_name!=='string'||typeof c.entitled!=='boolean'||typeof c.primary!=='boolean'||typeof c.paused!=='boolean'||typeof c.platform_enabled!=='boolean'||!['disabled','connected','reauth_required'].includes(c.status))throw responseError()
    if(c.entitled&&!data.allowed_platforms.includes(c.platform))throw responseError()
    return {id:c.id,platform:c.platform,display_name:c.display_name,external_id:c.external_id,status:c.status,primary:c.primary,entitled:c.entitled,platform_enabled:c.platform_enabled,paused:c.paused,expires_at:c.expires_at}
   })
   if(connections.filter(c=>c.entitled&&c.platform==='facebook').length>data.facebook_limit||[...platforms].filter(p=>p!=='facebook').some(p=>connections.filter(c=>c.entitled&&c.platform===p).length>(p==='telegram'?2:1)))throw responseError()
   return {...data,connections,remaining_days:active?Math.ceil((Date.parse(data.premium_expires_at)-Date.parse(data.server_time))/86400000):0}
  },
  async purchase(userId,{requestId,product,expectedDiamonds,expectedUnits}={}){
   if(!['premium','credits'].includes(product)||!positive(expectedDiamonds)||expectedDiamonds>100000||!positive(expectedUnits)||expectedUnits>(product==='premium'?365:100000))throw fail('AUTHOR_AUTO_POST_PURCHASE_INVALID')
   // The SQL release policy rejects new Premium purchases before any wallet debit.
   // Keep RPC retries intact so an already-recorded purchase can still be reconciled.
   const data=await call('author_auto_post_purchase_v1',{p_user_id:id(userId,401),p_request:id(requestId),p_product:product,p_expected_diamonds:expectedDiamonds,p_expected_units:expectedUnits})
   const p=data.purchase
   if(typeof data.duplicate!=='boolean'||p?.product!==product||p?.request_id!==requestId.toLowerCase()||p?.diamonds_spent!==expectedDiamonds||p?.units!==expectedUnits||!Number.isSafeInteger(p.wallet_balance_after)||p.wallet_balance_after<0||(product==='premium'?!validDate(p.premium_expires_at):p.premium_expires_at!==null))throw responseError()
   return {state:'ok',duplicate:data.duplicate,purchase:{request_id:p.request_id,product:p.product,diamonds_spent:p.diamonds_spent,units:p.units,premium_expires_at:p.premium_expires_at,wallet_balance_after:p.wallet_balance_after,created_at:p.created_at}}
  },
  async setPrimary(userId,connectionId){
   const connection=id(connectionId)
   const data=await call('author_auto_post_set_primary_v1',{p_user_id:id(userId,401),p_connection:connection})
   if(data.primary_facebook_connection_id!==connection)throw responseError()
   return data
  }
 }
}
