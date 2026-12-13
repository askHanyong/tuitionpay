// Pure date logic for the "Schedule lessons" screen (several weekdays, whole month, clashes,
// closed months, public holidays). Dates are "YYYY-MM-DD" strings in Singapore terms. They are
// built with plain arithmetic on UTC day numbers, so the device timezone never matters, and
// toISOString() is never used. Every function returns an empty / null result for missing or
// malformed input instead of throwing.

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const pad = (n) => String(n).padStart(2, "0");
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const DAY_MS = 86400000;

const keyFromMs = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

// "YYYY-MM-DD" -> UTC ms of that day, or null if not a real date.
function dayMs(key) {
  const m = typeof key === "string" ? DATE_RE.exec(key) : null;
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return keyFromMs(ms) === key ? ms : null;
}

export const isDateKey = (key) => dayMs(key) !== null;

export function addDaysKey(key, days) {
  const ms = dayMs(key);
  return ms === null || !Number.isFinite(days) ? null : keyFromMs(ms + days * DAY_MS);
}

// Monday = 0 ... Sunday = 6; null for a bad date.
export function weekdayIndex(key) {
  const ms = dayMs(key);
  return ms === null ? null : (new Date(ms).getUTCDay() + 6) % 7;
}

// "2026-11" -> { start: "2026-11-01", end: "2026-11-30" } (inclusive); null when blank / half-filled.
export function monthBounds(ym) {
  const m = typeof ym === "string" ? MONTH_RE.exec(ym) : null;
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { start: `${m[1]}-${m[2]}-01`, end: `${m[1]}-${m[2]}-${pad(last)}` };
}

export const monthOfKey = (key) => (isDateKey(key) ? key.slice(0, 7) : null);

function firstOnOrAfter(startKey, dayIdx) {
  const wd = weekdayIndex(startKey);
  if (wd === null) return null;
  return addDaysKey(startKey, (dayIdx - wd + 7) % 7);
}

const toHours = (v) => (v === "" || v === null || v === undefined ? NaN : Number(v));

// Slots: [{ day: "Monday", time: "16:00", hours: 1.5 }]. Returns an error string or null.
export function validateSlots(slots) {
  if (!Array.isArray(slots) || slots.length === 0) return "Pick at least one weekday.";
  const seen = new Set();
  for (const s of slots) {
    if (!WEEKDAYS.includes(s?.day)) return "Pick a valid weekday.";
    if (seen.has(s.day)) return `${s.day} is listed twice.`;
    seen.add(s.day);
    if (!/^\d{2}:\d{2}/.test(s.time ?? "")) return `Set a start time for ${s.day}.`;
    const h = toHours(s.hours);
    if (!Number.isFinite(h) || h <= 0) return `Set a duration for ${s.day}.`;
  }
  return null;
}

// Dates for the chosen weekdays, sorted by date then time:
//   [{ date, time, durationMinutes, weekday }]
// frequency "weekly" | "fortnightly"; each weekday starts from its first occurrence on/after
// startDate. Give endDate (inclusive) OR count (total lessons across all weekdays).
export function generateSlotDates({ startDate, endDate, count, slots, frequency = "weekly" } = {}) {
  if (!isDateKey(startDate) || validateSlots(slots)) return [];
  const step = frequency === "fortnightly" ? 14 : 7;
  const byCount = !isDateKey(endDate);
  const limit = Number(count);
  if (byCount && !(limit >= 1)) return [];
  if (!byCount && endDate < startDate) return [];
  const out = [];
  for (const s of slots) {
    const idx = WEEKDAYS.indexOf(s.day);
    let cur = firstOnOrAfter(startDate, idx);
    for (let i = 0; cur && (byCount ? i < limit : cur <= endDate); i++) {
      out.push({
        date: cur,
        time: s.time.slice(0, 5),
        durationMinutes: Math.round(toHours(s.hours) * 60),
        weekday: s.day,
      });
      cur = addDaysKey(cur, step);
    }
  }
  out.sort((a, b) => (a.date === b.date ? a.time.localeCompare(b.time) : a.date.localeCompare(b.date)));
  return byCount ? out.slice(0, limit) : out;
}

