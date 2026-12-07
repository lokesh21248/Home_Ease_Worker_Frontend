/**
 * Schedule helpers: India Standard Time handling and a truthful summary of the partner's REAL working hours.
 * IST is a fixed UTC+05:30 with no daylight saving, so it is computed with a fixed offset: no Intl/time-zone
 * database is needed, and the result is the same on every phone regardless of its own time-zone setting.
 */

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const ZONE_SUFFIX = /(Z|[+-]\d{2}:?\d{2})$/i;

export interface WorkingDay {
  dayOfWeek: number; // 1 = Monday ... 7 = Sunday
  dayName?: string;
  isAvailable: boolean;
  startTime?: string | null; // "HH:mm" or "HH:mm:ss"
  endTime?: string | null;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toIstParts(ms: number): { y: number; m: number; d: number; hh: number; mm: number } {
  const shifted = new Date(ms + IST_OFFSET_MS);
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth() + 1,
    d: shifted.getUTCDate(),
    hh: shifted.getUTCHours(),
    mm: shifted.getUTCMinutes(),
  };
}

/** "YYYY-MM-DD" of an instant as seen in India. */
export function istDateKey(instant: Date | number | string): string {
  const ms = typeof instant === 'string' ? Date.parse(instant) : instant instanceof Date ? instant.getTime() : instant;
  if (!Number.isFinite(ms)) return '';
  const p = toIstParts(ms);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** Today's India calendar day, "YYYY-MM-DD". */
export function todayIstKey(): string {
  return istDateKey(Date.now());
}

/** Add whole days to a "YYYY-MM-DD" key (calendar arithmetic, no time-zone involved). */
export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  if (!y || !m || !d) return '';
  const base = Date.UTC(y, m - 1, d) + days * 86_400_000;
  const dt = new Date(base);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/**
 * The India calendar day of a booking's scheduled time. An ISO string with a zone (the server's UTC "...Z") is
 * converted to IST; a zone-less "YYYY-MM-DDTHH:mm" is already an IST wall-clock value and its date part is used as is.
 */
export function scheduledDateKey(scheduledAt: string | null | undefined): string {
  if (!scheduledAt) return '';
  if (ZONE_SUFFIX.test(scheduledAt)) return istDateKey(scheduledAt);
  return scheduledAt.slice(0, 10);
}

/** "8:30 PM" for a scheduled instant, in IST. */
export function formatIstTime(scheduledAt: string | null | undefined): string {
  if (!scheduledAt) return '';
  let hh: number;
  let mm: number;
  if (ZONE_SUFFIX.test(scheduledAt)) {
    const ms = Date.parse(scheduledAt);
    if (!Number.isFinite(ms)) return '';
    const p = toIstParts(ms);
    hh = p.hh;
    mm = p.mm;
  } else {
    const match = /T(\d{2}):(\d{2})/.exec(scheduledAt);
    if (!match) return '';
    hh = Number(match[1]);
    mm = Number(match[2]);
  }
  return `${hh % 12 === 0 ? 12 : hh % 12}:${pad(mm)} ${hh < 12 ? 'AM' : 'PM'}`;
}

/** "08:00" / "20:00:00" -> "8:00 AM" / "8:00 PM". Empty string when it cannot be read. */
export function formatClock(time: string | null | undefined): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(time ?? '');
  if (!match) return '';
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh > 23 || mm > 59) return '';
  return `${hh % 12 === 0 ? 12 : hh % 12}:${pad(mm)} ${hh < 12 ? 'AM' : 'PM'}`;
}

const DAY_ABBR = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * A truthful one-line summary of the partner's configured weekly hours, e.g. "Mon–Sat • 8:00 AM – 8:00 PM" or
 * "Mon–Fri • 9:00 AM – 6:00 PM; Sat • 10:00 AM – 2:00 PM". Returns null when no available day is configured:
 * the caller then says "No working hours set" instead of inventing hours.
 */
export function summarizeWorkingHours(days: WorkingDay[] | null | undefined): string | null {
  if (!Array.isArray(days)) return null;
  const open = days
    .filter((d) => d && d.isAvailable && d.dayOfWeek >= 1 && d.dayOfWeek <= 7)
    .sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  if (open.length === 0) return null;

  const groups: { first: number; last: number; start: string; end: string }[] = [];
  for (const d of open) {
    const start = formatClock(d.startTime);
    const end = formatClock(d.endTime);
    const prev = groups[groups.length - 1];
    if (prev && prev.last === d.dayOfWeek - 1 && prev.start === start && prev.end === end) {
      prev.last = d.dayOfWeek;
    } else {
      groups.push({ first: d.dayOfWeek, last: d.dayOfWeek, start, end });
    }
  }
  return groups
    .map((g) => {
      const days = g.first === g.last ? DAY_ABBR[g.first] : `${DAY_ABBR[g.first]}–${DAY_ABBR[g.last]}`;
      const hours = g.start && g.end ? ` • ${g.start} – ${g.end}` : '';
      return `${days}${hours}`;
    })
    .join('; ');
}

export function formatReadableDuration(minutesInput: number | null | undefined): string {
  const total = Math.max(0, Math.round(Number(minutesInput) || 0));
  if (total <= 0) return '1 hour';
  const hrs = Math.floor(total / 60);
  const mins = total % 60;
  if (hrs <= 0) return mins === 1 ? '1 minute' : `${mins} minutes`;
  const hLabel = hrs === 1 ? '1 hour' : `${hrs} hours`;
  if (mins <= 0) return hLabel;
  const mLabel = mins === 1 ? '1 minute' : `${mins} minutes`;
  return `${hLabel} ${mLabel}`;
}

export function computeExpectedCompletionAt(
  scheduledAt: string | null | undefined,
  durationMinutes: number | null | undefined,
  explicitEndAt?: string | null
): string | null {
  if (explicitEndAt) return explicitEndAt;
  if (!scheduledAt) return null;
  const startMs = Date.parse(scheduledAt);
  const mins = Number(durationMinutes || 0);
  if (!Number.isFinite(startMs) || mins <= 0) return null;
  return new Date(startMs + mins * 60_000).toISOString();
}

export function hasScheduleOverlapWithBuffer(
  existingStartIso: string,
  existingEndIso: string,
  candidateStartIso: string,
  candidateEndIso: string,
  bufferMinutes: number = 0
): boolean {
  const eStart = Date.parse(existingStartIso);
  const eEnd = Date.parse(existingEndIso);
  const cStart = Date.parse(candidateStartIso);
  const cEnd = Date.parse(candidateEndIso);
  if (![eStart, eEnd, cStart, cEnd].every(Number.isFinite)) return false;
  const bufMs = Math.max(0, Number(bufferMinutes) || 0) * 60_000;
  return cStart < eEnd + bufMs && eStart < cEnd + bufMs;
}
