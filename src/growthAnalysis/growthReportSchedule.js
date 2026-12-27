import {isDay} from './growthConfig.js'
// Run rolling weekly/monthly reports on Monday and the first local day.
export function dueGrowthPeriods(day){
 if(!isDay(day)) throw new RangeError('GROWTH_INVALID_DATE')
 const periods=[]
 if(new Date(day+'T00:00:00Z').getUTCDay()===1) periods.push('weekly')
 if(day.endsWith('-01')) periods.push('monthly')
 return periods
}
