import { supabase } from '../config/supabase.js'
let cache, pending
const TTL = 15 * 60 * 1000
export async function getEpisodeViewReport(req,res) {
  res.set('Cache-Control','private, no-store')
  try {
    if (!cache || cache.expires <= Date.now()) {
      if (!pending) pending = (async () => {
        const {data,error} = await supabase.from('episode_view_integrity_daily_reports').select('report_day,checked_at,report').order('report_day',{ascending:false}).limit(1).maybeSingle()
        if(error) throw error
        cache = {data,expires:Date.now()+TTL}
      })().finally(()=>{pending=null})
      await pending
    }
    return res.json({ok:true,report:cache.data})
  } catch(error) {
    console.error('VIEW_REPORT_READ_FAILED',error?.code)
    return res.status(503).json({ok:false,message:'Daily report unavailable'})
  }
}
