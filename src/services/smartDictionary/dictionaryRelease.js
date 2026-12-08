import {createHash} from 'node:crypto';
import {DictionaryError, LANGUAGES, MAX_RELEASE_BYTES, object, validateOptions, validateEntry, uuid, revision} from './dictionaryValidation.js';
const fail=message=>{throw new DictionaryError(message,422,'DICTIONARY_RELEASE_INVALID');};
function exactKeys(value,keys){object(value);if(Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))fail('Unexpected release fields');}
const sort=(a,b)=>a<b?-1:a>b?1:0;
function rows(value,max){if(!Array.isArray(value)||value.length>max)fail('Release exceeds entry limit');return value;}
// Canonicalize the exact public schema; notes, admin IDs and manuscript data cannot enter it.
export function validateReleasePayload(payload){
  exactKeys(payload,['schema','km','en']);if(payload.schema!==1)fail('Unsupported dictionary schema');
  const out={schema:1};
  for(const l of LANGUAGES){
    const source=payload[l];exactKeys(source,['allowedWords','corrections','grammarRules']);
    const words=rows(source.allowedWords,19000).map(w=>validateEntry({language:l,kind:'word',source:w}).source);
    const corrections=rows(source.corrections,20000).map(r=>{exactKeys(r,['wrong','correct','safe']);const x=validateEntry({language:l,kind:'correction',source:r.wrong,replacement:r.correct,safe:r.safe});if(typeof r.safe!=='boolean')fail('Invalid safe flag');return {wrong:x.source,correct:x.replacement,safe:x.safe};});
    const grammarRules=rows(source.grammarRules,2000).map(r=>{exactKeys(r,['wrong','correct']);const x=validateEntry({language:l,kind:'grammar',source:r.wrong,replacement:r.correct});return {wrong:x.source,correct:x.replacement};});
    const key=w=>l==='en'?w.toLowerCase():w;
    for(const values of [words,corrections.map(r=>r.wrong),grammarRules.map(r=>r.wrong)])if(new Set(values.map(key)).size!==values.length)fail('Duplicate normalized rule');
    const allowed=new Set(words.map(key));if(corrections.some(r=>allowed.has(key(r.wrong))))fail('A word cannot also be a spelling correction source');
    out[l]={allowedWords:words.sort(sort),corrections:corrections.sort((a,b)=>sort(a.wrong,b.wrong)),grammarRules:grammarRules.sort((a,b)=>sort(a.wrong,b.wrong))};
    validateOptions(l,out[l]);
  }
  if(Buffer.byteLength(JSON.stringify(out))>MAX_RELEASE_BYTES)fail('Release exceeds 8 MiB');
  return out;
}
export function buildReleaseArtifact({releaseId,draftRevision,payload}){
  const id=uuid(releaseId),rev=revision(draftRevision),checked=validateReleasePayload(payload);
  const bytes=Buffer.from(JSON.stringify(checked)+'\n','utf8');if(bytes.length>MAX_RELEASE_BYTES)fail('Release exceeds 8 MiB');
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const counts=Object.fromEntries(LANGUAGES.map(l=>[l,{words:checked[l].allowedWords.length,corrections:checked[l].corrections.length,grammar:checked[l].grammarRules.length}]));
  return {releaseId:id,draftRevision:rev,sha256,byteLength:bytes.length,objectKey:`smart-dictionary/releases/${id}/${sha256}.json`,counts,bytes};
}
export function releaseReport(artifact){const {bytes,...report}=artifact;return report;}
