import { formatDMY } from "./displayDate";

// "24-Nov-2026" from "2026-11-24".
export function fmtDayShort(dateStr) {
  return formatDMY(dateStr);
}
