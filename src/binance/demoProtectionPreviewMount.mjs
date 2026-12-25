import {createDemoProtectionPreviewAction} from './demoProtectionPreviewAction.mjs';
// Mount once on existing owner-only router, after its session middleware.
export function mountDemoProtectionPreview({router,gate,limiter,...deps}={}){
 if(typeof router?.post!=='function'||typeof gate!=='function'||typeof limiter!=='function')throw Error('INVALID_PREVIEW_MOUNT');
 const action=createDemoProtectionPreviewAction(deps);
 router.post('/runtime/protection/preview',limiter,gate,async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  const result=await action(req);return res.status(result.status).json(result.body);
 });
}
