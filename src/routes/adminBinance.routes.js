import express from 'express';
import {requireAdminSession} from '../middleware/adminPermission.middleware.js';
import {createSecurityGate} from '../middleware/securityGate.middleware.js';
import {verifyAdminPasskeyPin} from '../services/adminPasskeyPin.service.js';
import {supabase} from '../config/supabase.js';
import {createHostBridge} from '../binance/hostBridge.mjs';
const router=express.Router();
let bridge;
const gate=createSecurityGate({gateId:'admin_passkey_pin_verify',roles:['owner'],allowOwner:true,allowInSafeMode:false});
router.use((req,res,next)=>{res.setHeader('Cache-Control','no-store');if(process.env.SHADOW_BINANCE_DEMO_ENABLED!=='true'||! /^[A-Za-z0-9_-]{1,80}$/.test(process.env.SHADOW_BINANCE_ACCOUNT_ID||''))return res.status(503).json({error:'BINANCE_DISABLED'});next();});
router.use(requireAdminSession);
router.use((req,res,next)=>req.admin?.role==='owner'?next():res.status(403).json({error:'ACCESS_DENIED'}));
function getBridge(){return bridge??=createHostBridge({accountId:process.env.SHADOW_BINANCE_ACCOUNT_ID,client:supabase,verifyPin:(req,pin)=>verifyAdminPasskeyPin({admin:req.admin,req,pin,purpose:'binance_read'})});}
const handle=kind=>async(req,res)=>{try{const result=await getBridge()[kind](req);return res.status(result.status).json(result.body);}catch{return res.status(503).json({error:'SERVICE_UNAVAILABLE'});}};
router.post('/unlock',gate,handle('unlock'));
for(const path of ['/reports','/learning','/decisions'])router.get(path,handle('read'));
export default router;
