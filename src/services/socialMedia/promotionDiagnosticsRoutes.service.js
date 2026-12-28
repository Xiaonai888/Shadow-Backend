import {diagnosticsExcel} from './promotionDiagnosticsExcel.service.js';
export function mountPromotionDiagnosticsRoutes(router,{requireAdmin,service}){
 if(typeof requireAdmin!=='function')throw Error('DIAGNOSTICS_ADMIN_AUTH_REQUIRED');
 const root='/diagnostics';const safe=fn=>async(req,res)=>{res.set('Cache-Control','no-store');try{await fn(req,res)}catch{res.status(503).json({ok:false,code:'DIAGNOSTICS_UNAVAILABLE'});}};
 router.get(root,requireAdmin,safe(async(req,res)=>res.json(await service.snapshot())));
 router.put(root+'/settings',requireAdmin,safe(async(req,res)=>{if(typeof req.body?.enabled!=='boolean')return res.status(400).json({ok:false,code:'DIAGNOSTICS_INVALID_SETTING'});res.json(await service.setEnabled(req.body.enabled));}));
 router.get(root+'/export',requireAdmin,safe(async(req,res)=>{const b=diagnosticsExcel(await service.snapshot());res.set('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.set('Content-Disposition','attachment; filename="update-today-diagnostics.xlsx"');res.send(b);}));
}
