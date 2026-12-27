// Offline read-only production-module import audit.
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { isBuiltin } from 'node:module';
const JS = /\.(?:mjs|js|cjs)$/;
const IMPORT = /\b(?:import\s*(?:[\s\S]*?\s+from\s*)?|export\s+(?:\*|\{[^}]*\})\s+from\s*)['"]([^'"\n]+)['"]|\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g;
const MAX_FILES = 150, MAX_BYTES = 256 * 1024;

const SHARED = new Map([
  [
    'runtime/durableResearchPreviewTick.mjs',
    new Set([
      '../../durableDemoPreview.mjs',
      '../../demoWorkerClaim.mjs',
    ]),
  ],

  ...[
    'independentExecutionReview',
    'protectedDemoReservation',
    'protectiveExitReservation',
    'protectiveExitStagingBridge',
  ].map(n => [
    `runtime/${n}.mjs`,
    new Set(['../../orderIntent.mjs']),
  ]),

  ...[
    'protectiveReconciliationReader',
    'protectiveRecoveryContinuation',
    'reconciledOrderAuditReader',
    'protectiveExitRecoveryPreflight',
  ].map(n => [
    `runtime/${n}.mjs`,
    new Set(['../../positionOrderVerifier.mjs']),
  ]),

  [
    'runtime/protectiveExitReadbackGate.mjs',
    new Set([
      '../../demoProtectedExecutionReview.mjs',
    ]),
  ],

  [
    'runtime/protectiveExitTrustedScopeReader.mjs',
    new Set([
      '../../demoWorkerSchedulePolicy.mjs',
    ]),
  ],

  [
    'runtime/protectiveExitWorkerLifecycleComposition.mjs',
    new Set([
      '../../demoWorkerScheduleLifecycle.mjs',
      '../../demoWorkerServiceLifecycle.mjs',
      '../../demoWorkerSchedulePolicy.mjs',
    ]),
  ],
]);

async function walk(dir,out){
 for(const item of await readdir(dir,{withFileTypes:true})){
  if(item.isSymbolicLink()) throw Error('SYMLINK_NOT_PERMITTED');
  const full=path.join(dir,item.name);
  if(item.isDirectory()) await walk(full,out);
  else if(item.isFile()&&JS.test(item.name)&&!/\.test\.mjs$/.test(item.name)){
   out.push(full); if(out.length>MAX_FILES) throw Error('FILE_LIMIT');
  }
 }
}
export async function auditDecisionDependencies(root){
 const base=await realpath(root), parent=path.dirname(base), files=[];
 await walk(base,files);
 const problems=[],graph={};
 for(const file of files.sort()){
  const relative=path.relative(base,file).split(path.sep).join('/');
  const content=await readFile(file,'utf8');
  if(Buffer.byteLength(content)>MAX_BYTES){problems.push(`${relative}:OVERSIZED`);continue;}
  const dependencies=[];
  for(const match of content.matchAll(IMPORT)){
   const specifier=match[1]||match[2];
   if(specifier.startsWith('node:')&&isBuiltin(specifier)&&(relative.startsWith('verification/')||(relative==='runtime/decisionIdentity.mjs'&&specifier==='node:crypto')))continue;
   if(!specifier.startsWith('.')){problems.push(`${relative}:NON_LOCAL_IMPORT:${specifier}`);continue;}
   const target=path.resolve(path.dirname(file),specifier);
   let valid=JS.test(specifier)&&target.startsWith(base+path.sep)&&files.includes(target);
   if(!valid&&path.basename(base)==='decisionEngine'&&path.basename(parent)==='binance'&&SHARED.get(relative)?.has(specifier)&&path.dirname(target)===parent){
    try{valid=(await realpath(target))===target&&(await stat(target)).isFile();}catch{valid=false;}
   }
   if(!valid){problems.push(`${relative}:UNRESOLVED_IMPORT:${specifier}`);continue;}
   dependencies.push(path.relative(base,target).split(path.sep).join('/'));
  }
  if(/\bimport\s*\(\s*(?!['"])/.test(content))problems.push(`${relative}:DYNAMIC_IMPORT`);
  graph[relative]=dependencies.sort();
 }
 return Object.freeze({ok:problems.length===0,files:files.length,graph,problems});
}
