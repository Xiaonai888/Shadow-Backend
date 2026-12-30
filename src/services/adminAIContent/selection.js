import { MODES, MIX_STRATEGIES } from './model.js';
import { AIContentValidationError } from './validation.js';
const fail=()=>{throw new AIContentValidationError('AIC_SELECTION_INVALID')};
const eligible=(rows,source)=>{
  if(!Array.isArray(rows))fail();
  return rows.filter(row=>row&&row.source===source&&row.status==='READY'&&typeof row.id==='string'&&typeof row.created_at==='string')
    .sort((a,b)=>a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));
};
// Pure, preview-only selector. Live claim/locking and dedup MUST be done by SQL before publishing.
export function selectPreview({items=[],mode='MIX',strategy='ALTERNATE',lastSource=null,ratio=1,allowFallback=false,language,categoryId}={}){
  if(!MODES.includes(mode)||!MIX_STRATEGIES.includes(strategy)||!['AI','MANUAL',null].includes(lastSource)||typeof allowFallback!=='boolean'||!Number.isInteger(ratio)||ratio<1||ratio>9||typeof language!=='string'||typeof categoryId!=='string')fail();
  const scoped=items.filter(row=>row&&row.language===language&&row.category_id===categoryId);
  const ai=eligible(scoped,'AI'),manual=eligible(scoped,'MANUAL');
  if(mode==='AI')return ai[0]??null;
  if(mode==='MANUAL')return manual[0]??null;
  let first;
  if(strategy==='MANUAL_FIRST')first='MANUAL';
  else if(strategy==='AI_FIRST')first='AI';
  else if(strategy==='ALTERNATE')first=lastSource==='MANUAL'?'AI':'MANUAL';
  else first=lastSource==='AI'?'MANUAL':'AI'; // RATIO is a preview only; exact ratio needs durable counters.
  const picked=(first==='AI'?ai:manual)[0];
  if(picked)return picked;
  return allowFallback?(first==='AI'?manual:ai)[0]??null:null;
}
