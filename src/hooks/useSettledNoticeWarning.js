import { useEffect, useState } from "react";
import { buildSettledDeleteBody, findSettledNoticeLessons } from "../lib/lessonDelete";

// For the inline "delete this lesson?" boxes. While `enabled`, looks up whether the
// lesson(s) sit on a paid / written-off notice.
//   loading: the check has not finished (keep the delete button disabled)
//   body:    the warning text, or null when there is nothing to warn about
//   failed:  the check itself failed (the box says so; delete is still allowed)
export function useSettledNoticeWarning(tutorId, lessonIds, enabled) {
  const key = enabled ? (lessonIds ?? []).join(",") : "";
  const [state, setState] = useState({ key: "", rows: [], failed: false });

  useEffect(() => {
    if (!enabled || !tutorId || !key) return;
    let cancelled = false;
    findSettledNoticeLessons(tutorId, key.split(","))
      .then((rows) => {
        if (!cancelled) setState({ key, rows, failed: false });
      })
      .catch((e) => {
        console.error("[lessonDelete] could not check the lesson's notice", e);
        if (!cancelled) setState({ key, rows: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [tutorId, key, enabled]);

  if (!enabled || !key) return { loading: false, body: null, failed: false, warn: false };
  if (state.key !== key) return { loading: true, body: null, failed: false, warn: false };
  const body = buildSettledDeleteBody(state.rows);
  return { loading: false, body, failed: state.failed, warn: Boolean(body) };
}
