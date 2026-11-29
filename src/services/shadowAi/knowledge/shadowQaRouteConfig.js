const mime='application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const maxBody=768*1024
const deny=(res,status,code)=>res.status(status).json({ok:false,code})
export function shadowQaOwner(req,res,next){return req.admin?.role==='owner'?next():deny(res,403,'SHADOW_AI_QA_OWNER_REQUIRED')}
export function shadowQaJsonLimit(req,res,next){
  try{
    if(!req.is('application/json')||!req.body||typeof req.body!=='object'||Array.isArray(req.body))return deny(res,400,'SHADOW_AI_QA_INVALID')
    if(Buffer.byteLength(JSON.stringify(req.body),'utf8')>maxBody)return deny(res,413,'SHADOW_AI_QA_INPUT_LIMIT')
  }catch{return deny(res,400,'SHADOW_AI_QA_INVALID')}
  return next()
}
export function createShadowQaWordUpload({multer}={}){
  if(typeof multer!=='function'||typeof multer.memoryStorage!=='function')throw new TypeError('Multer required')
  const parse=multer({storage:multer.memoryStorage(),limits:{fileSize:2*1024*1024,files:1,fields:3,parts:5,fieldSize:128,fieldNameSize:64,headerPairs:32},fileFilter(req,file,callback){
    callback(null,file.fieldname==='file'&&file.mimetype===mime&&typeof file.originalname==='string'&&file.originalname.length<=255&&/\.docx$/iu.test(file.originalname)&&!/[\\/\u0000-\u001f]/u.test(file.originalname))
  }}).single('file')
  let active=false
  return function upload(req,res,next){
    if(!req.is('multipart/form-data'))return deny(res,415,'SHADOW_AI_QA_INVALID')
    if(active)return deny(res,429,'SHADOW_AI_QA_BUSY')
    active=true
    let released=false
    const release=()=>{if(released)return;released=true;active=false;res.removeListener('finish',release);res.removeListener('close',release)}
    res.once('finish',release);res.once('close',release)
    try{parse(req,res,error=>{
      if(error||!req.file){release();return deny(res,error?.code==='LIMIT_FILE_SIZE'?413:400,error?.code==='LIMIT_FILE_SIZE'?'SHADOW_AI_QA_INPUT_LIMIT':'SHADOW_AI_QA_INVALID')}
      return next()
    })}catch{release();return deny(res,400,'SHADOW_AI_QA_INVALID')}
  }
}
export function registerShadowQaRoutes({router,rateLimit,ipKeyGenerator,requireAdminPermission,handlers,wordUpload}={}){
  const names=['read','version','history','preview','publish','rollback','test','batch','academyPreview','wordPreview','readApprovedCases','replaceApprovedCases']
  if(!['use','get','post','put'].every(k=>typeof router?.[k]==='function')||typeof rateLimit!=='function'||typeof ipKeyGenerator!=='function'||typeof requireAdminPermission!=='function'||typeof wordUpload!=='function'||!names.every(k=>typeof handlers?.[k]==='function'))throw new TypeError('Q&A route dependencies required')
  const guard=(limit,keyGenerator)=>rateLimit({windowMs:60000,limit,keyGenerator,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'SHADOW_AI_QA_RATE_LIMITED'}})
  const edge=guard(30,req=>ipKeyGenerator(req.ip)),read=guard(15,req=>String(req.admin.admin_id)),write=guard(6,req=>String(req.admin.admin_id)),heavy=guard(3,req=>String(req.admin.admin_id))
  const view=requireAdminPermission('system_control.view'),manage=requireAdminPermission('system_control.manage')
  router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Vary','Authorization');next()})
  router.get('/knowledge',edge,view,read,handlers.read)
  router.get('/knowledge/history',edge,view,read,handlers.history)
  router.get('/knowledge/versions/:version',edge,view,read,handlers.version)
  router.post('/knowledge/preview',edge,manage,write,shadowQaJsonLimit,handlers.preview)
  router.put('/knowledge',edge,manage,shadowQaOwner,heavy,shadowQaJsonLimit,handlers.publish)
  router.post('/knowledge/rollback',edge,manage,shadowQaOwner,heavy,shadowQaJsonLimit,handlers.rollback)
  router.post('/test',edge,manage,write,shadowQaJsonLimit,handlers.test)
  router.post('/test/batch',edge,manage,heavy,shadowQaJsonLimit,handlers.batch)
  router.post('/academy/preview',edge,manage,write,shadowQaJsonLimit,handlers.academyPreview)
  router.post('/word/preview',edge,manage,heavy,wordUpload,handlers.wordPreview)
  router.get('/test/approved',edge,manage,read,handlers.readApprovedCases)
  router.put('/test/approved',edge,manage,shadowQaOwner,write,shadowQaJsonLimit,handlers.replaceApprovedCases)
  return router
}
