import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { useTerms } from "../contexts/TerminologyContext";
import { formatSGD } from "../lib/paymentNotice";
import {
  formatDateFull,
  formatMonth,
  formatMonthName,
  formatDayMonth,
} from "../utils/dateFormat";
import { lessonAmount } from "../lib/paymentMode";
import { excludePractice } from "../lib/practice";
import {
  buildPaidReceiptMessage,
  buildPaymentRequestMessage,
  buildPaymentSummaryUrl,
} from "../lib/whatsapp";
import StatusBadge from "../components/StatusBadge";
import AppShell from "../components/AppShell";
import { confirmClosedMonthChange } from "../lib/closedMonths";
import { usePaidDate } from "../hooks/usePaidDate";
import { paidAtFromDay, paidDateLabel, paidDayOf } from "../lib/paidDate";
import MessagePreviewModal from "../components/MessagePreviewModal";
import { formatDMY } from "../lib/displayDate";

export default function Payments() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [askPaidDate, paidDateDialog] = usePaidDate();
  const terms = useTerms();
  const isPractitioner = user?.user_metadata?.user_type === "practitioner";
  const [cycles, setCycles] = useState([]);
  const [allStudents, setAllStudents] = useState([]);
  const [undoingCycleId, setUndoingCycleId] = useState(null);
  const [waivingCycleId, setWaivingCycleId] = useState(null);
  const [undoingWaiveId, setUndoingWaiveId] = useState(null);
  const [practitionerCompanies, setPractitionerCompanies] = useState([]);
  const [lessonDatesByCycle, setLessonDatesByCycle] = useState({});
  const [tutorProfile, setTutorProfile] = useState({});
  const [cycleProgress, setCycleProgress] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [preview, setPreview] = useState(null);

  const load = async () => {
    const [{ data, error }, { data: tutorData }, { data: studentsData }, { data: companiesData }] =
      await Promise.all([
        supabase
          .from("payment_cycles")
          .select(
            "*, students(name, subject, guardian_name, guardian_relationship, guardian_contact, payment_token, payment_mode, payment_cycle_count, payment_custom_day, company_id)",
          )
          .eq("tutor_id", user.id)
          .order("created_at", { ascending: false }),
        supabase
          .from("tutors")
          .select("full_name, paynow_number")
          .eq("id", user.id)
          .single(),
        supabase.from("students").select("*").eq("tutor_id", user.id),
        isPractitioner
          ? supabase.from("practitioner_companies").select("id, name").eq("tutor_id", user.id)
          : Promise.resolve({ data: [] }),
      ]);
    if (companiesData) setPractitionerCompanies(companiesData);
    if (error) setError(error.message);
    // All cycles (including archived/deleted students) are kept so they
    // can be written off from the Payments page. Practice students' notices
    // are test data and are left out of every list and count here.
    const studentsById = new Map((studentsData ?? []).map((s) => [s.id, s]));
    setCycles(excludePractice(data ?? [], studentsById));
    setAllStudents(studentsData ?? []);
    setTutorProfile(tutorData ?? {});

    const studentIds = [
      ...new Set((data ?? []).map((c) => c.student_id)),
    ];
    if (studentIds.length > 0) {
      const { data: lessonsData } = await supabase
        .from("lessons")
        .select("student_id, lesson_date")
        .eq("tutor_id", user.id)
        .in("student_id", studentIds)
        .eq("is_completed", true)
        .order("lesson_date", { ascending: true });
      const map = {};
      for (const c of (data ?? [])) {
        map[c.id] = (lessonsData ?? [])
          .filter(
            (l) =>
              l.student_id === c.student_id &&
              l.lesson_date >= c.period_start &&
              l.lesson_date <= c.period_end,
          )
          .map((l) => l.lesson_date);
      }
      setLessonDatesByCycle(map);
    }

    // "Due soon" / "in progress" students are mid-cycle: they have unbilled
    // completed lessons but haven't hit their full payment_cycle_count yet,
    // so no payment_cycles row exists for them at all. Compute that directly
    // from lessons rather than relying on payment_cycles, since that table
    // only gets a row once the whole cycle has landed.
    const students = (studentsData ?? []).filter((s) => !s.archived && !s.deleted_at);
    const pendingStudentIds = new Set(
      (data ?? [])
        .filter((c) => c.status === "pending" || c.status === "overdue")
        .map((c) => c.student_id),
    );
    if (students.length > 0) {
      const allStudentIds = students.map((s) => s.id);
      const { data: allLessons } = await supabase
        .from("lessons")
        .select(
          "student_id, lesson_date, payment_cycle_id, is_completed, duration_minutes, rate, rate_type",
        )
        .eq("tutor_id", user.id)
        .in("student_id", allStudentIds);

      const now = new Date();
      const todayStr = now.toISOString().slice(0, 10);

      // Backfill missing payment_cycles rows for monthly/custom_date students
      // whose prior-month lessons haven't triggered DB cycle creation yet.
      // On the recursive reload the lessons will have payment_cycle_id set,
      // so studentsNeedingBackfill will be empty and this won't loop.
      const thisMonthKeyForBackfill = todayStr.slice(0, 7);
      const studentsNeedingBackfill = students.filter((s) => {
        if (pendingStudentIds.has(s.id)) return false;
        const mode = s.payment_mode ?? "lessons";
        if (mode !== "monthly" && mode !== "custom_date") return false;
        return (allLessons ?? []).some(
          (l) =>
            l.student_id === s.id &&
            l.is_completed &&
            !l.payment_cycle_id &&
            l.lesson_date.slice(0, 7) < thisMonthKeyForBackfill,
        );
      });
      if (studentsNeedingBackfill.length > 0) {
        await Promise.all(
          studentsNeedingBackfill.map((s) =>
            supabase.rpc("recompute_payment_cycles", {
              p_student_id: s.id,
              p_tutor_id: user.id,
            }),
          ),
        );
        await load();
        return;
      }

      const result = [];
      for (const student of excludePractice(students)) {
        if (pendingStudentIds.has(student.id)) continue;
        const studentLessons = (allLessons ?? []).filter(
          (l) => l.student_id === student.id,
        );
        const mode = student.payment_mode ?? "lessons";
        const nextLesson = studentLessons
          .filter((l) => !l.is_completed && l.lesson_date >= todayStr)
          .sort((a, b) => (a.lesson_date < b.lesson_date ? -1 : 1))[0];

        // Monthly/custom-date billing has no fixed cycle size -- it's just
        // every unbilled completed lesson so far this month, accumulating
        // toward a total that's only actually due once the month ends (at
        // which point the backend creates a real payment_cycles row, shown
        // separately in `pending`). per_lesson billing gets a real cycle
        // the moment a lesson completes, so it never needs this estimate.
        if (mode === "monthly" || mode === "custom_date") {
          const thisMonthKey = todayStr.slice(0, 7);

          // Prior-month completed lessons with no cycle yet are overdue:
          // their end-of-month due date has passed but the DB trigger
          // hasn't fired to create a payment_cycles row for them.
          const priorOpenLessons = studentLessons.filter(
            (l) =>
              l.is_completed &&
              !l.payment_cycle_id &&
              l.lesson_date.slice(0, 7) < thisMonthKey,
          );
          if (priorOpenLessons.length > 0) {
            const priorAmount = priorOpenLessons.reduce(
              (sum, l) => sum + lessonAmount(l, student),
              0,
            );
            const earliestMonthKey = priorOpenLessons
              .map((l) => l.lesson_date.slice(0, 7))
              .sort()[0];
            const lessonWord =
              priorOpenLessons.length === 1
                ? terms.lesson.toLowerCase()
                : terms.lessons.toLowerCase();
            result.push({
              studentId: student.id,
              studentName: student.name,
              openCount: priorOpenLessons.length,
              cycleCount: null,
              monthLabel: formatMonth(`${earliestMonthKey}-01`),
              expectedAmount: priorAmount,
              nextLessonDate: nextLesson?.lesson_date ?? null,
              isFullyDue: false,
              isMonthlyDueSoon: false,
              isMonthlyOverdue: true,
              overdueLabel: `🔴 ${formatSGD(priorAmount)} overdue — ${priorOpenLessons.length} ${lessonWord} unpaid from ${formatMonth(`${earliestMonthKey}-01`)}`,
            });
          }

          const openLessons = studentLessons.filter(
            (l) =>
              l.is_completed &&
              !l.payment_cycle_id &&
              l.lesson_date.slice(0, 7) === thisMonthKey,
          );
          const scheduledThisMonth = studentLessons.filter(
            (l) =>
              !l.is_completed && l.lesson_date.slice(0, 7) === thisMonthKey,
          );
          if (openLessons.length === 0 && scheduledThisMonth.length === 0)
            continue;
          const completedAmount = openLessons.reduce(
            (sum, l) => sum + lessonAmount(l, student),
            0,
          );
          const scheduledAmount = scheduledThisMonth.reduce(
            (sum, l) => sum + lessonAmount(l, student),
            0,
          );

          const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0);
          const daysToEnd = Math.round(
            (endOfMonth -
              new Date(now.getFullYear(), now.getMonth(), now.getDate())) /
              (1000 * 60 * 60 * 24),
          );

          if (daysToEnd <= 7 && openLessons.length > 0) {
            const dueDateLabel = formatDayMonth(endOfMonth);
            let label = `⚠️ ${formatSGD(completedAmount)} due ${dueDateLabel}`;
            if (scheduledAmount > 0) {
              label += ` · +${formatSGD(scheduledAmount)} on ${dueDateLabel}`;
            }
            result.push({
              studentId: student.id,
              studentName: student.name,
              openCount: openLessons.length,
              cycleCount: null,
              monthLabel: formatMonth(now),
              expectedAmount: completedAmount + scheduledAmount,
              nextLessonDate: nextLesson?.lesson_date ?? null,
              isFullyDue: false,
              isMonthlyDueSoon: true,
              dueSoonLabel: label,
            });
            continue;
          }

          if (openLessons.length === 0) continue;
          result.push({
            studentId: student.id,
            studentName: student.name,
            openCount: openLessons.length,
            cycleCount: null,
            monthLabel: formatMonth(now),
            expectedAmount: completedAmount,
            nextLessonDate: nextLesson?.lesson_date ?? null,
            isFullyDue: false,
            isMonthlyDueSoon: false,
          });
          continue;
        }

        if (mode === "per_lesson") continue;

        const openLessonsAll = studentLessons.filter(
          (l) => l.is_completed && !l.payment_cycle_id,
        );
        const openCount = openLessonsAll.length;
        const cycleCount = student.payment_cycle_count ?? 4;
        if (openCount === 0) continue;

        const cycleLessons = [...openLessonsAll]
          .sort((a, b) => (a.lesson_date < b.lesson_date ? -1 : 1))
          .slice(-cycleCount);
        const cycleAmount = cycleLessons.reduce(
          (sum, l) => sum + lessonAmount(l, student),
          0,
        );
        // Once only the final lesson of the cycle is left, the tutor needs to
        // know the full amount that will be due, not just what's accumulated
        // so far -- project the remaining lesson at the cycle's average rate.
        const expectedAmount =
          openCount === cycleCount - 1
            ? (cycleAmount / openCount) * cycleCount
            : cycleAmount;

        // Identify the lesson that will actually complete this cycle (the
        // Nth lesson), not just the soonest scheduled lesson overall -- if
        // that completing lesson falls in a future month, the tutor cares
        // about which month payment is due in, not the next lesson's date.
        const scheduledNeeded = Math.max(cycleCount - openCount, 0);
        const upcoming = studentLessons
          .filter((l) => !l.is_completed && l.lesson_date >= todayStr)
          .sort((a, b) => (a.lesson_date < b.lesson_date ? -1 : 1));
        const completingLesson =
          upcoming.length >= scheduledNeeded && scheduledNeeded > 0
            ? upcoming[scheduledNeeded - 1]
            : null;
        const completingMonthLabel =
          completingLesson &&
          completingLesson.lesson_date.slice(0, 7) !== todayStr.slice(0, 7)
            ? formatMonthName(completingLesson.lesson_date)
            : null;

        const sevenDaysOutStr = new Date(now.getTime() + 7 * 86400000)
          .toISOString()
          .slice(0, 10);
        const isLessonsDueSoon = Boolean(
          completingLesson && completingLesson.lesson_date <= sevenDaysOutStr,
        );

        result.push({
          studentId: student.id,
          studentName: student.name,
          openCount,
          cycleCount,
          expectedAmount,
          nextLessonDate: nextLesson?.lesson_date ?? null,
          completingLessonDate: completingLesson?.lesson_date ?? null,
          completingMonthLabel,
          isLessonsDueSoon,
          isFullyDue: openCount >= cycleCount,
        });
      }
      setCycleProgress(result);
    }

    setLoading(false);
  };

  useEffect(() => {
    const run = async () => {
      await load();
    };
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleMarkPaid = async (id) => {
    const target = cycles.find((c) => c.id === id);
    const paidDay = await askPaidDate({
      subtitle: target ? `${target.students?.name ?? ""} · ${formatSGD(Number(target.amount_due))}` : undefined,
    });
    if (!paidDay) return;
    if (!(await confirmClosedMonthChange({ tutorId: user.id, kind: "paid", paidOn: paidDateLabel(paidDay), dateKeys: [target?.period_end, paidDay] }))) return;
    setError(null);
    const { error } = await supabase
      .from("payment_cycles")
      .update({ status: "paid", paid_at: paidAtFromDay(paidDay) })
      .eq("id", id)
      .eq("tutor_id", user.id);
    if (error) {
      setError(error.message);
      showToast(error.message, "error");
      return;
    }
    await load();
    showToast("Marked as paid.");
  };

  // Changes the date a paid notice was received (moves it between months' cash figures).
  const handleEditPaidDate = async (c) => {
    const oldDay = paidDayOf(c.paid_at);
    const newDay = await askPaidDate({
      title: "Edit paid date",
      subtitle: `${c.students?.name ?? ""} · ${formatSGD(Number(c.amount_due))}`,
      defaultDay: oldDay,
      confirmLabel: "Save date",
    });
    if (!newDay || newDay === oldDay) return;
    if (!(await confirmClosedMonthChange({ tutorId: user.id, kind: "paid_date", dateKeys: [c.period_end, oldDay, newDay] }))) return;
    const { error } = await supabase
      .from("payment_cycles")
      .update({ paid_at: paidAtFromDay(newDay) })
      .eq("id", c.id)
      .eq("tutor_id", user.id)
      .eq("status", "paid");
    if (error) {
      showToast(error.message, "error");
      return;
    }
    await load();
    showToast("Paid date updated.");
  };

  const handleRequestPayment = (cycle) => {
    const message = buildPaymentRequestMessage({
      studentName: cycle.students?.name,
      subject: cycle.students?.subject,
      lessonDates: lessonDatesByCycle[cycle.id] ?? [],
      amountDue: cycle.amount_due,
      tutorName: tutorProfile.full_name,
      guardianName: cycle.students?.guardian_name,
      paymentLink: isPractitioner
        ? null
        : buildPaymentSummaryUrl(cycle.students?.payment_token),
      paynowNumber: tutorProfile.paynow_number,
      paymentMode: cycle.students?.payment_mode,
      monthLabel: formatMonth(cycle.period_end),
      dueDateLabel: formatDateFull(cycle.period_end),
    });
    setPreview({
      title: "Payment request",
      message,
      mode: "whatsapp",
      phone: cycle.students?.guardian_contact,
    });
  };

  const handleUndoCycle = async (cycleId) => {
    if (
      !window.confirm(
        "Undo this cycle? The lessons will return to normal billing.",
      )
    )
      return;
    if (!(await confirmClosedMonthChange({ tutorId: user.id, kind: "notice", dateKeys: [cycles.find((c) => c.id === cycleId)?.period_end] }))) return;
    setUndoingCycleId(cycleId);
    const { error } = await supabase.rpc("delete_manual_closeout_cycle", {
      p_cycle_id: cycleId,
    });
    setUndoingCycleId(null);
    if (error) {
      setError(error.message);
      showToast(error.message, "error");
      return;
    }
    await load();
    showToast("Cycle undone.");
  };

  const handleWaiveCycle = async (cycleId) => {
    const cycle = cycles.find((c) => c.id === cycleId);
    const name = cycle?.students?.name ?? "this student";
    const amount = cycle ? formatSGD(Number(cycle.amount_due)) : "";
    if (
      !window.confirm(
        `Write off ${amount} from ${name}? This removes it from Pending. It won't count as Collected.`,
      )
    )
      return;
    if (!(await confirmClosedMonthChange({ tutorId: user.id, kind: "notice", dateKeys: [cycle?.period_end] }))) return;
    setWaivingCycleId(cycleId);
    const { error } = await supabase
      .from("payment_cycles")
      .update({
        status: "waived",
        waived_from_status: cycle.status,
        waived_at: new Date().toISOString(),
      })
      .eq("id", cycleId)
      .eq("tutor_id", user.id);
    setWaivingCycleId(null);
    if (error) {
      setError(error.message);
      showToast(error.message, "error");
      return;
    }
    await load();
    showToast("Written off.");
  };

  const handleUndoWaive = async (cycleId, waivedFromStatus) => {
    if (
      !window.confirm(
        "Undo write-off? This will restore the cycle to its previous status.",
      )
    )
      return;
    if (!(await confirmClosedMonthChange({ tutorId: user.id, kind: "notice", dateKeys: [cycles.find((c) => c.id === cycleId)?.period_end] }))) return;
    setUndoingWaiveId(cycleId);
    const { error } = await supabase
      .from("payment_cycles")
      .update({ status: waivedFromStatus, waived_at: null, waived_from_status: null })
      .eq("id", cycleId)
      .eq("tutor_id", user.id);
    setUndoingWaiveId(null);
    if (error) {
      setError(error.message);
      showToast(error.message, "error");
      return;
    }
    await load();
    showToast("Write-off undone.");
  };

  const handleSendReceipt = (cycle) => {
    const message = buildPaidReceiptMessage({
      studentName: cycle.students?.name,
      subject: cycle.students?.subject,
      lessonDates: lessonDatesByCycle[cycle.id] ?? [],
      amountDue: cycle.amount_due,
      tutorName: tutorProfile.full_name,
      guardianName: cycle.students?.guardian_name,
    });
    setPreview({
      title: "Payment receipt",
      message,
      mode: "whatsapp",
      phone: cycle.students?.guardian_contact,
    });
  };

  const pending = cycles.filter((c) => c.status === "pending" || c.status === "overdue");
  const settled = cycles.filter((c) => c.status === "paid");
  const writtenOff = cycles.filter((c) => c.status === "waived");
  const companiesById = Object.fromEntries(practitionerCompanies.map((c) => [c.id, c.name]));
  const studentStatusById = new Map(
    allStudents.map((s) => [s.id, { archived: !!s.archived, deleted: !!s.deleted_at }]),
  );
  const fullyDue = cycleProgress.filter((p) => p.isFullyDue);
  const dueSoon = cycleProgress.filter(
    (p) => !p.isFullyDue && p.cycleCount != null && p.isLessonsDueSoon,
  );
  const monthlyDueSoon = cycleProgress.filter(
    (p) => !p.isFullyDue && p.cycleCount == null && p.isMonthlyDueSoon,
  );
  const monthlyOverdue = cycleProgress.filter((p) => p.isMonthlyOverdue);
  const inProgress = cycleProgress.filter(
    (p) =>
      !p.isFullyDue &&
      !p.isMonthlyDueSoon &&
      !p.isMonthlyOverdue &&
      (p.cycleCount == null || !p.isLessonsDueSoon),
  );
  const noticesCount =
    pending.length + fullyDue.length + dueSoon.length + monthlyDueSoon.length + monthlyOverdue.length;
  const hasHistory = settled.length > 0 || writtenOff.length > 0;

  return (
    <AppShell>
      {error && <p className="text-sm text-red-600">{error}</p>}

      {!isPractitioner && (
        <div className="mb-4 text-right">
          <Link to="/statements" className="text-sm font-medium text-[#1b2d4f] hover:underline">
            Agency statements →
          </Link>
        </div>
      )}

      <section>
        <h2 className="mb-3 text-base font-semibold text-gray-900">
          Payment notices due {noticesCount > 0 && `(${noticesCount})`}
        </h2>
        {loading ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : noticesCount === 0 && !hasHistory ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-gray-100 bg-white px-6 py-12 text-center shadow-sm">
            <p className="mb-4 text-5xl">💰</p>
            <p className="max-w-sm text-sm text-gray-600">
              No payments yet.
            </p>
          </div>
        ) : noticesCount === 0 ? (
          <p className="text-sm text-gray-500">
            No payments due. A notice appears here automatically once a {terms.student.toLowerCase()}
            accumulates 4 {terms.lessons.toLowerCase()}.
          </p>
        ) : (
          <ul className="space-y-3">
            {fullyDue.map((p) => (
              <li
                key={`fullydue-${p.studentId}`}
                className="rounded-md border border-amber-200 bg-amber-50 p-4 transition hover:shadow-md"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-2 font-medium text-gray-900">
                    {p.studentName}
                    <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                      ⚠️ Payment due
                    </span>
                  </span>
                  <span className="font-semibold text-gray-900">
                    {formatSGD(p.expectedAmount)}
                  </span>
                </div>
                <p className="text-sm text-gray-600">
                  ⚠️ {formatSGD(p.expectedAmount)} due — {p.cycleCount} {terms.lessons.toLowerCase()}
                  completed
                </p>
              </li>
            ))}
            {dueSoon.map((p) => (
              <li
                key={`duesoon-${p.studentId}`}
                className="rounded-md border border-amber-200 bg-amber-50 p-4 transition hover:shadow-md"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-2 font-medium text-gray-900">
                    {p.studentName}
                    <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                      ⚠️ Due soon
                    </span>
                  </span>
                  <span className="font-semibold text-gray-900">
                    {formatSGD(p.expectedAmount)}
                  </span>
                </div>
                <p className="text-sm text-gray-600">
                  {p.openCount}/{p.cycleCount} {terms.lessons.toLowerCase()} done
                  {p.completingLessonDate &&
                    ` · Payment due after ${terms.lesson.toLowerCase()} ${p.cycleCount} on ${formatDayMonth(p.completingLessonDate)}`}
                </p>
              </li>
            ))}
            {monthlyDueSoon.map((p) => (
              <li
                key={`monthlyduesoon-${p.studentId}`}
                className="rounded-md border border-amber-200 bg-amber-50 p-4 transition hover:shadow-md"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-2 font-medium text-gray-900">
                    {p.studentName}
                    <span className="inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                      ⚠️ Due soon
                    </span>
                  </span>
                  <span className="font-semibold text-gray-900">
                    {formatSGD(p.expectedAmount)}
                  </span>
                </div>
                <p className="text-sm text-gray-600">{p.dueSoonLabel}</p>
              </li>
            ))}
            {monthlyOverdue.map((p) => (
              <li
                key={`monthovd-${p.studentId}`}
                className="rounded-md border border-red-200 bg-red-50 p-4 transition hover:shadow-md"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="flex items-center gap-2 font-medium text-gray-900">
                    {p.studentName}
                    <span className="inline-block rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800">
                      🔴 Overdue
                    </span>
                  </span>
                  <span className="font-semibold text-gray-900">
                    {formatSGD(p.expectedAmount)}
                  </span>
                </div>
                <p className="text-sm text-gray-600">{p.overdueLabel}</p>
              </li>
            ))}
            {pending.map((c) => {
              const stuStatus = studentStatusById.get(c.student_id);
              const borderClass = c.status === "overdue"
                ? "border-red-200 bg-red-50"
                : "border-amber-200 bg-amber-50";
              return (
                <li
                  key={c.id}
                  className={`rounded-md border p-4 transition hover:shadow-md ${borderClass}`}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex flex-wrap items-center gap-2 font-medium text-gray-900">
                      {c.students?.name}
                      <StatusBadge status={c.status} />
                      {stuStatus?.deleted && (
                        <span className="inline-block rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-500">
                          Deleted
                        </span>
                      )}
                      {!stuStatus?.deleted && stuStatus?.archived && (
                        <span className="inline-block rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-500">
                          Archived
                        </span>
                      )}
                      {c.is_manual_closeout && (
                        <span className="inline-block rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-800">
                          Partial cycle
                        </span>
                      )}
                    </span>
                    <span className="font-semibold text-gray-900">
                      {formatSGD(c.amount_due)}
                    </span>
                  </div>
                  {isPractitioner && c.students?.company_id && (
                    <p className="mb-1 text-xs text-gray-500">
                      {companiesById[c.students.company_id] ?? "—"}
                    </p>
                  )}
                  <p className="mb-3 text-sm text-gray-600">
                    {formatDMY(c.period_start)} to {formatDMY(c.period_end)}
                    {c.students?.guardian_name &&
                      ` · ${c.students.guardian_name}${
                        c.students.guardian_relationship
                          ? ` (${c.students.guardian_relationship.charAt(0).toUpperCase()}${c.students.guardian_relationship.slice(1)})`
                          : ""
                      }`}
                    {c.students?.guardian_contact &&
                      ` · Contact: ${c.students.guardian_contact}`}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => handleMarkPaid(c.id)}
                      className="min-h-11 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 transition hover:bg-gray-100"
                    >
                      Mark as paid
                    </button>
                    <button
                      onClick={() => handleRequestPayment(c)}
                      className="min-h-11 rounded-md bg-orange-500 px-3 text-sm font-medium text-white transition hover:bg-orange-600 hover:shadow"
                    >
                      💬 Request Payment
                    </button>
                    {c.is_manual_closeout && (
                      <button
                        onClick={() => handleUndoCycle(c.id)}
                        disabled={undoingCycleId === c.id}
                        className="min-h-11 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 transition hover:bg-gray-100 disabled:opacity-50"
                      >
                        {undoingCycleId === c.id ? "Undoing..." : "Undo"}
                      </button>
                    )}
                    <button
                      onClick={() => handleWaiveCycle(c.id)}
                      disabled={waivingCycleId === c.id}
                      className="min-h-11 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-500 transition hover:bg-gray-100 disabled:opacity-50"
                    >
                      {waivingCycleId === c.id ? "Writing off…" : "Write off"}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {inProgress.length > 0 && (
        <section>
          <h2 className="mb-3 text-base font-semibold text-gray-900">
            Current cycles in progress
          </h2>
          <ul className="space-y-3">
            {inProgress.map((p) => (
              <li
                key={`inprogress-${p.studentId}`}
                className="rounded-md border border-blue-200 bg-blue-50 p-4"
              >
                <div className="mb-1 flex items-center justify-between">
                  <span className="font-medium text-gray-900">
                    {p.studentName}
                  </span>
                  <span className="font-semibold text-gray-900">
                    {formatSGD(p.expectedAmount)}
                  </span>
                </div>
                <p className="text-sm text-gray-600">
                  {p.cycleCount != null
                    ? `${p.openCount}/${p.cycleCount} ${terms.lessons.toLowerCase()} done`
                    : `${p.monthLabel}: ${p.openCount} ${p.openCount === 1 ? terms.lesson.toLowerCase() : terms.lessons.toLowerCase()} done`}
                  {p.completingMonthLabel
                    ? ` · Payment due in ${p.completingMonthLabel}`
                    : p.nextLessonDate &&
                      ` · Next ${terms.lesson.toLowerCase()} on ${formatDMY(p.nextLessonDate)}`}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {writtenOff.length > 0 && (
        <section>
          <h2 className="mb-3 text-base font-semibold text-gray-900">
            Written off ({writtenOff.length})
          </h2>
          <ul className="space-y-3">
            {writtenOff.map((c) => {
              const stuStatus = studentStatusById.get(c.student_id);
              return (
                <li
                  key={c.id}
                  className="rounded-md border border-gray-200 bg-gray-50 p-4"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="flex flex-wrap items-center gap-2 font-medium text-gray-500">
                      {c.students?.name}
                      <span className="inline-block rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-500">
                        ✕ Written off
                      </span>
                      {stuStatus?.deleted && (
                        <span className="inline-block rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-500">
                          Deleted
                        </span>
                      )}
                      {!stuStatus?.deleted && stuStatus?.archived && (
                        <span className="inline-block rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-500">
                          Archived
                        </span>
                      )}
                    </span>
                    <span className="font-semibold text-gray-400 line-through">
                      {formatSGD(c.amount_due)}
                    </span>
                  </div>
                  <p className="mb-3 text-sm text-gray-500">
                    {formatDMY(c.period_start)} to {formatDMY(c.period_end)}
                    {c.waived_at &&
                      ` · Written off ${formatDMY(c.waived_at.slice(0, 10))}`}
                  </p>
                  <button
                    onClick={() => handleUndoWaive(c.id, c.waived_from_status)}
                    disabled={undoingWaiveId === c.id}
                    className="min-h-11 rounded-md border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 transition hover:bg-gray-100 disabled:opacity-50"
                  >
                    {undoingWaiveId === c.id ? "Undoing…" : "Undo write-off"}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-base font-semibold text-gray-900">History</h2>
        {loading ? (
          <p className="text-sm text-gray-500">Loading...</p>
        ) : settled.length === 0 ? (
          <p className="text-sm text-gray-500">
            No settled payment cycles yet.
          </p>
        ) : (
          <>
            <ul className="space-y-3 sm:hidden">
              {settled.map((c) => (
                <li
                  key={c.id}
                  className="rounded-md border border-gray-200 bg-white p-4"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <div>
                      <span className="font-medium text-gray-900">
                        {c.students?.name}
                      </span>
                      {isPractitioner && c.students?.company_id && (
                        <p className="text-xs text-gray-500">
                          {companiesById[c.students.company_id] ?? "—"}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {c.is_manual_closeout && (
                        <span className="inline-block rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-800">
                          Partial cycle
                        </span>
                      )}
                      <StatusBadge status={c.status} />
                    </div>
                  </div>
                  <p className="text-sm text-gray-600">
                    {formatDMY(c.period_start)} – {formatDMY(c.period_end)} ·{" "}
                    {formatSGD(c.amount_due)}
                  </p>
                  {c.status === "paid" && c.paid_at && !isPractitioner && (
                    <p className="mt-1 text-xs text-gray-500">
                      Paid {formatDMY(c.paid_at)} ·{" "}
                      <button type="button" onClick={() => handleEditPaidDate(c)} className="font-medium text-[#0f7a58] underline">
                        Edit paid date
                      </button>
                    </p>
                  )}
                  {c.status === "paid" && (
                    <button
                      onClick={() => handleSendReceipt(c)}
                      className="mt-2 min-h-11 rounded-md bg-[#1b2d4f] px-3 text-xs font-medium text-white transition hover:bg-[#15243f] hover:shadow"
                    >
                      💬 Send WhatsApp Receipt
                    </button>
                  )}
                </li>
              ))}
            </ul>
            <div className="hidden overflow-hidden rounded-md border border-gray-200 bg-white sm:block">
              <table className="w-full text-left text-sm">
                <thead className="bg-gray-50 text-gray-500">
                  <tr>
                    <th className="px-4 py-2 font-medium">{terms.student}</th>
                    <th className="px-4 py-2 font-medium">Period</th>
                    <th className="px-4 py-2 font-medium">Amount</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {settled.map((c) => (
                    <tr key={c.id} className="transition hover:bg-gray-50">
                      <td className="px-4 py-3 text-gray-900">
                        {c.students?.name}
                        {isPractitioner && c.students?.company_id && (
                          <p className="text-xs text-gray-500">
                            {companiesById[c.students.company_id] ?? "—"}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-700">
                        {formatDMY(c.period_start)} –{" "}
                        {formatDMY(c.period_end)}
                      </td>
                      <td className="px-4 py-3 text-gray-700">
                        {formatSGD(c.amount_due)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <StatusBadge status={c.status} />
                          {c.is_manual_closeout && (
                            <span className="inline-block rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-800">
                              Partial cycle
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {c.status === "paid" && c.paid_at && !isPractitioner && (
                          <button
                            onClick={() => handleEditPaidDate(c)}
                            className="mr-4 text-xs font-medium text-[#0f7a58] underline"
                            title={`Paid ${formatDMY(c.paid_at)}`}
                          >
                            Paid {formatDMY(c.paid_at)} · Edit
                          </button>
                        )}
                        {c.status === "paid" && (
                          <button
                            onClick={() => handleSendReceipt(c)}
                            className="font-medium text-[#5ecfaa] hover:text-[#1b2d4f]"
                          >
                            💬 Send WhatsApp Receipt
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {paidDateDialog}

      {!isPractitioner && (
        <div className="mt-6 text-center">
          <Link
            to="/year-end-report"
            className="text-sm text-[#1b2d4f] underline decoration-dotted underline-offset-2 hover:text-[#5ecfaa]"
          >
            Year-end income report (for tax filing)
          </Link>
          <span className="mx-2 text-gray-300" aria-hidden="true">·</span>
          <Link
            to="/month-close"
            className="text-sm text-[#1b2d4f] underline decoration-dotted underline-offset-2 hover:text-[#5ecfaa]"
          >
            Month-end close
          </Link>
        </div>
      )}

      {preview && (
        <MessagePreviewModal
          title={preview.title}
          initialMessage={preview.message}
          mode={preview.mode}
          phone={preview.phone}
          onClose={() => setPreview(null)}
        />
      )}
    </AppShell>
  );
}
