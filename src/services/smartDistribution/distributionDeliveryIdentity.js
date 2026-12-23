import { getDistributionScope } from './distributionScope.js';
export function deliveryIdentity() {
 try {
  const token = sessionStorage.getItem('shadow_reader_token') || localStorage.getItem('shadow_reader_token');
  const scope = getDistributionScope();
  // Existing buffer is device-scoped. Do not attribute historical anonymous events to a logged-in reader.
  return token ? null : {scope, headers:{'x-shadow-visitor-id':scope}};
 } catch { return null; }
}
