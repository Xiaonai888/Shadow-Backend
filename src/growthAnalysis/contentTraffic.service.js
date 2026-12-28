import {validateCompletedDay,yesterday,GROWTH_POLICY} from './growthConfig.js'
import {createGrowthTask,checkedGrowthQuery} from './dailySnapshot.service.js'
const keys=['no_referrer','social','search','other']
export function normalizeContentTraffic(row,day){
 const valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000
 if(row?.date!==day||!['observed','partial'].includes(row.content_status)||!['observed','partial'].includes(row.traffic_status))throw Error('GROWTH_CONTENT_INVALID')
 const content=row.content_status==='observed', traffic=row.traffic_status==='observed'
 if(content?(!valid(row.new_episodes)||!valid(row.publishing_authors)||row.publishing_authors>row.new_episodes):(row.new_episodes!==null||row.publishing_authors!==null))throw Error('GROWTH_CONTENT_INVALID')
 const sources=row.traffic_sources
 if(traffic?(!valid(row.visitor_sessions)||!sources||Array.isArray(sources)||typeof sources!=='object'||Object.keys(sources).some(k=>!keys.includes(k)||!valid(sources[k]))||Object.values(sources).reduce((a,b)=>a+b,0)!==row.visitor_sessions):(row.visitor_sessions!==null||sources!==null))throw Error('GROWTH_TRAFFIC_INVALID')
 return Object.freeze({date:day,new_episodes:row.new_episodes,publishing_authors:row.publishing_authors,visitor_sessions:row.visitor_sessions,traffic_sources:traffic?Object.freeze(Object.fromEntries(keys.map(k=>[k,sources[k]??0]))):null,content_status:row.content_status,traffic_status:row.traffic_status})
}
export function createContentTrafficService({db,clock=Date.now}={}){
 const task=createGrowthTask('content_traffic',clock),cache=new Map()
 return {read(day=yesterday(clock())){validateCompletedDay(day,clock());const hit=cache.get(day);if(hit&&hit.until>clock())return Promise.resolve(hit.value);return task(day,async signal=>{const row=await checkedGrowthQuery(db.rpc('get_shadow_growth_content_traffic_v1',{p_day:day}),'content_traffic',signal);const value=normalizeContentTraffic(row,day);cache.delete(day);cache.set(day,{value,until:clock()+GROWTH_POLICY.cacheTtlMs});while(cache.size>3)cache.delete(cache.keys().next().value);return value})}}
}
