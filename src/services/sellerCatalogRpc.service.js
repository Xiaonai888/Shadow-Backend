import {SellerError,sellerUuid,sellerPage,sellerProfile,sellerCategory,publicSellerError} from './sellerPolicy.service.js'
import {sellerAvatarReady} from './sellerAvatarRuntime.service.js'
const invalid=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const date=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))
const order=x=>Number.isInteger(x)&&x>=0&&x<=1000000
const text=(x,max)=>typeof x==='string'&&Array.from(x).length<=max
function category(c){if(!object(c)||!text(c.name,30)||!c.name.trim()||!order(c.displayOrder))throw invalid();return {id:sellerUuid(c.id),name:c.name,displayOrder:c.displayOrder}}
function store(s){
 if(!object(s)||s.status!=='active'||!date(s.createdAt)||!date(s.updatedAt))throw invalid()
 const p=sellerProfile(s,{create:true})
 return {id:sellerUuid(s.id),slug:p.slug,name:p.name,bio:p.bio,avatarUrl:p.avatar,status:s.status,createdAt:s.createdAt,updatedAt:s.updatedAt}
}
function normalize(action,data,page){
 if(action==='create'||action==='update')return store(data)
 if(action==='save_category')return category(data)
 if(action==='categories'){if(!Array.isArray(data)||data.length>10)throw invalid();return data.map(category)}
 if(action==='remove_category'||action==='remove_book'){if(!object(data)||typeof data.removed!=='boolean')throw invalid();return {removed:data.removed}}
 if(action==='books'){
  if(!object(data)||data.page!==page||data.pageSize!==20||!Array.isArray(data.items)||data.items.length>20||typeof data.hasNext!=='boolean'||data.hasNext&&data.items.length!==20)throw invalid()
  return {items:data.items.map(b=>{
   if(!object(b)||!text(b.description,2000)||!['short','long','unspecified'].includes(b.storyLength)||!order(b.displayOrder)||!Array.isArray(b.categoryIds)||b.categoryIds.length>10||!date(b.updatedAt))throw invalid()
   return {storyId:sellerUuid(b.storyId),description:b.description,storyLength:b.storyLength,displayOrder:b.displayOrder,categoryIds:b.categoryIds.map(sellerUuid),updatedAt:b.updatedAt}
  }),page,pageSize:20,hasNext:data.hasNext}
 }
 throw invalid()
}
// Fixed action/argument bridge, authenticated user supplied by the router.
// No arbitrary SQL, direct service-role access to internal functions, or retries.
export function createSellerCatalogRpc(db,{env=process.env}={}){
 if(typeof db?.rpc!=='function')throw new TypeError('Existing Supabase client required')
 async function call(action,user,id,payload,trace){
  const params={p_user:sellerUuid(user),p_store:id===null?null:sellerUuid(id),p_payload:payload}
  const avatarUpdate=action==='update'&&sellerAvatarReady(env)
  if (action === 'create') {
  trace?.('supabase_rpc')
}

const {data,error}=await db.rpc(
  avatarUpdate
    ? 'shadow_seller_avatar_update_server_v1'
    : 'shadow_seller_catalog_server_v1',
  avatarUpdate
    ? params
    : {p_action:action,...params}
)
  if(error){
   if(error.message==='SELLER_AVATAR_NOT_READY')throw new SellerError('SELLER_AVATAR_NOT_READY',503)
   if(error.message==='SELLER_FORBIDDEN')throw new SellerError('SELLER_FORBIDDEN',403)
   if(error.message==='SELLER_INVALID_INPUT')throw new SellerError('SELLER_INVALID_INPUT',400)
   const mapped=publicSellerError(error);throw new SellerError(mapped.code,mapped.status===500?503:mapped.status)
  }
  if (action === 'create') {
  trace?.('rpc_response_validation')
}

try {
  return normalize(action,data,payload.page)
} catch {
  throw invalid()
}
 }
 return Object.freeze({
  createStore(user, input, trace) {
  const p = sellerProfile(input, {
    create: true,
  })

  if (p.avatar !== null) {
    throw new SellerError(
      'SELLER_AVATAR_NOT_READY',
      503
    )
  }

  return call(
    'create',
    user,
    null,
    {
      slug: p.slug,
      name: p.name,
      bio: p.bio,
      avatarUrl: null,
    },
    trace
  )
},
  updateStore(user,id,input){const p=sellerProfile(input);return call('update',user,id,{name:p.name,bio:p.bio,avatarUrl:p.avatar})},
  listBooks(user,id,{page=1,categoryId=null}={}){return call('books',user,id,{page:sellerPage(page),categoryId:categoryId===null?null:sellerUuid(categoryId)})},
  listCategories(user,id){return call('categories',user,id,{})},
  saveCategory(user,id,input){const c=sellerCategory(input);return call('save_category',user,id,{categoryId:c.category,name:c.name,displayOrder:c.order})},
  removeCategory(user,id,categoryId){return call('remove_category',user,id,{categoryId:sellerUuid(categoryId)})},
  removeBook(user,id,storyId){return call('remove_book',user,id,{storyId:sellerUuid(storyId)})},
 })
}
