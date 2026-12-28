import {supabase} from '../src/config/supabase.js'
import {createContentTrafficService} from '../src/growthAnalysis/contentTraffic.service.js'
const service=createContentTrafficService({db:supabase})
try {console.log(JSON.stringify(await service.read(),null,2))} catch(e){console.error(e.code??e.message,e.stage,e.dbCode);process.exitCode=1}
