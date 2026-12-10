// Matches Batch 55/56 SQL contracts. AI output is untrusted data, never commands.
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const km=/^[\u1780-\u17d3\u17d7\u17dd]+$/u;
const letter=/[\u1780-\u17b3]/u;
export const isUuid=v=>typeof v==='string'&&UUID.test(v);
const exact=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function validWord(language,word,{replacement=false}={}){
  if(typeof word!=='string'||word!==word.normalize('NFC'))return false;
  if(language==='en')return (replacement?/^[a-z]{1,64}$/u:/^[a-z]{3,64}$/u).test(word);
  return language==='km'&&word.length>=2&&word.length<=64&&km.test(word)&&letter.test(word);
}
const key=x=>`${x.language}:${x.word}`;
export function validateClaim(v){
  if(v?.schema!==1)throw Error('Invalid claim');
  if(['empty','not_due'].includes(v.status)&&exact(v,['schema','status']))return v;
  if(!exact(v,['schema','status','runId','words'])||v.status!=='claimed'||!isUuid(v.runId)||!Array.isArray(v.words)||v.words.length<1||v.words.length>100)throw Error('Invalid claim');
  const seen=new Set();
  for(const w of v.words){if(!exact(w,['language','word'])||!validWord(w.language,w.word)||seen.has(key(w)))throw Error('Invalid candidate');seen.add(key(w));}
  return {schema:1,status:'claimed',runId:v.runId,words:v.words.map(({language,word})=>({language,word}))};
}
export function validateResults(value,words){
  if(!Array.isArray(value)||value.length!==words.length)throw Error('Invalid results');
  const expected=new Set(words.map(key)),seen=new Set();
  const out=value.map(x=>{
    if(!exact(x,['language','word','kind','replacement'])||!validWord(x.language,x.word)||!expected.has(key(x))||seen.has(key(x))||!['word','correction','unknown'].includes(x.kind))throw Error('Invalid result');
    seen.add(key(x));
    if(x.kind==='correction'){
      if(!validWord(x.language,x.replacement,{replacement:true})||x.replacement===x.word)throw Error('Invalid replacement');
    }else if(x.replacement!==null)throw Error('Unexpected replacement');
    return {language:x.language,word:x.word,kind:x.kind,replacement:x.replacement};
  });
  // Never suggest another candidate identified as incorrect as a correction target.
  const incorrect=new Set(out.filter(x=>x.kind==='correction').map(key));
  for(const x of out)if(x.kind==='correction'&&incorrect.has(`${x.language}:${x.replacement}`)){x.kind='unknown';x.replacement=null;}
  return out;
}
export function validateFinish(v){
  if(!exact(v,['schema','status','draftCount','reviewCount'])||v.schema!==1||!['completed','failed','expired'].includes(v.status)||![v.draftCount,v.reviewCount].every(n=>Number.isInteger(n)&&n>=0&&n<=100))throw Error('Invalid finish');
  return v;
}
export async function readJson(response,limit=262144){
  if(!response.ok){await response.body?.cancel?.().catch(()=>{});throw Error('Upstream unavailable');}
  if(!response.body)throw Error('Missing response');
  const r=response.body.getReader(),parts=[];let size=0;
  try{while(true){const {done,value}=await r.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error('Response too large');parts.push(value);}}finally{await r.cancel().catch(()=>{});}
  const bytes=new Uint8Array(size);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.byteLength;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
