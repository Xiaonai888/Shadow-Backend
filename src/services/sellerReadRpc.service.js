import {SellerError,sellerUuid,sellerSlug,sellerPage} from './sellerPolicy.service.js'
const invalid=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
const decimal=v=>typeof v==='string'&&/^-?(?:0|[1-9]\d{0,29})(?:\.\d{1,8})?$/.test(v)
const object=v=>!!v&&typeof v==='object'&&!Array.isArray(v)
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const fields=['balance_diamonds','reserved_diamonds','available_diamonds','seller_net_diamonds','referral_net_diamonds','episode_net_diamonds','pdf_net_usd']
const amountFields=['paidAmount','commissionAmount','creditedDiamonds','reversedNative','reversedDiamonds']
function normalize(action,r,page){
 if(!object(r))throw invalid()
 if(action==='overview'){
  if(r.bookLimit!==100||!Number.isInteger(r.categoryLimit)||r.categoryLimit<1||r.categoryLimit>10)throw invalid()
  let store=null
  if(r.store!==null){const s=r.store;if(!object(s)||!['active','suspended','closed'].includes(s.status)||typeof s.name!=='string'||typeof s.bio!=='string'||!(s.avatarUrl===null||typeof s.avatarUrl==='string'&&s.avatarUrl.startsWith('https://'))||!date(s.createdAt)||!date(s.updatedAt))throw invalid()
   store={id:sellerUuid(s.id),slug:sellerSlug(s.slug),name:s.name,bio:s.bio,avatarUrl:s.avatarUrl,status:s.status,createdAt:s.createdAt,updatedAt:s.updatedAt}
  }
  if(store?.status==='active'?(!Number.isInteger(r.bookCount)||r.bookCount<0||r.bookCount>100):r.bookCount!==null)throw invalid()
  return {store,bookLimit:r.bookLimit,categoryLimit:r.categoryLimit,bookCount:r.bookCount}
 }
 if(action==='finance'){if(fields.some(k=>!decimal(r[k])))throw invalid();return Object.fromEntries(fields.map(k=>[k,r[k]]))}
 if(r.page!==page||r.pageSize!==10||!Array.isArray(r.items)||r.items.length>10||r.mayHaveNext!==(r.items.length===10))throw invalid()
 const items=r.items.map(v=>{if(!object(v)||!['episode','pdf'].includes(v.saleKind)||v.currency!==(v.saleKind==='episode'?'DIAMOND':'USD')||!date(v.purchasedAt)||amountFields.some(k=>!decimal(v[k])))throw invalid();return {commissionId:sellerUuid(v.commissionId),storyId:sellerUuid(v.storyId),saleKind:v.saleKind,currency:v.currency,purchasedAt:v.purchasedAt,...Object.fromEntries(amountFields.map(k=>[k,v[k]]))}})
 return {items,page,pageSize:10,mayHaveNext:r.mayHaveNext}
}
export function createSellerReadRpc(db){
 if(typeof db?.rpc!=='function')throw new TypeError('Existing Supabase client required')
 return async(action,user,page=1)=>{
  if(!['overview','finance','history'].includes(action))throw new SellerError('SELLER_INVALID_INPUT')
  const id=sellerUuid(user),p=sellerPage(page)
  if(action!=='history'&&p!==1)throw new SellerError('SELLER_INVALID_PAGE')
  const {data,error}=await db.rpc('shadow_seller_read_server_v1',{p_action:action,p_user:id,p_page:p})
  if(error){if(error.message==='SELLER_DISABLED')throw new SellerError('SELLER_DISABLED',503);if(error.message==='SELLER_FORBIDDEN')throw new SellerError('SELLER_FORBIDDEN',403);throw new SellerError('SELLER_OPERATION_FAILED',503)}
  let result

try {
  result = normalize(action, data, p)
} catch {
  throw invalid()
}

if (action === 'overview') {
  result.storeNotificationCount = null

  if (result.store?.status === 'active') {
    try {
      const { count, error: notificationError } = await db
        .from('shadow_seller_notifications_v1')
        .select('id', {
          count: 'exact',
          head: true,
        })
        .eq('store_id', result.store.id)
        .eq('is_read', false)

      if (
        !notificationError &&
        Number.isSafeInteger(count) &&
        count >= 0
      ) {
        result.storeNotificationCount = count
      } else {
        console.warn(
          '[Seller] Notification count unavailable'
        )
      }
    } catch {
      console.warn(
        '[Seller] Notification count failed'
      )
    }
  }
}

return result
 }
}
