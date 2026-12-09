import { formatSGD } from "../lib/paymentNotice";
import { directPayerLabel } from "../lib/statement";

function fmtDay(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-SG", { day: "numeric", month: "short", timeZone: "UTC" });
}

const TAG_CLASS = {
  unpaid: "text-red-700",
  paid_later: "text-amber-700",
  written_off: "text-gray-500",
  counted: "text-green-700",
  placement: "text-gray-500",
};

function statusText(r) {
  if (r.tag) return r.tag; // "Not paid — carries forward" / "Paid 3 Dec — next statement" / "Written off"
  if (r.status === "counted") return r.paidOn ? `Paid ${fmtDay(r.paidOn)}` : "Counted";
  if (r.status === "placement") return "Placement fee";
  return "";
}

// The money-received statement (Lumina), laid out like the hand-made PDF: one block per
// student, then the summary. `statement` comes from buildReceivedStatement.
export default function ReceivedStatement({ payee, statement, onDeleteItem, frozen }) {
  const owePct = Number((100 - statement.sharePct).toFixed(2));
  const sign = (n) => (Number(n) < 0 ? "− " : "") + formatSGD(Math.abs(Number(n)));
  const cf = statement.carryForward;
  const hasPlacement = statement.blocks.some((b) => b.rows.some((r) => r.placementFee > 0));

  return (
    <div className="space-y-4">
      {frozen && (
        <p className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-600">
          This statement has been sent, so its figures are frozen. Anything paid or changed since is shown below but not counted.
        </p>
      )}
      {statement.blocks.length === 0 ? (
        <p className="text-sm text-gray-500">Nothing to claim for this month yet.</p>
      ) : (
        statement.blocks.map((b) => (
          <div key={b.student.id} className="overflow-x-auto rounded-md border border-gray-200">
            <div className="flex flex-wrap items-center justify-between gap-1 bg-[#e8f5ef] px-3 py-2">
              <span className="text-sm font-medium text-gray-900">
                {b.student.name}
                <span className="ml-2 text-xs font-normal text-gray-600">
                  {[b.student.subject, b.student.level].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="text-xs text-gray-600">
                {b.collectedBy === "me"
                  ? b.directPayer
                    ? directPayerLabel(b.directPayer)
                    : "Paid directly to me"
                  : `Paid to ${payee.name}`}
              </span>
            </div>
            <table className="w-full min-w-[34rem] text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="px-3 py-1 font-medium">Date</th>
                  <th className="px-3 py-1 font-medium">Subject</th>
                  <th className="px-3 py-1 text-right font-medium">Hours</th>
                  <th className="px-3 py-1 text-right font-medium">Rate</th>
                  <th className="px-3 py-1 text-right font-medium">Billed</th>
                  {hasPlacement && <th className="px-3 py-1 text-right font-medium">Paid to {b.placementAgency}</th>}
                  <th className="px-3 py-1 text-right font-medium">Counted</th>
                  <th className="px-3 py-1 font-medium">Paid / status</th>
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r) => (
                  <tr key={r.id} className="border-t border-gray-100">
                    <td className="px-3 py-1.5 whitespace-nowrap">{fmtDay(r.date)}</td>
                    <td className="px-3 py-1.5 text-gray-600">{r.subject}</td>
                    <td className="px-3 py-1.5 text-right text-gray-600">{r.perSession ? "per session" : Number(r.hours.toFixed(2))}</td>
                    <td className="px-3 py-1.5 text-right text-gray-600">{formatSGD(r.rate)}</td>
                    <td className="px-3 py-1.5 text-right">{formatSGD(r.amount)}</td>
                    {hasPlacement && (
                      <td className="px-3 py-1.5 text-right text-amber-700">{r.placementFee > 0 ? formatSGD(r.placementFee) : ""}</td>
                    )}
                    <td className="px-3 py-1.5 text-right font-medium">{r.counted > 0 ? formatSGD(r.counted) : "—"}</td>
                    <td className={`px-3 py-1.5 text-xs ${TAG_CLASS[r.status] ?? ""}`}>{statusText(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))
      )}

      <div className="rounded-md bg-gray-50 p-3 text-sm">
        <div className="flex justify-between py-0.5">
          <span>Fees paid to {payee.name}</span>
          <span>{formatSGD(statement.feesPaidToPayee)}</span>
        </div>
        <div className="flex justify-between py-0.5">
          <span>{payee.name} owes you ({statement.sharePct}%)</span>
          <span>{formatSGD(statement.payeeOwesMe)}</span>
        </div>
        <div className="flex justify-between py-0.5">
          <span>Fees paid directly to you</span>
          <span>{statement.directGroups.length > 1 ? "" : formatSGD(statement.feesPaidDirect)}</span>
        </div>
        {statement.directGroups.map((g) => (
          <div key={g.payer} className="flex justify-between py-0.5 pl-4 text-gray-600">
            <span>{g.payer} – {g.students.join(", ")}</span>
            <span>{statement.directGroups.length > 1 ? formatSGD(g.total) : ""}</span>
          </div>
        ))}
        {statement.directGroups.length > 1 && (
          <div className="flex justify-between py-0.5 pl-4 font-medium">
            <span>Total paid directly to you</span>
            <span>{formatSGD(statement.feesPaidDirect)}</span>
          </div>
        )}
        <div className="flex justify-between py-0.5">
          <span>You owe {payee.name} ({owePct}% of direct fees)</span>
          <span>− {formatSGD(statement.iOwePayee)}</span>
        </div>
        {statement.placementReimbursement > 0 && (
          <>
            <div className="flex justify-between py-0.5">
              <span>Placement fee reimbursement ({owePct}% of {formatSGD(statement.placementBase)})</span>
              <span>{formatSGD(statement.placementReimbursement)}</span>
            </div>
            {statement.placementStudents.map((p) => (
              <div key={p.student} className="flex justify-between py-0.5 pl-4 text-gray-600">
                <span>{p.student}</span>
                <span>{formatSGD(p.base)}</span>
              </div>
            ))}
          </>
        )}
        {statement.items.map((i) => (
          <div key={i.id} className="flex justify-between py-0.5">
            <span>
              {i.description}
              {i.note ? <span className="text-gray-500"> ({i.note})</span> : null}
              <button
                onClick={() => onDeleteItem(i.id)}
                aria-label={`Remove ${i.description}`}
                className="ml-2 text-xs text-gray-400 hover:text-red-600"
              >
                ✕
              </button>
            </span>
            <span>{sign(i.amount)}</span>
          </div>
        ))}
        <div className="mt-1 flex justify-between border-t border-gray-300 pt-1.5 font-semibold">
          <span>{statement.net < 0 ? `Net: you owe ${payee.name}` : `Total ${payee.name} to reimburse you`}</span>
          <span>{formatSGD(Math.abs(statement.net))}</span>
        </div>
      </div>

      {(cf.unpaid.length > 0 || cf.paidLater.length > 0 || cf.writtenOff.length > 0) && (
        <div className="space-y-2 text-sm">
          {cf.unpaid.length > 0 && (
            <div className="rounded-md border border-red-200 bg-red-50 p-3">
              <p className="font-medium text-red-800">Not paid — carries forward ({formatSGD(cf.unpaidTotal)})</p>
              <p className="mt-1 text-xs text-red-800">
                {cf.unpaid.map((c) => `${c.student} ${fmtDay(c.date)} ${formatSGD(c.amount)}`).join(" · ")}
              </p>
            </div>
          )}
          {cf.paidLater.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
              <p className="font-medium text-amber-800">Paid after month end — next statement ({formatSGD(cf.paidLaterTotal)})</p>
              <p className="mt-1 text-xs text-amber-800">
                {cf.paidLater.map((c) => `${c.student} ${fmtDay(c.date)} ${formatSGD(c.amount)} (paid ${fmtDay(c.paidOn)})`).join(" · ")}
              </p>
            </div>
          )}
          {cf.writtenOff.length > 0 && (
            <div className="rounded-md border border-gray-200 bg-gray-50 p-3">
              <p className="font-medium text-gray-700">Written off ({formatSGD(cf.writtenOffTotal)})</p>
              <p className="mt-1 text-xs text-gray-600">
                {cf.writtenOff.map((c) => `${c.student} ${fmtDay(c.date)} ${formatSGD(c.amount)}`).join(" · ")}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
