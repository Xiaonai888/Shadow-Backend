import {LANGUAGES,slugPattern,MODES,MIX_STRATEGIES,SCHEDULE_MODES} from './model.js';
import {LibraryError} from './database.js';
const fail=()=>{throw new LibraryError('AIC_INVALID_SETTINGS',400)};
const int=(v,a,b)=>Number.isInteger(v)&&v>=a&&v<=b;
const time=v=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const unique=(v,max,check)=>Array.isArray(v)&&v.length>0&&v.length<=max&&v.every(check)&&new Set(v).size===v.length;
export function scope(language,categoryId){if(!LANGUAGES.includes(language)||typeof categoryId!=='string'||!slugPattern.test(categoryId))fail();return {language,category_id:categoryId}}
export function settingsInput(v){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!['expectedRevision','sourceMode','mixStrategy','aiRatio','allowFallback','dailyLimit','schedule'].includes(k)))fail();
 const {expectedRevision,sourceMode,mixStrategy,aiRatio,allowFallback,dailyLimit,schedule:s}=v;
 if(!int(expectedRevision,0,2147483646)||!MODES.includes(sourceMode)||!MIX_STRATEGIES.includes(mixStrategy)||!int(aiRatio,1,9)||typeof allowFallback!=='boolean'||(sourceMode!=='MIX'&&allowFallback)||!int(dailyLimit,1,24))fail();
 if(!s||typeof s!=='object'||Array.isArray(s)||!SCHEDULE_MODES.includes(s.mode)||typeof s.timezone!=='string'||s.timezone.length>80)fail();
 try{new Intl.DateTimeFormat('en',{timeZone:s.timezone})}catch{fail()}
 const schedule={mode:s.mode,timezone:s.timezone};
 if(s.mode==='SINGLE'){if(typeof s.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s.date)||!Number.isFinite(Date.parse(s.date))||new Date(s.date).toISOString().slice(0,10)!==s.date||!time(s.startTime))fail();Object.assign(schedule,{date:s.date,startTime:s.startTime})}
 if(s.mode==='INTERVAL'){if(!time(s.startTime)||!int(s.intervalHours,1,168))fail();Object.assign(schedule,{startTime:s.startTime,intervalHours:s.intervalHours})}
 if(['DAILY','WEEKLY'].includes(s.mode)){if(!unique(s.times,24,time)||s.times.length>dailyLimit)fail();schedule.times=[...s.times].sort()}
 if(s.mode==='WEEKLY'){if(!unique(s.days,7,d=>['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].includes(d)))fail();schedule.days=[...s.days]}
 return {expectedRevision,patch:{source_mode:sourceMode,mix_strategy:mixStrategy,ai_ratio:aiRatio,allow_fallback:allowFallback,daily_limit:dailyLimit,schedule}};
}
