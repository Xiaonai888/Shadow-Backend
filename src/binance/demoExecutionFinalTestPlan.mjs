// Explicit section 8 test inventory. Missing files must fail verification.
export const executionTestFiles = Object.freeze([
 'demoOrderExecution.test.mjs','guardedDemoExecution.test.mjs',
 'demoExecutionOfflineBoundary.test.mjs','demoExecutionAtomicFence.test.mjs',
 'demoExecutionStageRuntime.test.mjs','demoExecutionStageRuntimeRecovery.test.mjs',
 'demoExecutionStageIntegration.test.mjs','demoExecutionStageUncertainty.test.mjs',
 'demoExecutionStageIsolation.test.mjs','demoProtectedExecutionRuntime.test.mjs'
]);
export function buildExecutionTestPlan(exists){
 if(typeof exists!=='function') throw new TypeError('INVALID_FILE_CHECK');
 const missing=executionTestFiles.filter(name=>exists(name)!==true);
 return Object.freeze({ready:missing.length===0,missing:Object.freeze(missing),files:executionTestFiles});
}
