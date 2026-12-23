import schedule from '../config/schedule.json' with { type: 'json' };

/** The weekly fill's day and times, in Israel's time zone whatever the laptop's clock is set to. */

export const ZONE = 'Asia/Jerusalem';
/** A catch-up after the laptop wakes may still fill the cart until this many hours after the start. */
const OPEN_HOURS = 4;

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** weekday: 0 is Sunday, 6 is Saturday. hour: 0 to 19, so the cutoff falls on the same day. */
export type Schedule = { day: string; weekday: number; hour: number };

export function readSchedule(raw: { day: string; hour: number }): Schedule {
  const weekday = DAYS.indexOf(raw.day);
  if (weekday < 0) throw new Error(`config/schedule.json: "day" must be one of ${DAYS.join(', ')}, not "${raw.day}".`);
  if (!Number.isInteger(raw.hour) || raw.hour < 0 || raw.hour > 19) throw new Error(`config/schedule.json: "hour" must be a whole number from 0 to 19, not ${raw.hour}.`);
  return { day: raw.day, weekday, hour: raw.hour };
}

export const SCHEDULE = readSchedule(schedule);

const clock = (hour: number, minute = 0) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;

/** When the fill starts, e.g. "18:00". */
export const startClock = (s: Schedule = SCHEDULE) => clock(s.hour);
/** After this a run only emails "skipped", e.g. "22:00". */
export const cutoffClock = (s: Schedule = SCHEDULE) => clock(s.hour + OPEN_HOURS);

/**
 * The weekly job's start times: the start, then every half hour until 30 minutes before the
 * cutoff (laptop/install.sh sets the same times). A later slot does something only when every
 * earlier run this week lost the internet connection.
 */
export function retrySlots(s: Schedule = SCHEDULE): string[] {
  return Array.from({ length: OPEN_HOURS * 2 }, (_, i) => clock(s.hour + Math.floor(i / 2), i % 2 ? 30 : 0));
}
/** The last start time, e.g. "21:30". */
export const lastSlot = (s: Schedule = SCHEDULE) => retrySlots(s).at(-1)!;

type Parts = { year: number; month: number; day: number; weekday: number; hour: number; minute: number };

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function israelParts(now: Date): Parts {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts['year']),
    month: Number(parts['month']),
    day: Number(parts['day']),
    weekday: WEEKDAYS[parts['weekday'] ?? ''] ?? -1,
    hour: Number(parts['hour']),
    minute: Number(parts['minute']),
  };
}

/** The fill day this run belongs to (today if it is the fill day, otherwise the last one), as YYYY-MM-DD. */
export function weekOf(now: Date, s: Schedule = SCHEDULE): string {
  const p = israelParts(now);
  const back = (p.weekday - s.weekday + 7) % 7;
  const date = new Date(Date.UTC(p.year, p.month - 1, p.day - back));
  return date.toISOString().slice(0, 10);
}

/** The next start time after this moment, or null when none is left on this fill day. */
export function nextSlot(now: Date, s: Schedule = SCHEDULE): string | null {
  const p = israelParts(now);
  if (p.weekday !== s.weekday) return null;
  const minutes = p.hour * 60 + p.minute;
  return retrySlots(s).find((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) > minutes) ?? null;
}

/** 'open': the fill day, from the start until the cutoff. 'early': the fill day, before the start. 'late': any other time. */
export function fillWindow(now: Date, s: Schedule = SCHEDULE): 'open' | 'early' | 'late' {
  const p = israelParts(now);
  if (p.weekday !== s.weekday) return 'late';
  if (p.hour < s.hour) return 'early';
  return p.hour < s.hour + OPEN_HOURS ? 'open' : 'late';
}

/** "18:05" in Israel. */
export function israelClock(now: Date): string {
  const p = israelParts(now);
  return clock(p.hour, p.minute);
}