// ── Times ────────────────────────────────────────────────────────────────────
export function timeToMinutes(t) {
  const m = typeof t === "string" ? /^(\d{2}):(\d{2})/.exec(t) : null;
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h > 23 || mi > 59 ? null : h * 60 + mi;
}

// "2026-11-05" + "16:00" + 90 -> "2026-11-05T17:30:00+08:00" (Singapore, no Date parsing). Null if bad.
export function sgtDateTime(dateKey, time, addMinutes = 0) {
  const ms = dayMs(dateKey);
  const mins = timeToMinutes(time ?? "09:00");
  if (ms === null || mins === null || !Number.isFinite(addMinutes)) return null;
  const total = mins + addMinutes;
  const d = keyFromMs(ms + Math.floor(total / 1440) * DAY_MS);
  const rem = ((total % 1440) + 1440) % 1440;
  return `${d}T${pad(Math.floor(rem / 60))}:${pad(rem % 60)}:00+08:00`;
}

// Another lesson (same date, has a time) whose time overlaps this one, or null.
// others: [{ lesson_date, lesson_time, duration_minutes, ... }]
export function findOverlap(item, others) {
  const a0 = timeToMinutes(item?.time);
  if (a0 === null || !Array.isArray(others)) return null;
  const a1 = a0 + (Number(item.durationMinutes) || 0);
  for (const o of others) {
    if (o?.lesson_date !== item.date) continue;
    const b0 = timeToMinutes(o.lesson_time);
    if (b0 === null) continue;
    const b1 = b0 + (Number(o.duration_minutes) || 0);
    if (a0 < b1 && b0 < a1) return o;
  }
  return null;
}

// ── Closed months ────────────────────────────────────────────────────────────
// closed: Set of "YYYY-MM", or null when the list could not be read.
// Returns { unknown: true } when it could not be read, else { months: [...closed months touched] }.
export function closedMonthCheck(dateKeys, closed) {
  if (!(closed instanceof Set)) return { unknown: true, months: [] };
  const months = [...new Set((Array.isArray(dateKeys) ? dateKeys : []).map(monthOfKey).filter(Boolean))].filter((m) => closed.has(m)).sort();
  return { unknown: false, months };
}

// ── Singapore public holidays (MOM, gazetted dates incl. days in lieu) ───────
// Source: MOM "Public Holidays for 2026" / "Public Holidays for 2027" press releases.
// Needs a manual update each year.
export const SG_HOLIDAYS = {
  "2026-01-01": "New Year's Day",
  "2026-02-17": "Chinese New Year",
  "2026-02-18": "Chinese New Year",
  "2026-03-21": "Hari Raya Puasa",
  "2026-04-03": "Good Friday",
  "2026-05-01": "Labour Day",
  "2026-05-27": "Hari Raya Haji",
  "2026-05-31": "Vesak Day",
  "2026-06-01": "Vesak Day (in lieu)",
  "2026-08-09": "National Day",
  "2026-08-10": "National Day (in lieu)",
  "2026-11-08": "Deepavali",
  "2026-11-09": "Deepavali (in lieu)",
  "2026-12-25": "Christmas Day",
  "2027-01-01": "New Year's Day",
  "2027-02-06": "Chinese New Year",
  "2027-02-07": "Chinese New Year",
  "2027-02-08": "Chinese New Year (in lieu)",
  "2027-03-10": "Hari Raya Puasa",
  "2027-03-26": "Good Friday",
  "2027-05-01": "Labour Day",
  "2027-05-17": "Hari Raya Haji",
  "2027-05-20": "Vesak Day",
  "2027-08-09": "National Day",
  "2027-10-28": "Deepavali",
  "2027-12-25": "Christmas Day",
};
export const holidayName = (dateKey) => (isDateKey(dateKey) ? (SG_HOLIDAYS[dateKey] ?? null) : null);

// Past = strictly before today (Singapore). Both "YYYY-MM-DD".
export const isPastDate = (dateKey, todayKey) => isDateKey(dateKey) && isDateKey(todayKey) && dateKey < todayKey;
