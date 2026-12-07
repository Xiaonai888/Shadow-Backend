import {buildSecurityEventReport} from './securityReportBuilder.js'
// Subscribe to the existing Control Plane; never publish or modify guard state.
export function createSecurityEventRecorder({subscribeSecurityEvents,queue}={}) {
  if(typeof subscribeSecurityEvents!=='function'||typeof queue?.enqueue!=='function') throw new TypeError('Invalid security event recorder configuration')
  let unsubscribe=null,accepted=0,ignored=0,rejected=0,errors=0
  function receive(event) {
    // The existing EventEmitter dispatches synchronously. Never throw into its listeners.
    try {
      const report=buildSecurityEventReport(event)
      if(!report){ignored++;return}
      if(queue.enqueue(report)) accepted++;else rejected++
    } catch {errors++}
  }
  function start() {
    if(unsubscribe) return false
    const stop=subscribeSecurityEvents(receive)
    if(typeof stop!=='function') throw new TypeError('Invalid subscription cleanup')
    unsubscribe=stop;return true
  }
  function stop(){if(!unsubscribe)return false;const fn=unsubscribe;unsubscribe=null;fn();return true}
  return Object.freeze({start,stop,snapshot:()=>({started:unsubscribe!==null,accepted,ignored,rejected,errors})})
}
