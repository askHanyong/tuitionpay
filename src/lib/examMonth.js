// Final-exam month helpers. The database stores the 1st of the month (e.g. 2027-11-01);
// the form picks "YYYY-MM". "Today" is always the Singapore date, never toISOString().
import { sgtDateKey } from "./monthClose";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2027-11" -> "2027-11-01"; blank / malformed -> null
export function examMonthToDate(ym) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(ym ?? "") ? `${ym}-01` : null;
}

// "2027-11-01" -> "2027-11" (for <input type="month">)
export function examDateToMonthInput(date) {
  return date ? String(date).slice(0, 7) : "";
}

// "2027-11-01" -> "Nov 2027"
export function formatExamMonth(date) {
  if (!date) return "";
  const [y, m] = String(date).split("-").map(Number);
  return `${MON[m - 1]} ${y}`;
}

// "11 months to exam" | "1 month to exam" | "This month" | null once the month has passed.
export function examCountdown(date, todayKey = sgtDateKey()) {
  if (!date) return null;
  const [y, m] = String(date).split("-").map(Number);
  const [ty, tm] = todayKey.split("-").map(Number);
  const diff = y * 12 + m - (ty * 12 + tm);
  if (diff < 0) return null;
  if (diff === 0) return "This month";
  return `${diff} ${diff === 1 ? "month" : "months"} to exam`;
}

// "ACS (Independent) · Final exam Nov 2027" (fields left out when empty) or "".
export function schoolExamLine(student) {
  const parts = [];
  const school = (student?.school ?? "").trim();
  if (school) parts.push(school);
  if (student?.final_exam_month) parts.push(`Final exam ${formatExamMonth(student.final_exam_month)}`);
  return parts.join(" · ");
}
