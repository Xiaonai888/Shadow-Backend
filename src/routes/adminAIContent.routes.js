import express from 'express';
import {rateLimit,ipKeyGenerator} from 'express-rate-limit';
import {requireAdminSession} from '../middleware/adminPermission.middleware.js';
import {permitted,publicError} from '../services/adminAIContent/apiPolicy.js';
import {LibraryError} from '../services/adminAIContent/database.js';

// Resolve the service on each request: disabled/unready features fail closed.
// Never start AI or a worker during router construction.
export function createAdminAIContentRouter(resolveService){
 if(typeof resolveService!=='function')throw new TypeError('AIC_SERVICE_RESOLVER_REQUIRED');
 const router=express.Router();
 const guard=(limit,keyGenerator)=>rateLimit({windowMs:60000,limit,keyGenerator,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'AIC_RATE_LIMIT'}});
 const service=()=>{const ready=resolveService();if(!ready)throw new LibraryError('AIC_NOT_READY',503);return ready};
 router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Vary','Authorization');next()});
 // IP budget happens before session lookup. Individual admin limits are after auth.
 router.use(guard(60,req=>ipKeyGenerator(req.ip)),requireAdminSession,(req,res,next)=>permitted(req.admin)?next():res.status(403).json({ok:false,code:'AIC_PERMISSION_REQUIRED'}));
 const reads=guard(30,req=>req.admin.admin_id);
 const writes=guard(10,req=>req.admin.admin_id);
 const generation=guard(3,req=>req.admin.admin_id);
 const handle=(fn,status=200)=>async(req,res)=>{try{return res.status(status).json({...await fn(req),ok:true})}catch(e){const err=publicError(e);if(err.status>=500&&err.code!=='AIC_NOT_READY')console.error('ADMIN_AI_CONTENT_API',err.code);return res.status(err.status).json({ok:false,code:err.code})}};
 router.get('/master',reads,handle(()=>service().getMaster()));
 router.put('/master',writes,handle(req=>service().saveMaster(req.body)));
 router.get('/categories',reads,handle(()=>service().categories()));
 router.post('/categories',writes,handle(req=>service().createCategory(req.body),201));
 router.patch('/categories/:id',writes,handle(req=>service().updateCategory(req.params.id,req.body)));
 router.get('/settings/:language/:categoryId',reads,handle(req=>service().getSettings(req.params.language,req.params.categoryId)));
 router.put('/settings/:language/:categoryId',writes,handle(req=>service().saveSettings(req.params.language,req.params.categoryId,req.body)));
 router.get('/destinations/:language/:categoryId',reads,handle(req=>service().listDestinations(req.params.language,req.params.categoryId)));
 router.get('/destination/:language/:categoryId',reads,handle(req=>service().getDestination(req.params.language,req.params.categoryId)));
 router.put('/destination/:language/:categoryId',writes,handle(req=>service().saveDestination(req.params.language,req.params.categoryId,req.body)));
 router.get('/history/:language/:categoryId',reads,handle(req=>service().publishHistory(req.params.language,req.params.categoryId,req.query)));
 router.post('/history/:id/reconcile',writes,handle(req=>service().reconcilePublish(req.params.id,req.body)));
 router.put('/automation/:language/:categoryId',writes,handle(req=>service().saveAutomation(req.params.language,req.params.categoryId,req.body)));
 router.get('/library',reads,handle(req=>service().list(req.query)));
 router.get('/library/:id',reads,handle(req=>service().get(req.params.id)));
 router.post('/library',writes,handle(req=>service().create(req.body),201));
 router.post('/library/edit',writes,handle(req=>service().edit(req.body)));
 router.post('/library/archive',writes,handle(req=>service().archive(req.body)));
 // Separate strict request budget for the expensive provider call.
 // GPT output is saved as an AI-library DRAFT; this endpoint cannot publish.
 router.post('/generate',writes,generation,handle(req=>service().generate(req.admin.admin_id,req.body),201));
 return router;
}
