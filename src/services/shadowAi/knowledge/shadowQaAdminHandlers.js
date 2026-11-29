import { shadowAiError } from '../shadowAiPolicy.js'

const invalid=()=>shadowAiError('SHADOW_AI_QA_INVALID','Invalid management request',400)
const integer=(value,min,max)=>{if(typeof value!=='string'||!/^\d{1,10}$/u.test(value))throw invalid();const n=Number(value);if(!Number.isInteger(n)||n<min||n>max)throw invalid();return n}
const queryKeys=(query,keys)=>{if(!query||Object.keys(query).some(k=>!keys.includes(k)))throw invalid()}
export function createShadowQaAdminHandlers({management}={}){
  const methods=['read','history','preview','publish','rollback','test','batch','academyPreview','wordPreview']
  if(!methods.every(k=>typeof management?.[k]==='function'))throw new TypeError('Knowledge management required')
  const wrap=fn=>async(req,res)=>{
    res.set('Cache-Control','private, no-store');res.set('Vary','Authorization')
    if(typeof req.admin?.admin_id!=='string'||!req.admin.admin_id.trim())return res.status(401).json({ok:false,code:'SHADOW_AI_QA_ADMIN_REQUIRED'})
    try{return res.json({...await fn(req),ok:true})}catch(e){
      const known=/^SHADOW_AI_(?:QA|ACADEMY)_[A-Z0-9_]{1,80}$/u.test(String(e?.code||''))&&Number.isInteger(e.statusCode)&&e.statusCode>=400&&e.statusCode<600
      return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'SHADOW_AI_QA_UNAVAILABLE'})
    }
  }
  return Object.freeze({
    read:wrap(req=>{queryKeys(req.query,[]);return management.read()}),
    version:wrap(req=>management.read(integer(req.params?.version,1,2147483647))),
    history:wrap(req=>{queryKeys(req.query,['before','limit']);return management.history({before:req.query.before===undefined?null:integer(req.query.before,1,2147483647),limit:req.query.limit===undefined?20:integer(req.query.limit,1,30)})}),
    preview:wrap(req=>management.preview(req.body)),
    publish:wrap(req=>management.publish(req.admin.admin_id,req.body)),
    rollback:wrap(req=>management.rollback(req.admin.admin_id,req.body)),
    test:wrap(req=>management.test(req.body)),
    batch:wrap(req=>management.batch(req.body)),
    academyPreview:wrap(req=>management.academyPreview(req.body)),
    wordPreview:wrap(req=>{
      const body=req.body, file=req.file
      if(!body||Object.keys(body).length!==3||!['scope','language','expected_version'].every(k=>Object.hasOwn(body,k))||!file||file.fieldname!=='file'||!Buffer.isBuffer(file.buffer))throw invalid()
      return management.wordPreview({filename:file.originalname,mime:file.mimetype,buffer:file.buffer,scope:body.scope,language:body.language,expected_version:integer(body.expected_version,1,2147483647)})
    }),
  })
}
