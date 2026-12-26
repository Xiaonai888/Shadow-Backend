// Explicit lifecycle wrapper for existing preview wiring. No trading or timers.
export function createProtectionFinalHost({wire, options}={}) {
 if(typeof wire!=='function'||!options?.router) throw Error('INVALID_HOST');
 let state='NEW', handle;
 return Object.freeze({start(){
  if(state!=='NEW') throw Error('HOST_ALREADY_USED');
  state='STARTING';
  try {handle=wire(options); if(typeof handle?.close!=='function')throw Error('INVALID_HANDLE');state='STARTED';}
  catch(e){state='FAILED';throw e;}
 },close(){if(state==='CLOSED')return;state='CLOSED';handle?.close();},status(){return state;}});
}
