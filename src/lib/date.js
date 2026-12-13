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
