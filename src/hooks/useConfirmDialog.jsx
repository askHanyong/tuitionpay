import { useCallback, useState } from "react";
import ConfirmDialog from "../components/ConfirmDialog";

// const [choose, confirmDialog] = useConfirmDialog();
// const key = await choose({ title, body, actions: [{ key: "ok", label: "Delete", danger: true }] });
// key is the chosen action's key, or null when cancelled. Render {confirmDialog} once.
export function useConfirmDialog() {
  const [req, setReq] = useState(null);
  const choose = useCallback(
    (opts) =>
      new Promise((resolve) => {
        setReq({ ...opts, resolve });
      }),
    [],
  );
  const dialog = req ? (
    <ConfirmDialog
      title={req.title}
      body={req.body}
      actions={req.actions}
      cancelLabel={req.cancelLabel}
      onDone={(key) => {
        req.resolve(key);
        setReq(null);
      }}
    />
  ) : null;
  return [choose, dialog];
}
