import {statSync} from 'node:fs';
import {inspectInventory} from './finalReleaseInventory.mjs';
const result=inspectInventory(name=>statSync(new URL(name,import.meta.url)).isFile());
console.log(JSON.stringify(result,null,2));
if(result.missing.length)process.exitCode=1;
