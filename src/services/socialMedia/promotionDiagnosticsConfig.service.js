export const DIAGNOSTICS_LIMITS = Object.freeze({ groups:100, samples:3, retentionDays:7, flushMs:60000, autoStopHours:24, pageSize:20 });
export function diagnosticsActive(settings, now=Date.now()) {
  return settings?.enabled === true && Number.isFinite(Date.parse(settings.expiresAt)) && Date.parse(settings.expiresAt)>now;
}
export function diagnosticsSettings(enabled, now=Date.now()) {
  if(typeof enabled !== 'boolean') throw new TypeError('enabled must be boolean');
  return {enabled, expiresAt:enabled?new Date(now+86400000).toISOString():null};
}
