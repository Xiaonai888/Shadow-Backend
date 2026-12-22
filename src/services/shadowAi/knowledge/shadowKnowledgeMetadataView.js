// Explicit allowlist for cacheable Word metadata; omit upload credentials and hashes.
export function knowledgeWordMetadataView(result){
 if(!Array.isArray(result?.files)||result.files.length>100||!Number.isSafeInteger(result.page)||!Number.isSafeInteger(result.limit)||typeof result.has_more!=='boolean')throw new TypeError('Invalid metadata response');
 const fields=['id','folder_id','name','size_bytes','status','created_at','expires_at','ready_at','can_finalize','batch_id'];
 return {files:result.files.map(row=>Object.fromEntries(fields.filter(k=>Object.hasOwn(row,k)).map(k=>{const v=row[k];if(v!==null&&!['string','number','boolean'].includes(typeof v))throw new TypeError('Invalid metadata field');return [k,v]}))),page:result.page,limit:result.limit,has_more:result.has_more};
}
