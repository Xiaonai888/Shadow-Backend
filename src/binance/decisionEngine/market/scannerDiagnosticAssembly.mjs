import {createMarketScanner} from '../runtime/marketScanner.mjs';
import {createScannerDiagnosticLoader} from './scannerDiagnosticLoader.mjs';
import {createScannerDiagnosticBuffer} from './scannerDiagnosticBuffer.mjs';
export function createScannerDiagnosticAssembly({fetcher=fetch,clock=Date.now,enabled=()=>false,marketFor,researchFor}={}){
 const buffer=createScannerDiagnosticBuffer();
 const dataFor=createScannerDiagnosticLoader({fetcher,clock,enabled,record:buffer.record});
 const scanner=createMarketScanner({dataFor,marketFor,researchFor,enabled,clock});
 return Object.freeze({scan:scanner.scan,diagnostics(){return Object.freeze({items:buffer.snapshot(),researchOnly:true,executionAllowed:false});}});
}
