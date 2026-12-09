-- ============================================================
-- 066_fix_closeoff_notice_after_lesson_delete.sql   (PROPOSED: run manually)
--
-- Lumina cash statement, Phase 0c. Automatic pending notices rebuild themselves
-- when a lesson is deleted; pending CLOSE-OFF (manual) notices do not, so their
-- total goes stale and the parent would be asked for the wrong amount.
--
-- After a lesson is deleted:
--   * if it was on a pending / overdue close-off notice, that notice's amount_due
--     becomes the total of its remaining lessons, or the notice is removed when no
--     lessons are left;
--   * period_start / period_end are left alone on purpose, so a lesson that is
--     deleted and re-added on the same day attaches to the notice again
--     (attach_lessons_to_manual_notices, migration 065);
--   * paid / written-off notices are NEVER touched (their amount stays as billed);
--   * automatic notices are untouched (recompute_payment_cycles handles them).
-- The trigger never blocks a delete: any error becomes a WARNING.
--
-- Adds one function and one trigger. Changes no table, column, policy or other
-- function. Depends on lesson_fee_amount() from migration 065.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fix_closeoff_notice_after_lesson_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cycle  payment_cycles%ROWTYPE;
  v_hourly numeric(10, 2);
  v_left   integer;
  v_total  numeric;
BEGIN
  BEGIN
    IF OLD.payment_cycle_id IS NULL THEN
      RETURN OLD;
    END IF;

    SELECT * INTO v_cycle
    FROM payment_cycles
    WHERE id = OLD.payment_cycle_id
      AND is_manual_closeout
      AND status IN ('pending', 'overdue');
    IF NOT FOUND THEN
      RETURN OLD;
    END IF;

    SELECT hourly_rate INTO v_hourly FROM students WHERE id = v_cycle.student_id;

    -- AFTER DELETE: the deleted lesson is already gone from this count.
    SELECT COUNT(*),
           COALESCE(SUM(lesson_fee_amount(l.rate_type, l.rate, l.duration_minutes, v_hourly)), 0)
    INTO v_left, v_total
    FROM lessons l
    WHERE l.payment_cycle_id = v_cycle.id;

    IF v_left = 0 THEN
      DELETE FROM payment_cycles WHERE id = v_cycle.id;
    ELSIF v_total IS DISTINCT FROM v_cycle.amount_due THEN
      UPDATE payment_cycles SET amount_due = v_total WHERE id = v_cycle.id;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- Never let notice bookkeeping block deleting a lesson.
    RAISE WARNING 'fix_closeoff_notice_after_lesson_delete: %', SQLERRM;
  END;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.fix_closeoff_notice_after_lesson_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS fix_closeoff_notice_after_lesson_delete ON public.lessons;
CREATE TRIGGER fix_closeoff_notice_after_lesson_delete
  AFTER DELETE ON public.lessons
  FOR EACH ROW
  EXECUTE FUNCTION public.fix_closeoff_notice_after_lesson_delete();

COMMIT;

-- ============================================================
-- Read-only checks (run manually after the migration).
-- ============================================================
-- -- N1. Trigger and function in place (expect 1 row each).
-- SELECT tgname FROM pg_trigger WHERE tgname = 'fix_closeoff_notice_after_lesson_delete' AND NOT tgisinternal;
-- SELECT proname FROM pg_proc WHERE proname = 'fix_closeoff_notice_after_lesson_delete';
--
-- -- N2. Pending close-off notices whose amount differs from their lessons, or that
-- --     have no lessons at all (expect 0 rows; same as check M1 in migration 065).
-- SELECT pc.id, s.name, pc.period_start, pc.period_end, pc.amount_due,
--        (SELECT count(*) FROM lessons l WHERE l.payment_cycle_id = pc.id) AS lessons_on_notice
-- FROM payment_cycles pc JOIN students s ON s.id = pc.student_id
-- WHERE pc.is_manual_closeout AND pc.status IN ('pending', 'overdue')
--   AND (NOT EXISTS (SELECT 1 FROM lessons l WHERE l.payment_cycle_id = pc.id)
--        OR abs(pc.amount_due - (SELECT coalesce(sum(lesson_fee_amount(l.rate_type, l.rate, l.duration_minutes, s.hourly_rate)), 0)
--                                FROM lessons l WHERE l.payment_cycle_id = pc.id)) > 0.01);
