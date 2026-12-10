import express from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { supabase } from '../config/supabase.js';
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js';
import { dictionaryAdminHandlers } from '../services/smartDictionary/dictionaryInstance.js';
import { DICTIONARY_ADMIN_PERMISSION, registerDictionaryAdminRoutes, privateResponse, requireDictionaryOwner, requireJsonObject } from '../services/smartDictionary/dictionaryRoutePolicy.js';
import { createLearningAdminRepository } from '../services/smartDictionary/learningAdminRepository.js';
import { createLearningAdminHandlers } from '../services/smartDictionary/learningAdminHandlers.js';
import { registerLearningAdminRoutes } from '../services/smartDictionary/learningAdminRoutes.js';

const limiter=(limit,keyGenerator)=>rateLimit({windowMs:60_000,limit,keyGenerator,standardHeaders:'draft-8',legacyHeaders:false,message:{ok:false,code:'DICTIONARY_RATE_LIMITED',message:'Too many dictionary requests. Retry shortly.'}});
const adminKey=req=>String(req.admin.admin_id);
// Share the existing rate limit budgets and owner/session permission checks.
const access={
  preAuth:limiter(90,req=>ipKeyGenerator(req.ip)),
  authenticate:requireAdminPermission(DICTIONARY_ADMIN_PERMISSION),
  reads:limiter(60,adminKey),writes:limiter(20,adminKey),
};
const router=registerDictionaryAdminRoutes({
  router:express.Router(),handlers:dictionaryAdminHandlers,...access,
  geminiLimit:limiter(3,adminKey),
});
registerLearningAdminRoutes({
  router,handlers:createLearningAdminHandlers({repository:createLearningAdminRepository(supabase)}),
  ...access,privateResponse,requireOwner:requireDictionaryOwner,requireJsonObject,
});
export default router;
