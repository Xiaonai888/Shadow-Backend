// Rolling completed Cambodia days, not calendar weeks/months.
export const PERIODS=Object.freeze({daily:1,weekly:7,monthly:30})
export function periodDays(period){if(!Object.hasOwn(PERIODS,period))throw new RangeError('GROWTH_INVALID_PERIOD');return PERIODS[period]}
export function summarizeDays(rows,expected){
 if(!Array.isArray(rows)||rows.length>expected||new Set(rows.map(r=>r.date)).size!==rows.length)throw new Error('GROWTH_INVALID_REPORT_ROWS')
 const fields=['active_readers','registrations','new_readers','returning_readers','recovered_readers'];
 return Object.fromEntries(fields.map(key=>{const values=rows.map(r=>r.reader_metrics?.[key]);const observed=values.filter(v=>Number.isSafeInteger(v)&&v>=0);return [key,{observed_days:observed.length,expected_days:expected,mean:observed.length===expected?observed.reduce((a,b)=>a+b,0)/expected:null}]}))
}
