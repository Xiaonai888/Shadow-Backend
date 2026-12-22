import { createHash } from 'node:crypto'
import { ADMIN_MEDIA_PREFIXES, getAdminMediaConfig, sendAdminMedia } from '../../adminMediaStorage.service.js'
import { createShadowQaDocxExtractor } from './shadowQaDocxExtractor.js'
import { shadowAiError } from '../shadowAiPolicy.js'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail = (code,status=400)=>shadowAiError('SHADOW_AI_QA_'+code,code,status)
export async function readStoredWord(row){
  const config=getAdminMediaConfig()
  const {GetObjectCommand}=await import('@aws-sdk/client-s3')
  const object=await sendAdminMedia(config,new GetObjectCommand({Bucket:config.bucket,Key:ADMIN_MEDIA_PREFIXES.knowledgeWord+row.folder_id+'/'+row.id+'.docx'}))
  const body=object.Body; const chunks=[]; let size=0
  const timer=setTimeout(()=>body?.destroy?.(new Error('Timeout')),12000)
  try{
    if(object.ContentLength!==row.size_bytes)throw fail('WORD_CONTENT_MISMATCH',422)
    for await(const chunk of body){size+=chunk.length;if(size>row.size_bytes||size>2097152)throw fail('WORD_CONTENT_MISMATCH',422);chunks.push(Buffer.from(chunk))}
    const buffer=Buffer.concat(chunks)
    if(size!==row.size_bytes||createHash('sha256').update(buffer).digest('hex')!==row.sha256)throw fail('WORD_CONTENT_MISMATCH',422)
    const [zip,xml]=await Promise.all([import('yauzl'),import('saxes')])
    return createShadowQaDocxExtractor({yauzl:zip.default??zip,SaxesParser:xml.SaxesParser})(buffer)
  }finally{clearTimeout(timer);body?.destroy?.()}
}
export function createStoredWordPreview({db,management,readWord=readStoredWord}){
  let busy=false
  return async function preview(folder,id,input){
    if(!uuid.test(folder||'')||!uuid.test(id||'')||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==3||!['scope','language','expected_version'].every(k=>Object.hasOwn(input,k)))throw fail('INVALID')
    if(busy)throw fail('BUSY',429)
    busy=true
    try{
      const {data:row,error}=await db.from('shadow_ai_knowledge_word_files_v2').select('id,folder_id,size_bytes,sha256,status').eq('folder_id',folder).eq('id',id).eq('status','ready').maybeSingle().abortSignal(AbortSignal.timeout(5000))
      if(error)throw fail('UNAVAILABLE',503)
      if(!row)throw fail('WORD_NOT_FOUND',404)
      if(!Number.isInteger(row.size_bytes)||row.size_bytes<4||row.size_bytes>2097152||!/^[a-f0-9]{64}$/.test(row.sha256)||row.id!==id.toLowerCase()||row.folder_id!==folder.toLowerCase())throw fail('WORD_CONTENT_MISMATCH',422)
      const text=await readWord(row)
      if(typeof text!=='string'||!text.trim()||Buffer.byteLength(text)>160000)throw fail('WORD_INVALID',422)
      return await management.wordPreview({...input,text})
    }finally{busy=false}
  }
}
export function registerStoredWordPreview({router,rateLimit,ipKeyGenerator,requireAdminPermission,preview}){
  const guard=(limit,keyGenerator)=>rateLimit({windowMs:60000,limit,keyGenerator,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'SHADOW_AI_QA_RATE_LIMITED'}})
  router.post('/folders/:id/files/:fileId/preview',guard(15,req=>ipKeyGenerator(req.ip)),requireAdminPermission('system_control.manage'),guard(3,req=>String(req.admin.admin_id)),async(req,res)=>{
    res.set('Cache-Control','private, no-store');res.set('Vary','Authorization')
    try{
      if(!req.is('application/json')||Object.keys(req.query||{}).length||Buffer.byteLength(JSON.stringify(req.body??null))>8192)throw fail('INVALID')
      return res.json({...await preview(req.params.id,req.params.fileId,req.body),ok:true})
    }catch(e){const known=/^SHADOW_AI_(QA|ACADEMY)_[A-Z0-9_]+$/.test(e?.code||'')&&Number.isInteger(e.statusCode)&&e.statusCode>=400&&e.statusCode<600;return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'SHADOW_AI_QA_UNAVAILABLE'})}
  })
}
