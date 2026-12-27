import {shiftDay} from './growthConfig.js'
const keys=['active_readers','registrations','new_readers','returning_readers','recovered_readers']
export function buildGrowthTrend(rows,end,days){
 if(![1,7,30].includes(days)||!Array.isArray(rows)||rows.length>90)throw new RangeError('GROWTH_INVALID_TREND')
 const byDate=new Map();for(const row of rows){if(byDate.has(row.date))throw new Error('GROWTH_DUPLICATE_SNAPSHOT');byDate.set(row.date,row)}
 return Array.from({length:days},(_,i)=>{const date=shiftDay(end,i+1-days),row=byDate.get(date);return {date,coverage:row?.coverage==='observed_history'?'observed_history':row?'partial':'missing',...Object.fromEntries(keys.map(k=>{const v=row?.reader_metrics?.[k];return [k,Number.isSafeInteger(v)&&v>=0?v:null]}))}})
}
