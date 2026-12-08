import express from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js';
import { dictionaryAdminHandlers } from '../services/smartDictionary/dictionaryInstance.js';
import { DICTIONARY_ADMIN_PERMISSION, registerDictionaryAdminRoutes } from '../services/smartDictionary/dictionaryRoutePolicy.js';

const limiter=(limit,keyGenerator)=>rateLimit({windowMs:60_000,limit,keyGenerator,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'DICTIONARY_RATE_LIMITED',message:'Too many dictionary requests. Retry shortly.'}});
const adminKey=req=>String(req.admin.admin_id);
const router=registerDictionaryAdminRoutes({
  router:express.Router(),handlers:dictionaryAdminHandlers,
  preAuth:limiter(90,req=>ipKeyGenerator(req.ip)),
  authenticate:requireAdminPermission(DICTIONARY_ADMIN_PERMISSION),
  reads:limiter(60,adminKey),writes:limiter(20,adminKey),geminiLimit:limiter(3,adminKey),
});
export default router;
