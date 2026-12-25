import express from 'express';
import {rateLimit} from 'express-rate-limit';
import {requireAdminSession} from '../middleware/adminPermission.middleware.js';
import {createSecurityGate} from '../middleware/securityGate.middleware.js';
import {verifyAdminPasskeyPin} from '../services/adminPasskeyPin.service.js';
import {supabase} from '../config/supabase.js';
import {createHostBridge} from '../binance/hostBridge.mjs';
import {createAccountVault} from '../binance/accountVault.mjs';
import {createAccountStore} from '../binance/accountStore.mjs';
import {createAccountManager} from '../binance/accountManager.mjs';
import {createDemoAccountProbe} from '../binance/demoAccountProbe.mjs';
import {createAccountApi} from '../binance/accountApi.mjs';
import {createActiveAccount} from '../binance/activeAccount.mjs';
import {createDemoRuntimeSafety} from '../binance/demoRuntimeSafety.mjs';
import {createRuntimeProbe} from '../binance/demoRuntimeProbe.mjs';
import {createRuntimeApi} from '../binance/runtimeApi.mjs';
import {createRecoveryRuntime} from '../binance/recoveryRuntime.mjs';
import {createRecoveryAction} from '../binance/recoveryAction.mjs';
import {wireDemoProtectionServer} from '../binance/demoProtectionServerWiring.mjs';

const router=express.Router();
let runtime;
function getRuntime(){return runtime??=createDemoRuntimeSafety({
 activeAccount:createActiveAccount({store:createAccountStore(supabase)}),
 probe:async id=>createRuntimeProbe({client:supabase,vault:createAccountVault(process.env.SHADOW_BINANCE_VAULT_KEY),probe:createDemoAccountProbe()})(id),
 enabled:()=>process.env.SHADOW_BINANCE_DEMO_ENABLED==='true'
});}
let manager;
function getManager(){return manager??=createAccountManager({store:createAccountStore(supabase),vault:createAccountVault(process.env.SHADOW_BINANCE_VAULT_KEY),probe:createDemoAccountProbe()});}
let bridge;
const gate=createSecurityGate({gateId:'admin_passkey_pin_verify',roles:['owner'],allowOwner:true,allowInSafeMode:false});
const recoveryGate=createSecurityGate({gateId:'binance_spot_demo_recovery',roles:['owner'],allowOwner:true,allowInSafeMode:false,methods:['POST']});
// Specific IP limit before JWT/session and DB access; independent of the general API limiter.
const recoveryIpLimiter=rateLimit({windowMs:60_000,limit:3,standardHeaders:'draft-7',legacyHeaders:false,
 skip:req=>req.method==='OPTIONS',message:{error:'RECOVERY_RATE_LIMITED'}});
router.use('/runtime/reconcile',recoveryIpLimiter);

// Protection preview is explicit, owner-only and defaults OFF. Bound work before JWT/DB access.
const protectionGate=createSecurityGate({gateId:'binance_spot_demo_protection_preview',roles:['owner'],allowOwner:true,allowInSafeMode:false,methods:['POST']});
const protectionIpLimiter=rateLimit({windowMs:60_000,limit:6,standardHeaders:'draft-7',legacyHeaders:false,
 skip:req=>req.method==='OPTIONS',message:{error:'PROTECTION_RATE_LIMITED',researchOnly:true,executionAllowed:false}});
const protectionOwnerLimiter=rateLimit({windowMs:60_000,limit:3,standardHeaders:'draft-7',legacyHeaders:false,
 keyGenerator:req=>String(req.admin?.admin_id||'missing-admin'),
 message:{error:'PROTECTION_RATE_LIMITED',researchOnly:true,executionAllowed:false}});
