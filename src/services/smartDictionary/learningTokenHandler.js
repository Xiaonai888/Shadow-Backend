import {validLearningSubject} from './learningTokenPolicy.js';
export function createLearningTokenHandler({enabled=false,issue,isActiveAuthor}={}){
  return async function learningToken(req,res){
    res.set('Cache-Control','private, no-store');
    res.set('Vary','Authorization');
    const reply=(status,code)=>res.status(status).json({ok:false,code});
    if(enabled!==true||typeof issue!=='function'||typeof isActiveAuthor!=='function')return reply(503,'LEARNING_DISABLED');
    const user=req.user;
    if(user?.type!=='reader'||!validLearningSubject(user.user_id)||!user.session_id||!user.device_id||!user.jwt_id||!Number.isSafeInteger(user.exp))return reply(401,'LEARNING_UNAUTHORIZED');
    // No caller-provided identity, word, manuscript, or episode data is accepted.
    if(req.body!=null&&(typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).length!==0))return reply(400,'LEARNING_INVALID_REQUEST');
    try{
      if(await isActiveAuthor(user.user_id)!==true)return reply(403,'LEARNING_AUTHOR_REQUIRED');
      const data=issue({subject:user.user_id,sessionExpiresAt:user.exp});
      return res.status(200).json({ok:true,data});
    }catch{return reply(503,'LEARNING_UNAVAILABLE');}
  };
}
export function createActiveAuthorCheck(supabase){
  if(typeof supabase?.from!=='function')throw Error('Database client required');
  return async subject=>{
    const {data,error}=await supabase.from('author_pages').select('id').eq('user_id',subject).eq('status','active').limit(1);
    if(error||!Array.isArray(data))throw Error('Author eligibility unavailable');
    return data.length>0;
  };
}
