import { createShadowQaIntegration } from './shadowQaIntegration.service.js'
import { createShadowQaApprovedCasesStore } from './shadowQaApprovedCases.service.js'
import { createShadowQaAdminHandlers } from './shadowQaAdminHandlers.js'
import { shadowAiError } from '../shadowAiPolicy.js'

export function createShadowQaRuntime({db,understandReader,academyStore,prepareDocument,now=Date.now}={}){
  const dataset=createShadowQaApprovedCasesStore({db})
  const integration=createShadowQaIntegration({db,understandReader,academyStore,prepareDocument,now,loadApprovedCases:dataset.loadApprovedCases})
  let writing=false
  async function exclusive(action){
    if(writing)throw shadowAiError('SHADOW_AI_QA_BUSY','Knowledge or test dataset update is busy',429)
    writing=true
    try{return await action()}finally{writing=false}
  }
  const management=Object.freeze({...integration.management,
    publish:(id,input)=>exclusive(()=>integration.management.publish(id,input)),
    rollback:(id,input)=>exclusive(()=>integration.management.rollback(id,input)),
  })
  const handlers=createShadowQaAdminHandlers({management})
  const wrap=fn=>async(req,res)=>{
    res.set('Cache-Control','private, no-store');res.set('Vary','Authorization')
    if(typeof req.admin?.admin_id!=='string'||!req.admin.admin_id.trim())return res.status(401).json({ok:false,code:'SHADOW_AI_QA_ADMIN_REQUIRED'})
    try{return res.json({...await fn(req),ok:true})}catch(e){
      const known=/^SHADOW_AI_QA_[A-Z0-9_]{1,80}$/u.test(String(e?.code||''))&&Number.isInteger(e.statusCode)&&e.statusCode>=400&&e.statusCode<600
      return res.status(known?e.statusCode:503).json({ok:false,code:known?e.code:'SHADOW_AI_QA_UNAVAILABLE'})
    }
  }
  return Object.freeze({management,qaCache:integration.qaCache,handlers:Object.freeze({...handlers,
    readApprovedCases:wrap(req=>{if(Object.keys(req.query||{}).length)throw shadowAiError('SHADOW_AI_QA_INVALID','Unexpected query',400);return dataset.read()}),
    replaceApprovedCases:wrap(req=>{
      if(req.admin.role!=='owner')throw shadowAiError('SHADOW_AI_QA_OWNER_REQUIRED','Owner required',403)
      return exclusive(()=>dataset.replace(req.admin.admin_id,req.body))
    }),
  })})
}
