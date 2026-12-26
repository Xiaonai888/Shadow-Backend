import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { targets } from './protectionHistoryFinalPatch.mjs'
import { preflight } from './protectionHistoryPreflight.mjs'
const root=new URL('../',import.meta.url)
try {
 preflight(root)
 const args=process.argv.slice(2)
 if(args.some(a=>a!=='--apply'))throw Error('Only --apply is supported')
 const changes=targets.map(([path,patch])=>{const url=new URL(path,root),old=readFileSync(url,'utf8');return {path,url,old,next:patch(old)}})
 const tmp=mkdtempSync(join(tmpdir(),'protection-check-'))
 try {for(const [i,c] of changes.entries()){const file=join(tmp,i+'.mjs');writeFileSync(file,c.next);const result=spawnSync(process.execPath,['--check',file],{encoding:'utf8'});if(result.status!==0)throw Error('Syntax check failed: '+c.path+' '+result.stderr)}}finally{rmSync(tmp,{recursive:true,force:true})}
 if(args.includes('--apply')){const written=[];try{for(const c of changes){if(readFileSync(c.url,'utf8')!==c.old)throw Error('Concurrent change: '+c.path);if(c.old!==c.next){written.push(c);writeFileSync(c.url,c.next)}}}catch(e){for(const c of written.reverse())writeFileSync(c.url,c.old);throw e}}
 for(const c of changes)console.log(c.path,c.old===c.next?'already integrated':args.includes('--apply')?'updated':'ready')
 console.log('No database or deployment action performed.')
}catch(e){console.error(e.message);process.exitCode=1}
