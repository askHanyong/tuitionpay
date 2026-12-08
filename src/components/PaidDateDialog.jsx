import { useState } from "react";
import { isValidPaidDay, todaySgt } from "../lib/paidDate";

export default function PaidDateDialog({ title, subtitle, defaultDay, confirmLabel, onDone }) {
  const [day, setDay] = useState(defaultDay || todaySgt());
  const valid = isValidPaidDay(day);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={() => onDone(null)}>
      <div role="dialog" aria-label={title} className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-semibold text-gray-900">{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-gray-600">{subtitle}</p>}
        <label className="mt-4 block text-sm font-medium text-gray-700" htmlFor="paid-date-input">
          Paid on
        </label>
        <input
          id="paid-date-input"
          type="date"
          value={day}
          max={todaySgt()}
          onChange={(e) => setDay(e.target.value)}
          className="mt-1 min-h-11 w-full rounded-lg border border-gray-300 px-3 text-sm"
        />
        <p className="mt-1 text-xs text-gray-500">The day the money arrived. It decides which month counts it as collected.</p>
        {!valid && <p className="mt-1 text-xs text-red-600">Pick a date that is today or earlier.</p>}
        <div className="mt-4 flex gap-2">
          <button type="button" onClick={() => onDone(null)} className="min-h-11 flex-1 rounded-lg bg-gray-100 px-3 text-sm font-medium text-[#1b2d4f]">
            Cancel
          </button>
          <button
            type="button"
            disabled={!valid}
            onClick={() => onDone(day)}
            className="min-h-11 flex-[2] rounded-lg bg-[#5ecfaa] px-3 text-sm font-bold text-[#1b2d4f] disabled:opacity-50"
          >
            {confirmLabel || "Mark as paid"}
          </button>
        </div>
      </div>
    </div>
  );
}
