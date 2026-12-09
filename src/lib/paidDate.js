// The date a payment was received (Lumina cash statement, Phase 0b).
// A picked day is stored as 12:00 Singapore time on that day, so it can never
// slip into a neighbouring month through a timezone shift. Today keeps the real
// time of the click.
import { sgtDateKey } from "../utils/sgt";

export const todaySgt = () => sgtDateKey(new Date());

// "2026-11-25" -> "2026-11-25T12:00:00+08:00" (or now, when the day is today).
export function paidAtFromDay(dayKey) {
  if (!dayKey || dayKey === todaySgt()) return new Date().toISOString();
  return new Date(`${dayKey}T12:00:00+08:00`).toISOString();
}

// The Singapore calendar day of a stored paid_at.
export const paidDayOf = (paidAt) => (paidAt ? sgtDateKey(new Date(paidAt)) : null);

// Valid picks: a real day, not in the future.
export const isValidPaidDay = (dayKey) => /^\d{4}-\d{2}-\d{2}$/.test(dayKey ?? "") && dayKey <= todaySgt();

// "25 Nov" for the closed-month message.
export function paidDateLabel(dayKey) {
  const [y, m, d] = String(dayKey).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-SG", { day: "numeric", month: "short", timeZone: "UTC" });
}
