import {createDailySpinRateLimit} from './dailySpinRateLimit.js';
// Mount only behind existing authenticated reader middleware. getUserId must read verified identity.
export function createDailySpinHandlers({runtime,getUserId}){
 const allow=createDailySpinRateLimit(); const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 const handler=action=>async(req,res)=>{
 res.set('Cache-Control','private, no-store');
 const id=getUserId(req); if(typeof id!=='string'||!uuid.test(id))return res.status(401).json({code:'UNAUTHORIZED'});
 const key=req.body?.request_id;
 if(action==='claim'&&(typeof key!=='string'||!uuid.test(key)))return res.status(400).json({code:'INVALID_REQUEST_ID'});
 if(!allow(id,action))return res.status(429).json({code:'RATE_LIMITED'});
 try{return res.json(action==='status'?await runtime.status(id):await runtime.claim(id,key));}
 catch(e){const code=e?.message;if(code==='DAILY_SPIN_DISABLED'||code==='DAILY_SPIN_BUSY')return res.status(409).json({code});return res.status(503).json({code:'DAILY_SPIN_UNAVAILABLE'});}
 };return {status:handler('status'),claim:handler('claim')};
}
