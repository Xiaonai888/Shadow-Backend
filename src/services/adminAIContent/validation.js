import { LANGUAGES, SOURCES, STATES, normalizeCategory, libraryScope } from './model.js';
export class AIContentValidationError extends Error {
  constructor(code){super(code);this.code=code;this.status=400;}
}
const fail=code=>{throw new AIContentValidationError(code)};
const isObject=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const keys=(value,allowed)=>{if(!isObject(value)||Object.keys(value).some(key=>!allowed.includes(key)))fail('AIC_INVALID_INPUT');};
const clean=(value,max)=>{if(typeof value!=='string'||value.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value))fail('AIC_INVALID_TEXT');return value.trim();};
export function validateCategory(input){
  keys(input,['id','label']);
  try{return normalizeCategory(input)}catch{fail('AIC_INVALID_CATEGORY')}
}
export function validateLibraryInput(input){
  keys(input,['language','categoryId','source','title','caption','body','imageKey']);
  const {language,categoryId,source}=input;
  if(!libraryScope({language,categoryId,source}))fail('AIC_INVALID_SCOPE');
  const title=clean(input.title||'',200), caption=clean(input.caption||'',4000), body=clean(input.body||'',20000);
  if(!title && !caption && !body)fail('AIC_EMPTY_CONTENT');
  // Do not trust arbitrary external URLs or an unverified R2 object reference.
  if(input.imageKey!=null)fail('AIC_MEDIA_PROOF_REQUIRED');
  return Object.freeze({language,categoryId,source,title,caption,body,imageKey:null,status:'DRAFT'});
}
export function validateLibraryQuery(input={}){
  keys(input,['language','categoryId','source','status','limit','cursor']);
  if(input.language!==undefined&&!LANGUAGES.includes(input.language))fail('AIC_INVALID_SCOPE');
  if(input.source!==undefined&&!SOURCES.includes(input.source))fail('AIC_INVALID_SCOPE');
  if(input.status!==undefined&&!STATES.includes(input.status))fail('AIC_INVALID_STATUS');
  if(input.categoryId!==undefined){try{validateCategory({id:input.categoryId,label:'Category'})}catch{fail('AIC_INVALID_SCOPE')}}
  const limit=input.limit===undefined?20:Number(input.limit);
  if(!Number.isSafeInteger(limit)||limit<1||limit>50)fail('AIC_INVALID_LIMIT');
  if(input.cursor!==undefined&&(typeof input.cursor!=='string'||input.cursor.length>160))fail('AIC_INVALID_CURSOR');
  return Object.freeze({language:input.language??null,categoryId:input.categoryId??null,source:input.source??null,status:input.status??null,limit,cursor:input.cursor??null});
}
