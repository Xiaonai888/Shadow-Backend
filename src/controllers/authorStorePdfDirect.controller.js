import { supabase } from '../config/supabase.js'
import { assertAuthorStorageAvailable, getAuthorStorageQuota, recordAuthorR2Asset } from '../services/authorStorageQuota.service.js'
import { initPrivateDocument, verifyPrivateDocument, promotePrivatePdf, cleanupPrivateDocument, pdfFinalPrefix } from '../services/privateDocumentDirect.service.js'

const active = new Set()
const fail = (statusCode,message)=>Object.assign(new Error(message),{statusCode})
async function context(req,res) {
  res.set('Cache-Control','private, no-store')
  if(!req.is('application/json')||!req.body||typeof req.body!=='object'||Array.isArray(req.body))throw fail(415,'JSON direct upload required')
  const userId=String(req.user?.user_id||req.user?.id||'')
  if(!userId)throw fail(401,'Unauthorized')
  const {data:page,error}=await supabase.from('author_pages').select('id,user_id,page_name,page_username,status').eq('user_id',userId).eq('status','active').maybeSingle()
  if(error)throw error
  if(!page)throw fail(403,'Please create an active author page first')
  return {page,userId,args:{kind:'pdf',owner:userId,target:String(page.id)}}
}
function errorResponse(res,error) {
  const status=Number(error?.statusCode)
  if(![400,401,403,404,409,413,415,429,503].includes(status))console.error('PRIVATE_PDF_DIRECT_ERROR',error?.code||error?.name||'UNKNOWN')
  return res.status([400,401,403,404,409,413,415,429,503].includes(status)?status:503).json({ok:false,code:error?.code==='AUTHOR_STORAGE_QUOTA_FULL'?error.code:'PRIVATE_PDF_UPLOAD_FAILED',message:[400,401,403,404,409,413,415,429,503].includes(status)?error.message:'Unable to save PDF; retry the same upload session',quota:error?.quota||null,requested_bytes:error?.requested_bytes||null})
}
export async function initAuthorStorePdfDirect(req,res) {
  try{
    const {page,args}=await context(req,res)
    const size=req.body.file_size
    if(!Number.isSafeInteger(size)||size<5||size>50*1024*1024)throw fail(400,'PDF must be between 5 bytes and 50 MB')
    await assertAuthorStorageAvailable(page.id,size)
    return res.status(201).json({ok:true,...initPrivateDocument({...args,fileSize:size,fileName:req.body.file_name,mimeType:req.body.mime_type})})
  }catch(error){return errorResponse(res,error)}
}
async function savedAsset(pageId,prefix) {
  const {data,error}=await supabase.from('r2_assets').select('*').eq('owner_type','author').eq('owner_id',pageId).eq('category','author_store_private_pdf').like('file_path',`${prefix}%`).limit(2)
  if(error)throw error
  if((data||[]).length>1)throw fail(409,'Multiple PDF upload records found; contact support')
  if(data?.[0]&&data[0].asset_status!=='active')throw fail(409,'PDF upload was discarded; select the file again')
  return data?.[0]||null
}
async function response(res,pageId,asset,status) {
  const storage=await getAuthorStorageQuota(pageId).catch(()=>null)
  return res.status(status).json({ok:true,message:'Private PDF uploaded',pdf:{storage_key:asset.file_path,file_name:asset.file_name,mime_type:asset.mime_type,file_size_bytes:Number(asset.file_size),is_private:true},asset,storage})
}
export async function finalizeAuthorStorePdfDirect(req,res) {
  let lock
  try{
    const {page,userId,args}=await context(req,res)
    const session={...args,uploadToken:req.body.upload_token}
    const {claims}=verifyPrivateDocument(session)
    if(active.has(page.id))throw fail(409,'Another PDF upload is being finalized; retry shortly')
    lock=page.id;active.add(lock)
    const prefix=pdfFinalPrefix(String(page.id),claims.id)
    const existing=await savedAsset(page.id,prefix)
    if(existing){void cleanupPrivateDocument(session).catch(()=>{});return await response(res,page.id,existing,200)}
    await assertAuthorStorageAvailable(page.id,claims.size)
    const uploaded=await promotePrivatePdf(session)
    // Preserve the original quota/asset contract. An ambiguous DB failure must not delete a possibly committed PDF.
    const asset=await recordAuthorR2Asset({authorId:page.id,category:'author_store_private_pdf',fileName:uploaded.fileName,filePath:uploaded.storageKey,publicUrl:`r2-private://${uploaded.bucket}/${uploaded.storageKey}`,mimeType:uploaded.mimeType,fileSize:uploaded.fileSize,uploadedBy:userId,sourceTable:'author_store_products',sourceId:null,ownerLabel:page.page_name||page.page_username||null})
    void cleanupPrivateDocument(session).catch(()=>{})
    return await response(res,page.id,asset,201)
  }catch(error){return errorResponse(res,error)}finally{if(lock)active.delete(lock)}
}
export function disableLegacyAuthorStorePdfUpload(req,res){return res.status(410).json({ok:false,code:'LEGACY_MEDIA_UPLOAD_DISABLED',message:'Refresh the app to upload PDF directly to Cloudflare.'})}
