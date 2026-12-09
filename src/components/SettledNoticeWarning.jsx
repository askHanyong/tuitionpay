// The single warning shown inside the "delete this lesson?" boxes when the lesson is
// on a paid or written-off notice. Replaces the older "part of a payment that's
// already been marked as paid" text. `warning` comes from useSettledNoticeWarning.
export default function SettledNoticeWarning({ warning }) {
  if (warning.loading) return <p className="mb-3 text-xs text-gray-500">Checking the payment notice…</p>;
  if (warning.blocked) {
    return (
      <div role="alert" className="mb-3 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
        {warning.blocked}
      </div>
    );
  }
  if (warning.failed) {
    return (
      <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
        ⚠️ Couldn&apos;t check whether this lesson is on a paid payment notice.
      </div>
    );
  }
  if (!warning.body) return null;
  return (
    <div className="mb-3 whitespace-pre-line rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
      ⚠️ {warning.body}
    </div>
  );
}
