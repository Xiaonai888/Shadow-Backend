import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8',maxBuffer:32*1024*1024});
const file='feature-sync/api-changes.json';
function validate(doc){
 if(doc.schemaVersion!==1||doc.repository!=='Xiaonai888/Shadow-Backend'||!Array.isArray(doc.changes)) throw Error('Invalid declaration ledger');
 const ids=new Set();
 for(const c of doc.changes){
  if(!c||typeof c.changeId!=='string'||! /^[A-Za-z0-9_-]{1,120}$/.test(c.changeId)||ids.has(c.changeId)||typeof c.featureId!=='string'||! /^[A-Z0-9_-]{1,120}$/.test(c.featureId)||!['feature','bugfix','ui','performance','security','removal','internal'].includes(c.kind)||!['required','review','none'].includes(c.appImpact)||typeof c.summary!=='string'||!c.summary.trim()||!Array.isArray(c.paths)||!c.paths.length||c.paths.some(p=>typeof p!=='string'||!p||p.startsWith('/')||p.split('/').includes('..'))||typeof c.tests!=='string'||!c.tests.trim()) throw Error('Invalid or duplicate change record');
  ids.add(c.changeId);
 }
 return doc.changes;
}
const current=validate(JSON.parse(fs.readFileSync(file,'utf8')));
const base=process.argv[2];
if(base){
 if(!/^[a-f0-9]{40}$/.test(base)) throw Error('Invalid base SHA');
 git('merge-base','--is-ancestor',base,'HEAD');
 const paths=git('diff','--name-only','--no-renames','-z',base,'HEAD').split('\0').filter(Boolean);
 let old=[];
 if(git('ls-tree','--name-only',base,'--',file).trim()) old=validate(JSON.parse(git('show',`${base}:${file}`)));
 const byId=new Map(current.map(c=>[c.changeId,c]));
 for(const c of old) if(JSON.stringify(byId.get(c.changeId))!==JSON.stringify(c)) throw Error('Historical declaration changed or removed');
 const oldIds=new Set(old.map(c=>c.changeId));
 const added=current.filter(c=>!oldIds.has(c.changeId));
 const covered=new Set(added.flatMap(c=>c.paths));
 const missing=paths.filter(p=>!p.startsWith('feature-sync/')&&p!=='scripts/feature-sync-check.mjs'&&p!=='.github/workflows/feature-sync.yml'&&!covered.has(p));
 console.log(JSON.stringify({base,head:git('rev-parse','HEAD').trim(),changedPaths:paths,added,unclassifiedPaths:missing},null,2));
 if(missing.length) console.warn('Needs Review: undeclared paths; advisory mode');
}else console.log(`Valid ledger: ${current.length} records; no comparison base supplied`);
