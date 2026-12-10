// Mount on the existing /api/admin/smart-dictionary router in the integration batch.
// Pass the same privateResponse, owner, permission and rate limit middleware as existing routes.
export const LEARNING_ADMIN_ROUTES=Object.freeze([
  ['get','/learning/overview','learningOverview'],
  ['get','/learning/queue','learningQueue'],
  ['get','/learning/runs','learningRuns'],
  ['post','/learning/resolve','learningResolve']
].map(Object.freeze));
export function registerLearningAdminRoutes({router,handlers,privateResponse,preAuth,authenticate,requireOwner,reads,writes,requireJsonObject}={}){
  if(![privateResponse,preAuth,authenticate,requireOwner,reads,writes,requireJsonObject].every(x=>typeof x==='function'))throw Error('Learning access middleware required');
  for(const [method,path,name] of LEARNING_ADMIN_ROUTES)if(typeof router?.[method]!=='function'||typeof handlers?.[name]!=='function')throw Error(`Missing learning route: ${name}`);
  for(const [method,path,name] of LEARNING_ADMIN_ROUTES){const stack=[privateResponse,preAuth,authenticate,requireOwner,method==='get'?reads:writes];if(method==='post')stack.push(requireJsonObject);router[method](path,...stack,handlers[name]);}
  return router;
}
