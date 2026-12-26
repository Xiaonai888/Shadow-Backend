import {statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildExecutionTestPlan} from './demoExecutionFinalTestPlan.mjs';
import {executionFinalReport} from './demoExecutionFinalReport.mjs';
const pathFor=name=>fileURLToPath(new URL(name,import.meta.url));
const plan=buildExecutionTestPlan(name=>{try{return statSync(pathFor(name)).isFile()}catch{return false}});
if(!plan.ready){console.error('Missing section 8 tests:',plan.missing);process.exitCode=1;}
else {
 const child=spawnSync(process.execPath,['--test',...plan.files.map(pathFor)],{stdio:'inherit',timeout:120000});
 const report=executionFinalReport({plan,exitCode:child.status,signal:child.signal,error:child.error??null});
 console.log(JSON.stringify(report,null,2));
 process.exitCode=report.offlineSuitePassed?0:1;
}
