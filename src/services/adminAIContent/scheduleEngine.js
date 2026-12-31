// Stage 3: deterministic, read-only slot calculator. No timers or publisher calls.
// The database remains the authority on flags, quota, eligible content and dedup.
const MAX_LOOKBACK_MINUTES = 20;
const MINUTE_MS = 60_000;
const ISO_MINUTE = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/;

function validTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || !timeZone || timeZone.length > 80) return false;
  try { new Intl.DateTimeFormat('en', { timeZone }); return true; } catch { return false; }
}
function fail() { throw new TypeError('AIC_SCHEDULE_INVALID'); }
function partsAt(epochMs, formatter) {
  const parts = Object.fromEntries(formatter.formatToParts(epochMs)
    .filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  const time = `${parts.hour}:${parts.minute}`;
  if (!ISO_MINUTE.test(`${day}T${time}`)) fail();
  return { day, time, hour: Number(parts.hour), minute: Number(parts.minute),
    weekday: parts.weekday, year: Number(parts.year), month: Number(parts.month), date: Number(parts.day) };
}
function matches(schedule, p) {
  const mode = schedule.mode;
  if (mode === 'SINGLE') return p.day === schedule.date && p.time === schedule.startTime;
  if (mode === 'DAILY') return Array.isArray(schedule.times) && schedule.times.includes(p.time);
  if (mode === 'WEEKLY') return Array.isArray(schedule.times) && schedule.times.includes(p.time)
    && Array.isArray(schedule.days) && schedule.days.includes(p.weekday);
  if (mode === 'INTERVAL') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.startTime)
      || !Number.isInteger(schedule.intervalHours) || schedule.intervalHours < 1 || schedule.intervalHours > 168) fail();
    const [hour, minute] = schedule.startTime.split(':').map(Number);
    const localMinutes = Math.round((Date.UTC(p.year, p.month - 1, p.date, p.hour, p.minute)
      - Date.UTC(2020, 0, 6, hour, minute)) / MINUTE_MS);
    return ((localMinutes % (schedule.intervalHours * 60)) + (schedule.intervalHours * 60))
      % (schedule.intervalHours * 60) === 0;
  }
  fail();
}

/**
 * Returns due UTC slots, oldest first. Local keys prevent a repeated wall-clock minute
 * during a DST fallback from becoming two scheduled publication jobs.
 * Only schedules that were due within the last 20 minutes are considered.
 */
export function dueContentSlots({ schedule, now = new Date(), lookbackMinutes = 2 } = {}) {
  if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)
    || !validTimeZone(schedule.timezone) || !['SINGLE','DAILY','WEEKLY','INTERVAL'].includes(schedule.mode)
    || !Number.isInteger(lookbackMinutes) || lookbackMinutes < 0
    || lookbackMinutes > MAX_LOOKBACK_MINUTES) fail();
  const current = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(current)) fail();
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: schedule.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
  });
  const last = Math.floor(current / MINUTE_MS) * MINUTE_MS;
  const first = Math.ceil((current - lookbackMinutes * MINUTE_MS) / MINUTE_MS) * MINUTE_MS;
  const uniqueLocal = new Set();
  const due = [];
  for (let ts = first; ts <= last; ts += MINUTE_MS) {
    const p = partsAt(ts, fmt);
    if (!matches(schedule, p)) continue;
    const slotKey = `${p.day}T${p.time}@${schedule.timezone}`;
    if (uniqueLocal.has(slotKey)) continue;
    uniqueLocal.add(slotKey);
    due.push(Object.freeze({slotAt: new Date(ts).toISOString(), slotKey, localDate: p.day}));
  }
  return due;
}
