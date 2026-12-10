// Admin-only learning control plane; never accept identity from the body.
export const LEARNING_STATUSES=Object.freeze(['pending','learning','review','known','rejected']);
export const RUN_STATUSES=Object.freeze(['running','completed','failed','expired']);
export class LearningAdminError extends Error {
  constructor(message,status=400,code='DICTIONARY_LEARNING_INVALID'){super(message);this.status=status;this.code=code;}
}
const fail=()=>{throw new LearningAdminError('Invalid learning request.');};
export function learningAdminActor(req){const a=req?.admin;if(a?.role!=='owner'||typeof a.admin_id!=='string'||!a.admin_id.trim()||a.admin_id!==a.admin_id.trim()||a.admin_id.length>200||/[\u0000-\u001f\u007f]/u.test(a.admin_id))throw new LearningAdminError('Owner access required.',403,'DICTIONARY_OWNER_REQUIRED');return a.admin_id;}
function int(v,fallback,max,min=0){if(v===undefined)return fallback;if(typeof v!=='string'||!/^\d{1,6}$/.test(v))fail();const n=Number(v);if(n<min||n>max)fail();return n;}
function choice(v,values){if(v===undefined)return null;if(!values.includes(v))fail();return v;}
function checkKeys(o,keys){if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).some(k=>!keys.includes(k)))fail();}
export function learningListQuery(q={},kind='queue'){
  if(kind!=='queue'&&kind!=='runs')fail();
  checkKeys(q,kind==='queue'?['limit','offset','language','status']:['limit','offset','status']);
  const base={limit:int(q.limit,50,100,1),offset:int(q.offset,0,20000),status:choice(q.status,kind==='queue'?LEARNING_STATUSES:RUN_STATUSES)};
  return kind==='queue'?{...base,language:choice(q.language,['km','en'])}:base;
}
export function learningResolution(body){
  checkKeys(body,['language','word','action']);
  const {language,word,action}=body;
  if(typeof word!=='string'||word!==word.normalize('NFC')||!['resolve','dismiss'].includes(action))fail();
  if(!(language==='en'&&/^[a-z]{3,64}$/.test(word)||language==='km'&&word.length>=2&&word.length<=64&&/^[\u1780-\u17d3\u17d7\u17dd]+$/u.test(word)&&/[\u1780-\u17b3]/u.test(word)))fail();
  return {language,word,action};
}
