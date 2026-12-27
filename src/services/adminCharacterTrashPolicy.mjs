function integer(value,fallback,max){
 if(!['string','number'].includes(typeof value)||!/^\d+$/.test(String(value))) return fallback;
 const n=Number(value); return Number.isSafeInteger(n)&&n>0?Math.min(n,max):fallback;
}
export function trashQuery(q={}){return {p_search:typeof q.search==='string'?q.search.trim().slice(0,100):'',p_page:integer(q.page,1,10000),p_limit:integer(q.limit,20,50)}}
const count=n=>Number.isSafeInteger(n)&&n>=0;
export function validateTrash(data){
 if(data?.ok!==true||!Array.isArray(data.items)||!count(data.total)||!count(data.page)||data.page<1||!count(data.limit)||data.limit<1||data.limit>50||data.items.length>data.limit||typeof data.has_more!=='boolean'||!['trash_characters','author_removed','retained_images','retained_bytes'].every(k=>count(data.summary?.[k]))) throw new Error('INVALID_RESPONSE');
 const items=data.items.map(r=>{if(typeof r.id!=='string'||typeof r.author_id!=='string'||!count(r.image_count)||!count(r.image_bytes)||!Number.isFinite(Date.parse(r.deleted_at))||Date.parse(r.trash_expires_at)-Date.parse(r.deleted_at)!==7776000000) throw new Error('INVALID_ROW');return Object.fromEntries(['id','author_id','page_name','page_username','deleted_at','trash_expires_at','trash_author_hidden_at','image_count','image_bytes'].map(k=>[k,r[k]??null]))});
 return {ok:true,items,summary:Object.fromEntries(['trash_characters','author_removed','retained_images','retained_bytes'].map(k=>[k,data.summary[k]])),page:data.page,limit:data.limit,total:data.total,has_more:data.has_more};
}
