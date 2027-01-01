import {uuid,LibraryError} from './database.js';
export function validateMutation(action,input){
 const fail=()=>{throw new LibraryError('AIC_INVALID_INPUT',400)};
 if(!['edit','archive'].includes(action)||!input||typeof input!=='object'||Array.isArray(input))fail();
 const allowed=['id','expectedRevision',...(action==='edit'?['title','caption','body']:[])];
 if(Object.keys(input).some(k=>!allowed.includes(k)))fail();
 const id=uuid(input.id),revision=input.expectedRevision;
 if(!Number.isInteger(revision)||revision<1||revision>=2147483647)fail();
 const result={p_id:id,p_revision:revision,p_action:action};
 if(action==='edit'){
 for(const [k,max] of [['title',200],['caption',4000],['body',20000]]){const v=input[k];if(typeof v!=='string'||v.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v))fail();result['p_'+k]=v.trim()}
 if(!result.p_title&&!result.p_caption&&!result.p_body)fail();
 }
 return result;
}
