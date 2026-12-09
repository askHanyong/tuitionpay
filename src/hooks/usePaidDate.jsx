import { useCallback, useState } from "react";
import PaidDateDialog from "../components/PaidDateDialog";

// const [askPaidDate, paidDateDialog] = usePaidDate();
// const day = await askPaidDate({ subtitle: "Amy · $480" });   // "YYYY-MM-DD" or null
// ...render {paidDateDialog} once in the page.
export function usePaidDate() {
  const [req, setReq] = useState(null);
  const ask = useCallback(
    (opts = {}) =>
      new Promise((resolve) => {
        setReq({ ...opts, resolve });
      }),
    [],
  );
  const dialog = req ? (
    <PaidDateDialog
      title={req.title || "Mark as paid"}
      subtitle={req.subtitle}
      defaultDay={req.defaultDay}
      confirmLabel={req.confirmLabel}
      onDone={(value) => {
        req.resolve(value);
        setReq(null);
      }}
    />
  ) : null;
  return [ask, dialog];
}
