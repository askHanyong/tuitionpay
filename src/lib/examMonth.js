// Final-exam month helpers. The database stores the 1st of the month (e.g. 2027-11-01);
// the form picks "YYYY-MM". "Today" is always the Singapore date, never toISOString().
import { sgtTodayKey } from "./monthClose";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Only "YYYY-MM-01" style values count; null / undefined / "" / half-filled pickers are "no date".
// No Date object is ever built from these values, and toISOString() is never used on them.
const MONTH_INPUT = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTH_DATE = /^(\d{4})-(0[1-9]|1[0-2])-\d{2}/;

// "2027-11" -> "2027-11-01"; blank / half-filled / malformed -> null
export function examMonthToDate(ym) {
  return typeof ym === "string" && MONTH_INPUT.test(ym) ? `${ym}-01` : null;
}

// "2027-11-01" -> "2027-11" (for <input type="month">); no value -> ""
export function examDateToMonthInput(date) {
  const m = typeof date === "string" ? MONTH_DATE.exec(date) : null;
  return m ? `${m[1]}-${m[2]}` : "";
}

// "2027-11-01" -> "Nov 2027"; no value -> ""
export function formatExamMonth(date) {
  const m = typeof date === "string" ? MONTH_DATE.exec(date) : null;
  return m ? `${MON[Number(m[2]) - 1]} ${m[1]}` : "";
}

// "11 months to exam" | "1 month to exam" | "This month" | null once the month has passed
// or when there is no (valid) exam month. Checks the value first; only then reads today's
// Singapore date.
export function examCountdown(date, todayKey) {
  const m = typeof date === "string" ? MONTH_DATE.exec(date) : null;
  if (!m) return null;
  const today = todayKey ?? sgtTodayKey();
  const [ty, tm] = today.split("-").map(Number);
  const diff = Number(m[1]) * 12 + Number(m[2]) - (ty * 12 + tm);
  if (diff < 0) return null;
  if (diff === 0) return "This month";
  return `${diff} ${diff === 1 ? "month" : "months"} to exam`;
}

// "ACS (Independent) · Final exam Nov 2027" (fields left out when empty) or "".
export function schoolExamLine(student) {
  const parts = [];
  const school = (student?.school ?? "").trim();
  if (school) parts.push(school);
  const exam = formatExamMonth(student?.final_exam_month);
  if (exam) parts.push(`Final exam ${exam}`);
  return parts.join(" · ");
}
