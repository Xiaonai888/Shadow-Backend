import express from 'express'
import { requireAdminPermission } from '../middleware/adminPermission.middleware.js'
import { createRateLimit as rateLimit } from '../middleware/rateLimit.middleware.js'
import { infrastructureRuntime } from '../services/infrastructureDiagnostics/runtime.service.js'

const router=express.Router()
const readGuard=rateLimit({key:'admin-infrastructure-diagnostics-read',windowMs:60000,max:30,message:'Too many infrastructure report requests.'})
const runGuard=rateLimit({key:'admin-infrastructure-diagnostics-run',windowMs:60000,max:5,message:'Please wait before running another diagnosis.'})
router.use((req,res,next)=>{res.set('Cache-Control','no-store');next()})
// GET never initiates external network traffic. POST cannot supply URLs or credentials.
router.get('/',readGuard,requireAdminPermission('system_control.view'),(req,res)=>{
  return res.status(200).json({ok:true,...infrastructureRuntime.snapshot()})
})
router.post('/run',runGuard,requireAdminPermission('system_control.manage'),async(req,res)=>{
  const result=await infrastructureRuntime.run({force:true})
  return res.status(result.ok?200:503).json({...result,runtime:infrastructureRuntime.snapshot().runtime})
})
export default router
