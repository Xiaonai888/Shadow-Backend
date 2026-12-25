export function createDemoPreviewHostHandler(host){
 if(typeof host!=='function')throw Error('INVALID_HOST');
 return async (req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST'){res.setHeader('Allow','POST');return res.status(405).json({error:'METHOD_NOT_ALLOWED'});}
  if(!req.is('application/json'))return res.status(415).json({error:'JSON_REQUIRED'});
  try{
   const result=await host({method:req.method,authorization:req.get('authorization'),body:req.body});
   return res.status(result.status).json(result.body);
  }catch{return res.status(503).json({error:'SERVICE_UNAVAILABLE'});}
 };
}
