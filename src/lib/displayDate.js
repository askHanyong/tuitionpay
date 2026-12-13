// The one date format people read in the app: DD-MMM-YYYY ("13-Dec-2026") and, with a weekday,
// "Mon, 04-Jan-2027". Display only: nothing here is stored, sent to Supabase, compared or sorted.
//
// - Month names are fixed below, never the browser's (Singapore English gives "Sept").
// - Singapore time: a timestamp (string with Z / +hh:mm, or a number of ms) is turned into its
//   Singapore calendar day by plain arithmetic. toISOString() is not used.
// - A bare "YYYY-MM-DD" is already a calendar day and is shown as is. A Date object is read as the
//   calendar day it shows on the device (callers build those from date keys).
// - Empty / null / undefined / invalid values return "" and never throw.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SGT_MS = 8 * 60 * 60 * 1000;

const pad = (n) => String(n).padStart(2, "0");

function realDay(y, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1)) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= last ? { y, m, d } : null;
}

function sgtPartsOfInstant(ms) {
  if (!Number.isFinite(ms)) return null;
  const t = new Date(ms + SGT_MS);
  return Number.isNaN(t.getTime()) ? null : { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

// -> { y, m, d } or null
export function dateParts(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return sgtPartsOfInstant(value);
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : { y: value.getFullYear(), m: value.getMonth() + 1, d: value.getDate() };
  }
  if (typeof value !== "string") return null;
  const s = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](.*))?$/.exec(s);
  if (!m) return null;
  const rest = m[4];
  // A date with a time and a zone is an instant: show its Singapore day.
  if (rest !== undefined && /(?:Z|[+-]\d{2}(?::?\d{2})?)$/i.test(rest)) {
    const iso = s
      .replace(" ", "T")
      .replace(/([+-]\d{2})$/, "$1:00") // "+00" -> "+00:00"
      .replace(/([+-]\d{2})(\d{2})$/, "$1:$2"); // "+0800" -> "+08:00"
    return sgtPartsOfInstant(Date.parse(iso));
  }
  return realDay(Number(m[1]), Number(m[2]), Number(m[3]));
}

// "13-Dec-2026" or ""
export function formatDMY(value) {
  const p = dateParts(value);
  return p ? `${pad(p.d)}-${MONTHS[p.m - 1]}-${p.y}` : "";
}

// "Mon, 04-Jan-2027" or ""
export function formatDMYWeekday(value) {
  const p = dateParts(value);
  if (!p) return "";
  const wd = WEEKDAYS[new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay()];
  return `${wd}, ${pad(p.d)}-${MONTHS[p.m - 1]}-${p.y}`;
}

// For search boxes: lower-case and treat spaces and dashes alike, so "13 dec", "13-dec" and
// "13 Dec 2026" all match "13-Dec-2026". Never throws.
export const normalizeSearch = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[\s-]+/g, " ")
    .trim();
