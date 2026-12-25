export function createDemoScheduledResearchShutdown({scheduler}={}){
 if(typeof scheduler?.stop!=='function')throw Error('INVALID_SCHEDULER');
 let pending;
 return ()=>{if(!pending)pending=Promise.resolve().then(()=>scheduler.stop());return pending;};
}
