export const MAX_REQUEST_BYTES=8192;
export const MAX_WORDS=20;
export const isBatchId=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(v);
export function exact(v,keys){return !!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));}
export function validateBatch(v){
  if(!exact(v,['schema','batchId','words'])||v.schema!==1||!isBatchId(v.batchId)||!Array.isArray(v.words)||v.words.length<1||v.words.length>MAX_WORDS)throw Error('Invalid batch');
  const seen=new Set();
  const words=v.words.map(x=>{
    if(!exact(x,['language','word'])||typeof x.word!=='string'||x.word!==x.word.normalize('NFC'))throw Error('Invalid word');
    const {language,word}=x;
    const valid=language==='en'&&/^[a-z]{3,64}$/u.test(word)||language==='km'&&word.length>=2&&word.length<=64&&/^[\u1780-\u17d3\u17d7\u17dd]+$/u.test(word)&&/[\u1780-\u17b3]/u.test(word);
    const key=`${language}:${word}`;
    if(!valid||seen.has(key))throw Error('Invalid or duplicate word');seen.add(key);return {language,word};
  });
  return {schema:1,batchId:v.batchId.toLowerCase(),words};
}
export async function readBoundedJson(response,limit=MAX_REQUEST_BYTES){
  const len=response.headers.get('content-length');if(len!==null&&(!/^\d+$/u.test(len)||Number(len)>limit))throw Error('Body too large');
  const reader=response.body?.getReader();if(!reader)throw Error('Body required');let n=0;const parts=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>limit)throw Error('Body too large');parts.push(value);}}finally{await reader.cancel().catch(()=>{});}
  const bytes=new Uint8Array(n);let i=0;for(const part of parts){bytes.set(part,i);i+=part.length;}
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
