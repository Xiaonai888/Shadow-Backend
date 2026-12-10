// Literal validators copied from the Shadow Web dictionary runtime. No third-party execution or regex input.
const validateKM = (() => {
// Local rule pack validation. Literal rules only: no executable code or regex from Admin.
const MAX_TEXT_LENGTH = 250000;
const MAX_ISSUES = 1000;
const KH_WORD = /^[\u1780-\u17D3\u17D7\u17DD\u200C\u200D]+$/u;
const KH_LETTER = /[\u1780-\u17B3]/u;
const isWord = w => KH_WORD.test(w) && KH_LETTER.test(w);
const KH_CHAR = /[\u1780-\u17D3\u17D7\u17DD]/u;
const BOUNDARY = /[\p{L}\p{M}\p{N}\u17D7\u200C\u200D]/u;
const validText = (s, max) => typeof s === 'string' && s.trim() === s && s.length > 0 && s.length <= max && !/[\u0000-\u001f\u007f]/u.test(s);
function list(value, limit, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > limit) throw new Error(`Invalid ${label}`);
  return value;
}
function prepareKhmerOptions(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('Invalid Khmer options');
  const allowedWords = new Set();
  for (const w of list(options.allowedWords, 20000, 'allowed words')) {
    if (!validText(w, 128) || !isWord(w)) throw new Error('Invalid allowed word');
    allowedWords.add(w.normalize('NFC'));
  }
  const corrections = new Map();
  for (const r of list(options.corrections, 20000, 'corrections')) {
    if (!validText(r?.wrong, 128) || !validText(r?.correct, 128) || !isWord(r.wrong) || !isWord(r.correct) || r.wrong.normalize('NFC') === r.correct.normalize('NFC')) throw new Error('Invalid spelling correction');
    const wrong = r.wrong.normalize('NFC'), correct = r.correct.normalize('NFC');
    if (corrections.has(wrong) && corrections.get(wrong).correct !== correct) throw new Error(`Conflicting correction: ${wrong}`);
    const old = corrections.get(wrong);
    corrections.set(wrong, {wrong, correct, safe: r.safe === true && (!old || old.safe)});
  }
  for (const r of corrections.values()) {
  if (corrections.has(r.correct)) {
    throw new Error(
      `Correction target is also marked wrong: ${r.correct}`
    );
  }
}

const grammarRules = new Map();
  for (const r of list(options.grammarRules, 2000, 'grammar rules')) {
    if (!validText(r?.wrong, 256) || !validText(r?.correct, 256) || !KH_CHAR.test(r.wrong) || !KH_CHAR.test(r.correct) || r.wrong === r.correct) throw new Error('Invalid grammar rule');
    if (grammarRules.has(r.wrong) && grammarRules.get(r.wrong).correct !== r.correct) throw new Error(`Conflicting grammar rule: ${r.wrong}`);
    grammarRules.set(r.wrong, {wrong:r.wrong, correct:r.correct});
  }
  const maxIssues = options.maxIssues ?? MAX_ISSUES;
  if (!Number.isInteger(maxIssues) || maxIssues < 1 || maxIssues > MAX_ISSUES) throw new Error('Invalid issue limit');
  return {spelling:options.spelling !== false, grammar:options.grammar !== false, unknown:options.unknown !== false, allowedWords:[...allowedWords], corrections:[...corrections.values()], grammarRules:[...grammarRules.values()], maxIssues};
}

return prepareKhmerOptions;
})();
const validateEN = (() => {
// Local-only options; Admin data is literal, never executable regex or code.
const MAX_TEXT_LENGTH=250000;
const ENGLISH_VERSION='harper-2.4.0-shadow-v1';
const word=/^[\p{Script=Latin}\p{M}]+(?:['’-][\p{Script=Latin}\p{M}]+)*$/u;
const phrase=/^[\p{Script=Latin}\p{M}0-9 .,'’!?;:\-]+$/u;
const valid=(v,max,pattern)=>typeof v==='string'&&v.length>0&&v.length<=max&&v===v.trim()&&pattern.test(v);
function list(v,max){if(v===undefined)return [];if(!Array.isArray(v)||v.length>max)throw Error('Invalid English rule list');return v;}
function prepareEnglishOptions(o={}){
  if(!o||typeof o!=='object'||Array.isArray(o))throw Error('Invalid English options');
  const allowedWords=[...new Set(list(o.allowedWords,20000).map(w=>{if(!valid(w,128,word))throw Error('Invalid English allowed word');return w.normalize('NFC');}))].sort();
  const parse=(items,max,pattern,length)=>{
    const m=new Map();for(const r of list(items,max)){
      if(!valid(r?.wrong,length,pattern)||!valid(r?.correct,length,pattern)||r.wrong===r.correct)throw Error('Invalid English correction');
      const old=m.get(r.wrong);if(old&&old.correct!==r.correct)throw Error('Conflicting English correction');
      m.set(r.wrong,{wrong:r.wrong,correct:r.correct,safe:r.safe===true&&(!old||old.safe)});
    }return [...m.values()];
  };
  const maxIssues=o.maxIssues??1000;if(!Number.isInteger(maxIssues)||maxIssues<1||maxIssues>1000)throw Error('Invalid English issue limit');
  return {spelling:o.spelling!==false,grammar:o.grammar!==false,unknown:o.unknown!==false,allowedWords,corrections:parse(o.corrections,20000,word,128),grammarRules:parse(o.grammarRules,2000,phrase,256),maxIssues};
}

return prepareEnglishOptions;
})();

export class DictionaryError extends Error {
  constructor(message, status=400, code='DICTIONARY_INVALID') { super(message); this.name='DictionaryError'; this.status=status; this.code=code; }
}
const invalid=(message)=>{throw new DictionaryError(message);};
export const LANGUAGES=Object.freeze(['km','en']);
export const KINDS=Object.freeze(['word','correction','grammar']);
export const REVIEW_STATUSES=Object.freeze(['draft','approved','rejected']);
export const MAX_RELEASE_BYTES=8*1024*1024;
export function object(value){if(!value||typeof value!=='object'||Array.isArray(value))invalid('Expected object');return value;}
export function enumValue(value,choices,label){if(!choices.includes(value))invalid(`Invalid ${label}`);return value;}
export function revision(value){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)invalid('Invalid revision or generation');return value;}
export function uuid(value){if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(value))invalid('Invalid entry or release ID');return value.toLowerCase();}
export function actor(value){if(typeof value!=='string'||value.trim()!==value||!value||value.length>200||/[\p{Cc}]/u.test(value))invalid('Invalid authenticated admin identity');return value;}
export function note(value=''){if(typeof value!=='string'||value.length>2000||value.includes('\u0000'))invalid('Invalid note');return value;}
function text(value,max){if(typeof value!=='string'||!value.length||value.length>max||value.trim()!==value||/[\p{Cc}]/u.test(value))invalid('Invalid dictionary text');return value.normalize('NFC');}
function boolean(value,label){if(typeof value!=='boolean')invalid(`Invalid ${label}`);return value;}
export function validateOptions(language,options){enumValue(language,LANGUAGES,'language');try{return (language==='km'?validateKM:validateEN)(options);}catch(error){invalid(error.message);}}
export function validateEntry(input){
  const x=object(input), language=enumValue(x.language,LANGUAGES,'language'),kind=enumValue(x.kind,KINDS,'kind');
  const limit=kind==='grammar'?256:128,source=text(x.source,limit),replacement=kind==='word'?null:text(x.replacement,limit);
  const safe=boolean(x.safe??false,'safe'),enabled=boolean(x.enabled??true,'enabled');
  if(kind==='word'&&x.replacement!=null)invalid('Word entries cannot have a replacement');
  if(kind!=='correction'&&safe)invalid('Only spelling corrections may be safe');
  if(replacement===source)invalid('Source and replacement must differ');
  const rule={wrong:source,correct:replacement,safe};
  validateOptions(language,kind==='word'?{allowedWords:[source]}:kind==='correction'?{corrections:[rule]}:{grammarRules:[rule]});
  return {language,kind,source,replacement,safe,enabled,note:note(x.note)};
}
export function validateStoredEntry(row){return validateEntry({language:row.language,kind:row.kind,source:row.source_text,replacement:row.replacement_text,safe:row.safe,enabled:row.enabled,note:row.note});}
export function validateList(input={}){object(input);const limit=input.limit??50,offset=input.offset??0;if(!Number.isSafeInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0||offset>100000)invalid('Invalid pagination');const out={limit,offset};for(const [field,choices] of [['language',LANGUAGES],['kind',KINDS],['reviewStatus',REVIEW_STATUSES]])if(input[field]!=null)out[field]=enumValue(input[field],choices,field);return out;}