router.use('/runtime/protection/preview',(req,res,next)=>{res.setHeader('Cache-Control','no-store');next();},protectionIpLimiter,(req,res,next)=>{
 if(req.method==='POST'&&(process.env.SHADOW_BINANCE_DEMO_ENABLED!=='true'||process.env.BINANCE_DEMO_PROTECTION_PREVIEW!=='true'))
  return res.status(503).json({error:'DISABLED',researchOnly:true,executionAllowed:false});
 next();
});
router.use((req,res,next)=>{res.setHeader('Cache-Control','no-store');if(process.env.SHADOW_BINANCE_DEMO_ENABLED!=='true'||! /^[A-Za-z0-9_-]{1,80}$/.test(process.env.SHADOW_BINANCE_ACCOUNT_ID||''))return res.status(503).json({error:'BINANCE_DISABLED'});next();});
router.use(requireAdminSession);
router.use((req,res,next)=>req.admin?.role==='owner'?next():res.status(403).json({error:'ACCESS_DENIED'}));
function getBridge(){return bridge??=createHostBridge({accountId:process.env.SHADOW_BINANCE_ACCOUNT_ID,client:supabase,resolveAccount:()=>createActiveAccount({store:createAccountStore(supabase)}).current(),verifyPin:(req,pin)=>verifyAdminPasskeyPin({admin:req.admin,req,pin,purpose:'binance_read'})});}
const handle=kind=>async(req,res)=>{try{const result=await getBridge()[kind](req);return res.status(result.status).json(result.body);}catch{return res.status(503).json({error:'SERVICE_UNAVAILABLE'});}};
router.post('/unlock',gate,handle('unlock'));
for(const path of ['/reports','/learning','/decisions'])router.get(path,handle('read'));
const accountApi=createAccountApi({authorize:req=>getBridge().authorize(req),manager:getManager,activeAccount:()=>createActiveAccount({store:createAccountStore(supabase)})});
const accountHandler=async(req,res)=>{const result=await accountApi(req);return res.status(result.status).json(result.body);};
router.get('/accounts',gate,accountHandler);
router.get('/accounts/active',gate,accountHandler);
router.post('/accounts/active',gate,accountHandler);
router.post('/accounts',gate,accountHandler);
router.post('/accounts/disconnect',gate,accountHandler);
const runtimeApi=createRuntimeApi({authorize:req=>getBridge().authorize(req),runtime:getRuntime});
router.get('/runtime/status',gate,async(req,res)=>{const result=await runtimeApi(req);return res.status(result.status).json(result.body);});

// Existing verified owner session + grant + fresh PIN + active Demo account. No order execution.
wireDemoProtectionServer({router,gate:protectionGate,limiter:protectionOwnerLimiter,client:supabase,
 authorize:req=>getBridge().authorize(req),
 verifyPin:(req,pin)=>verifyAdminPasskeyPin({admin:req.admin,req,pin,purpose:'binance_protection_preview'}),
 resolveActiveAccount:()=>createActiveAccount({store:createAccountStore(supabase)}).current()
});

// One explicit owner+fresh-PIN reconciliation action. Independent switch defaults OFF.
// No scheduler, no automatic order placement, no access from GET /runtime/status.
let recoveryRuntime;
function getRecoveryRuntime(){return recoveryRuntime??=createRecoveryRuntime({client:supabase,
 vault:createAccountVault(process.env.SHADOW_BINANCE_VAULT_KEY),
 enabled:()=>process.env.SHADOW_BINANCE_DEMO_ENABLED==='true'&&process.env.SHADOW_BINANCE_RECOVERY_ENABLED==='true'});}
const recoveryAction=createRecoveryAction({
 authorize:req=>getBridge().authorize(req),
 verifyPin:(req,pin)=>verifyAdminPasskeyPin({admin:req.admin,req,pin,purpose:'binance_recovery'}),
 runtime:getRecoveryRuntime,
 enabled:()=>process.env.SHADOW_BINANCE_DEMO_ENABLED==='true'&&process.env.SHADOW_BINANCE_RECOVERY_ENABLED==='true'
});
router.post('/runtime/reconcile',recoveryGate,async(req,res)=>{
 const result=await recoveryAction(req);
 return res.status(result.status).json(result.body);
});
export default router;
