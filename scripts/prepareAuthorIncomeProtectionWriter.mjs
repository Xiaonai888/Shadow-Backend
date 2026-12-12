// Optional helper, run from Shadow-Backend root. No deployment or database calls.
// Prints planned edits unless --apply is supplied. Refuses changed/unknown anchors.
import { readFileSync, writeFileSync } from 'node:fs'
const path='src/services/authorRevenue.service.js'
const original=readFileSync(path,'utf8')
const importAnchor="import { supabase } from '../config/supabase.js'"
const importNew=importAnchor+"\nimport { authorIncomeProtectionCutoff, insertProtectedAuthorEarnings } from './authorIncomeProtectionWriter.service.js'"
const writerAnchor='  if (sellerEpisodeAccountingReady()) {\n    return insertSellerAuthorEarnings(supabase, rows)\n  }'
const writerNew='  const protectionCutoff = authorIncomeProtectionCutoff()\n  if (protectionCutoff) {\n    return insertProtectedAuthorEarnings(supabase, rows, protectionCutoff)\n  }\n\n'+writerAnchor
if(original.includes('authorIncomeProtectionWriter.service.js'))throw new Error('Writer already imported; inspect existing integration')
let next=original
for(const [anchor,replacement] of [[importAnchor,importNew],[writerAnchor,writerNew]]){
  if(next.split(anchor).length!==2)throw new Error('Expected exactly one matching anchor; no changes written')
  next=next.replace(anchor,replacement)
}
if(process.argv.includes('--apply')){writeFileSync(path,next);console.log('Applied only two anchored edits. Review git diff; feature remains off by default.')}
else console.log('Dry run OK. Two matching anchors; no files changed. Use --apply only after review.')
