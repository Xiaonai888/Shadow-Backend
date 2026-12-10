import express from 'express';
import {supabase} from '../../config/supabase.js';
import {requireUser} from '../../middleware/user.middleware.js';
import {createRateLimit} from '../../middleware/rateLimit.middleware.js';
import {learningTokenConfig} from './learningTokenPolicy.js';
import {createLearningTokenIssuer} from './learningTokenIssuer.js';
import {createActiveAuthorCheck,createLearningTokenHandler} from './learningTokenHandler.js';
// Mount at /api/dictionary-learning only in the final integration batch.
// The token request contains no words. The actual word upload goes directly to Supabase.
const router=express.Router();
const config=learningTokenConfig();
const handler=createLearningTokenHandler({enabled:config.enabled,issue:config.enabled?createLearningTokenIssuer({secret:config.secret}):undefined,isActiveAuthor:createActiveAuthorCheck(supabase)});
const ipLimit=createRateLimit({key:'dictionary-learning-token-ip-v1',windowMs:60000,max:30,identity:req=>req.ip||req.socket?.remoteAddress||'unknown'});
const accountLimit=createRateLimit({key:'dictionary-learning-token-account-v1',windowMs:86400000,max:6,identity:req=>req.user?.user_id});
router.post('/token',(req,res,next)=>{if(config.enabled)return next();return res.set('Cache-Control','private, no-store').status(503).json({ok:false,code:'LEARNING_DISABLED'});},ipLimit,requireUser,accountLimit,handler);
export default router;
