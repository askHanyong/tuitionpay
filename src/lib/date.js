import { formatDMY } from "./displayDate";

export function formatDate(dateStr) {
  if (!dateStr) return "";
  const datePart = dateStr.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (!match) return dateStr;
  const [, year, month, day] = match;
  return `${day}-${month}-${year}`;
}

export function toDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

// "13-Dec-2026, 20-Dec-2026"
export function formatLessonDates(lessonDates) {
  return (Array.isArray(lessonDates) ? lessonDates : []).map(formatDMY).filter(Boolean).join(", ");
}

export function formatLessonTime(timeStr) {
  if (!timeStr) return "";
  const [hStr, mStr] = timeStr.split(":");
  let hour = Number(hStr);
  const period = hour >= 12 ? "pm" : "am";
  hour = hour % 12 || 12;
  return `${hour}:${mStr ?? "00"}${period}`;
}

// "4 lessons in Nov 2026 (03, 10, 17, 24 Nov)" when every date is in the same month;
// "4 lessons (28-Oct-2026, 04-Nov-2026, …)" when they span months. The list of dates is left
// out above `maxList` dates. "" when there are no valid dates.
export function lessonsPhrase(lessonDates, maxList = 8) {
  const full = (Array.isArray(lessonDates) ? lessonDates : []).map(formatDMY).filter(Boolean); // "03-Nov-2026"
  const n = full.length;
  if (n === 0) return "";
  const noun = n === 1 ? "lesson" : "lessons";
  const monthYear = (f) => f.slice(3); // "Nov-2026"
  if (full.every((f) => monthYear(f) === monthYear(full[0]))) {
    const [mon, year] = monthYear(full[0]).split("-");
    const list = n <= maxList ? ` (${full.map((f) => f.slice(0, 2)).join(", ")} ${mon})` : "";
    return `${n} ${noun} in ${mon} ${year}${list}`;
  }
  return `${n} ${noun}${n <= maxList ? ` (${full.join(", ")})` : ""}`;
}
