// Read-only, manual operator evidence report. No database, HTTP or trading calls.
import {readFileSync,statSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {assessFinalIntegration} from './finalIntegrationReadiness.mjs';

export function readEvidenceFile(path){
 if(typeof path!=='string'||!path.trim())throw Error('INVALID_EVIDENCE_FILE');
 try{
  const stat=statSync(path);
  if(!stat.isFile()||stat.size>65536)throw Error('INVALID_EVIDENCE_FILE');
  const data=JSON.parse(readFileSync(path,'utf8'));
  if(data===null||typeof data!=='object'||Array.isArray(data))throw Error('INVALID_EVIDENCE_FILE');
  // Never accept an operator-provided environment or an execution switch.
  return Object.freeze({
   offlineEvidence:data.offlineEvidence,
   stagingEvidence:data.stagingEvidence,
   testnetEvidence:data.testnetEvidence
  });
 }catch{throw Error('INVALID_EVIDENCE_FILE');}
}
export function finalIntegrationStatus({args=[],env=process.env}={}){
 if(args.length>1||args.some(arg=>typeof arg!=='string'||arg.startsWith('-')))
  throw Error('INVALID_ARGUMENTS');
 const evidence=args.length?readEvidenceFile(args[0]):{};
 return assessFinalIntegration({env,...evidence});
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  console.log(JSON.stringify(finalIntegrationStatus({args:process.argv.slice(2)}),null,2));
 }catch{
  console.error('FINAL_INTEGRATION_EVIDENCE_INVALID');
  process.exitCode=1;
 }
}
