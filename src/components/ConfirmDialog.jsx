import { useEffect } from "react";

// In-app replacement for window.confirm. `actions` are the buttons that say yes
// (the last one is the main one); Cancel, Escape and the backdrop all answer null.
export default function ConfirmDialog({ title, body, actions, cancelLabel = "Cancel", onDone }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onDone(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDone]);

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-4 sm:items-center" onClick={() => onDone(null)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-base font-semibold text-gray-900">{title}</h2>
        <div className="mt-2 space-y-2 text-sm text-gray-700">
          {String(body ?? "")
            .split("\n\n")
            .map((para, i) => (
              <p key={i} className="whitespace-pre-line">
                {para}
              </p>
            ))}
        </div>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row-reverse">
          {[...actions].reverse().map((a, i) => (
            <button
              key={a.key}
              type="button"
              onClick={() => onDone(a.key)}
              className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${
                i === 0
                  ? a.danger
                    ? "bg-red-600 text-white hover:bg-red-700"
                    : "bg-[#5ecfaa] text-[#1b2d4f]"
                  : "border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
              }`}
            >
              {a.label}
            </button>
          ))}
          <button type="button" onClick={() => onDone(null)} className="min-h-11 rounded-lg bg-gray-100 px-4 text-sm font-medium text-[#1b2d4f]">
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
