import { deliveryDay } from './distributionDeliveryPolicy.js';
export function readDeliveryState(scope, now = Date.now()) {
 try {
  const value = JSON.parse(localStorage.getItem(`shadow:distribution:delivery:${scope}`) || 'null');
  if (value?.day === deliveryDay(now)) return {lastAttempt:Number(value.lastAttempt)||0,sent:new Set(Array.isArray(value.sent)?value.sent.slice(-2000):[])};
 } catch {}
 return {lastAttempt:0,sent:new Set()};
}
export function saveDeliveryState(scope,state,now=Date.now()) {
 try {localStorage.setItem(`shadow:distribution:delivery:${scope}`,JSON.stringify({day:deliveryDay(now),lastAttempt:state.lastAttempt,sent:[...state.sent].slice(-2000)}));return true;} catch {return false;}
}
