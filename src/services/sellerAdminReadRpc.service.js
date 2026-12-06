import {SellerError,sellerUuid,sellerSlug,sellerPage,sellerKeyword} from './sellerPolicy.service.js'
const bad=()=>new SellerError('SELLER_INVALID_DATABASE_RESPONSE',503)
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)
const str=(x,n)=>typeof x==='string'&&Array.from(x).length<=n&&!x.includes('\0')
const date=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))
const dec=x=>typeof x==='string'&&/^-?\d{1,40}(?:\.\d{1,20})?$/.test(x)
const statuses=['active','suspended','closed']
const currency=['DIAMOND','USD']
function store(x){
 if(!obj(x)||!str(x.display_name,50)||!x.display_name.trim()||!str(x.bio,250)||!(x.avatar_url===null||str(x.avatar_url,2048))||!statuses.includes(x.status)||!date(x.created_at)||!date(x.updated_at)||typeof x.book_count!=='string'||!/^\d{1,3}$/.test(x.book_count)||Number(x.book_count)>100)throw bad()
 return {id:sellerUuid(x.id),owner_user_id:sellerUuid(x.owner_user_id),slug:sellerSlug(x.slug),display_name:x.display_name,bio:x.bio,avatar_url:x.avatar_url,status:x.status,created_at:x.created_at,updated_at:x.updated_at,book_count:x.book_count}
}
function action(x){
 if(!obj(x)||!statuses.slice(0,2).includes(x.old_status)||!statuses.slice(0,2).includes(x.new_status)||x.old_status===x.new_status||!str(x.reason,500)||!x.reason.trim()||!date(x.created_at))throw bad()
 return {id:sellerUuid(x.id),actor_id:sellerUuid(x.actor_id),old_status:x.old_status,new_status:x.new_status,reason:x.reason,created_at:x.created_at}
}
function amounts(x,keys){if(keys.some(k=>!dec(x[k])))throw bad();return Object.fromEntries(keys.map(k=>[k,x[k]]))}
function income(x){
 if(!obj(x)||!['episode','pdf'].includes(x.sale_kind)||x.currency!==(x.sale_kind==='episode'?'DIAMOND':'USD')||!date(x.purchased_at))throw bad()
 return {id:sellerUuid(x.id),story_id:sellerUuid(x.story_id),sale_kind:x.sale_kind,currency:x.currency,purchased_at:x.purchased_at,...amounts(x,['paid_amount','commission_amount','credited_diamonds','reversed_native','reversed_diamonds'])}
}
function summary(x){if(!obj(x)||!currency.includes(x.currency)||typeof x.sales_count!=='string'||!/^\d{1,20}$/.test(x.sales_count))throw bad();return {currency:x.currency,sales_count:x.sales_count,...amounts(x,['gross_commission','reversed_commission','net_commission','net_wallet_diamonds'])}}
function paged(x,p,fn){if(!obj(x)||x.page!==p||x.pageSize!==10||!Array.isArray(x.items)||x.items.length>10||typeof x.mayHaveNext!=='boolean'||x.mayHaveNext&&x.items.length!==10)throw bad();return {items:x.items.map(fn),page:p,pageSize:10,mayHaveNext:x.mayHaveNext}}
function monthValue(m){const now=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit'}).formatToParts(new Date());const current=now.find(x=>x.type==='year').value+'-'+now.find(x=>x.type==='month').value;if(typeof m!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(m)||m.startsWith('0000')||m>current)throw new SellerError('SELLER_ADMIN_INVALID_MONTH');return m}
// Call only behind existing verified owner session. No moderation or wallet writes.
export function createSellerAdminReadRpc(db){
 if(typeof db?.rpc!=='function')throw new TypeError('Existing Supabase client required')
 async function rpc(name,args,normalize){
  const {data,error}=await db.rpc(name,args)
  if(error){const codes={SELLER_STORE_NOT_AVAILABLE:404,SELLER_INVALID_INPUT:400,SELLER_ADMIN_INVALID_MONTH:400,SELLER_ACCOUNTING_REVIEW_REQUIRED:503};const c=error.message;throw new SellerError(Object.hasOwn(codes,c)?c:'SELLER_OPERATION_FAILED',Object.hasOwn(codes,c)?codes[c]:503)}
  try{return normalize(data)}catch{throw bad()}
 }
 const read=(action,id,p,search,status,fn)=>rpc('shadow_seller_admin_read_server_v1',{p_action:action,p_store:id,p_page:p,p_search:search,p_status:status},fn)
 return Object.freeze({
  list({page=1,search='',status='all'}={}){const p=sellerPage(page),s=sellerKeyword(search);if(s&&Array.from(s).length<2||!['all',...statuses].includes(status))throw new SellerError('SELLER_INVALID_INPUT');return read('list',null,p,s,status,x=>paged(x,p,store))},
  detail(id){const i=sellerUuid(id);return read('detail',i,1,'','all',x=>{const s=store(x);if(s.id!==i)throw bad();return s})},
  history(id,page=1){const p=sellerPage(page);return read('actions',sellerUuid(id),p,'','all',x=>paged(x,p,action))},
  income(id,{month,page=1}={}){const m=monthValue(month),p=sellerPage(page);return rpc('shadow_seller_admin_income_server_v1',{p_store:sellerUuid(id),p_month:m,p_page:p},x=>{const r=paged(x,p,income);if(x.month!==m||x.reportBasis!=='purchase_month_cumulative_reversals'||!Array.isArray(x.summary)||x.summary.length>2)throw bad();const sums=x.summary.map(summary);if(new Set(sums.map(s=>s.currency)).size!==sums.length)throw bad();return {...r,month:m,reportBasis:x.reportBasis,summary:sums}})}
 })
}
