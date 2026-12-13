import { useConfirmDialog } from "../hooks/useConfirmDialog";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { formatSGD } from "../lib/paymentNotice";
import { formatDateFull, formatMonth } from "../utils/dateFormat";
import { paymentModeLabel, lessonAmount } from "../lib/paymentMode";
import { useToast } from "../contexts/ToastContext";
import {
  buildPaidReceiptMessage,
  buildPaymentRequestMessage,
  buildPaymentSummaryUrl,
} from "../lib/whatsapp";
import { useAuth } from "../contexts/AuthContext";
import { useTerms } from "../contexts/TerminologyContext";
import { buildGoogleMapsUrl } from "../lib/maps";
import { CLIENT_TYPE_LABEL } from "../lib/practitioner";
import AppShell from "../components/AppShell";
import { confirmClosedMonthChange, latestUnbilledLessonDate, studentOwedDates } from "../lib/closedMonths";
import { usePaidDate } from "../hooks/usePaidDate";
import { paidAtFromDay, paidDayOf } from "../lib/paidDate";
import { closeoffRpc, prepareCloseoff } from "../lib/closeoff";
import StatusBadge from "../components/StatusBadge";
import ScheduleLessonsModal from "../components/ScheduleLessonsModal";
import MessagePreviewModal from "../components/MessagePreviewModal";
import ProgressReportModal from "../components/ProgressReportModal";
import ArchiveDeletePromptModal from "../components/ArchiveDeletePromptModal";
import PracticeBadge from "../components/PracticeBadge";
import SchoolExamLine from "../components/SchoolExamLine";
import PracticeToggle from "../components/PracticeToggle";
import { formatDMY } from "../lib/displayDate";

export default function StudentProfile() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [askPaidDate, paidDateDialog] = usePaidDate();
  const [choose, confirmDialog] = useConfirmDialog();
  const { user } = useAuth();
  const isPractitioner = user?.user_metadata?.user_type === "practitioner";
  const terms = useTerms();
  const [student, setStudent] = useState(null);
  const [lessons, setLessons] = useState([]);
  const [cycles, setCycles] = useState([]);
  const [tutorProfile, setTutorProfile] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [noteDrafts, setNoteDrafts] = useState({});
  const [savingNoteId, setSavingNoteId] = useState(null);
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [scheduling, setScheduling] = useState(false);
  const [preview, setPreview] = useState(null);
  const [reporting, setReporting] = useState(false);
  const [primarySubject, setPrimarySubject] = useState(null);
  const [billNowOpen, setBillNowOpen] = useState(false);
  const [billNowLoading, setBillNowLoading] = useState(false);
  const [billNowError, setBillNowError] = useState(null);
  const [archivePrompt, setArchivePrompt] = useState(null); // { pendingAmount, unbilledAmount }
  const [archiveLoading, setArchiveLoading] = useState(false);

  // Booking link
  const [bookingLink, setBookingLink] = useState(null);
  const [bookingLinkLoading, setBookingLinkLoading] = useState(false);
  const [bookingLinkError, setBookingLinkError] = useState(null);

  const executeArchive = async () => {
    const { error } = await supabase
      .from("students")
      .update({ archived: true })
      .eq("id", student.id)
      .eq("tutor_id", user.id);
    if (error) {
      showToast(error.message, "error");
      return false;
    }
    showToast(`${terms.student} archived.`);
    navigate("/students");
    return true;
  };

  const handleArchive = async () => {
    if (!student) return;
    const [{ data: cycles }, { data: openLessons }] = await Promise.all([
      supabase
        .from("payment_cycles")
        .select("amount_due")
        .eq("tutor_id", user.id)
        .eq("student_id", student.id)
        .in("status", ["pending", "overdue"]),
      supabase
        .from("lessons")
        .select("rate, rate_type, duration_minutes")
        .eq("tutor_id", user.id)
        .eq("student_id", student.id)
        .eq("is_completed", true)
        .is("payment_cycle_id", null),
    ]);
    const pendingAmount = (cycles ?? []).reduce((s, c) => s + Number(c.amount_due), 0);
    const unbilledAmount = (openLessons ?? []).reduce((s, l) => s + lessonAmount(l, student), 0);
    if (pendingAmount > 0 || unbilledAmount > 0) {
      setArchivePrompt({ pendingAmount, unbilledAmount });
      return;
    }
    if (!window.confirm(`Archive ${student.name}? They won't appear in your active list but their history is preserved.`)) return;
    await executeArchive();
  };

  const handleArchivePromptBillNow = async () => {
    if (!(await confirmClosedMonthChange({ tutorId: user.id, kind: "notice", skip: student.is_practice, dateKeys: () => latestUnbilledLessonDate(user.id, student.id) }))) return;
    const prep = await prepareCloseoff({ tutorId: user.id, studentId: student.id, studentName: student.name, choose });
    if (!prep.ok) return;
    setArchiveLoading(true);
    const { error } = await closeoffRpc(student.id, prep.includeIds);
    if (error) { showToast(error.message, "error"); setArchiveLoading(false); return; }
    await executeArchive();
    setArchiveLoading(false);
    setArchivePrompt(null);
  };

  const handleArchivePromptWriteOffAll = async () => {
    if (!(await confirmClosedMonthChange({ tutorId: user.id, kind: "notice", skip: student.is_practice, dateKeys: () => studentOwedDates(user.id, student.id) }))) return;
    setArchiveLoading(true);
    if (archivePrompt?.unbilledAmount > 0) {
      const { error: rpcErr } = await supabase.rpc("create_manual_closeout_cycle", { p_student_id: student.id });
      if (rpcErr) { showToast(rpcErr.message, "error"); setArchiveLoading(false); return; }
    }
    const waivedAt = new Date().toISOString();
    const { data: pendingCycles, error: fetchErr } = await supabase
      .from("payment_cycles")
      .select("id, status")
      .eq("tutor_id", user.id)
      .eq("student_id", student.id)
      .in("status", ["pending", "overdue"]);
    if (fetchErr) { showToast(fetchErr.message, "error"); setArchiveLoading(false); return; }
    if (pendingCycles && pendingCycles.length > 0) {
      const overdueIds = pendingCycles.filter((c) => c.status === "overdue").map((c) => c.id);
      const pendingIds = pendingCycles.filter((c) => c.status === "pending").map((c) => c.id);
      if (overdueIds.length > 0) {
        const { error: e1 } = await supabase.from("payment_cycles").update({ status: "waived", waived_from_status: "overdue", waived_at: waivedAt }).in("id", overdueIds).eq("tutor_id", user.id);
        if (e1) { showToast(e1.message, "error"); setArchiveLoading(false); return; }
      }
      if (pendingIds.length > 0) {
        const { error: e2 } = await supabase.from("payment_cycles").update({ status: "waived", waived_from_status: "pending", waived_at: waivedAt }).in("id", pendingIds).eq("tutor_id", user.id);
        if (e2) { showToast(e2.message, "error"); setArchiveLoading(false); return; }
      }
    }
    await executeArchive();
    setArchiveLoading(false);
    setArchivePrompt(null);
  };

  const handleArchivePromptKeepAsOwed = async () => {
    setArchiveLoading(true);
    await executeArchive();
    setArchiveLoading(false);
    setArchivePrompt(null);
  };

  const handleTogglePractice = async (next) => {
    const { error } = await supabase
      .from("students")
      .update({ is_practice: next })
      .eq("id", student.id)
      .eq("tutor_id", user.id);
    if (error) {
      showToast(error.message, "error");
      return;
    }
    setStudent((prev) => ({ ...prev, is_practice: next }));
    showToast(
      next
        ? `${terms.student} marked as practice.`
        : `${terms.student} counts in your figures again.`,
    );
  };

  const handleSharePaymentSummary = async () => {
    const link = buildPaymentSummaryUrl(student.payment_token);
    try {
      await navigator.clipboard.writeText(link);
      showToast(`Link copied! Share with your ${terms.student.toLowerCase()}.`);
    } catch {
      showToast("Couldn't copy the link.", "error");
    }
  };

  const load = async () => {
    const [
      { data: studentData, error: studentError },
      { data: lessonsData },
      { data: cyclesData },
      { data: tutorData },
      { data: subjectRows },
      { data: bookingLinkData },
    ] = await Promise.all([
      supabase
        .from("students")
        .select("*")
        .eq("id", id)
        .eq("tutor_id", user.id)
        .is("deleted_at", null)
        .single(),
      supabase
        .from("lessons")
        .select("*")
        .eq("student_id", id)
        .eq("tutor_id", user.id)
        .order("lesson_date", { ascending: false })
        .order("created_at", { ascending: false }),
      supabase
        .from("payment_cycles")
        .select("*")
        .eq("student_id", id)
        .eq("tutor_id", user.id)
        .order("period_end", { ascending: false }),
      supabase
        .from("tutors")
        .select("full_name, paynow_number")
        .eq("id", user.id)
        .single(),
      supabase
        .from("student_subjects")
        .select("rate_type")
        .eq("student_id", id)
        .eq("tutor_id", user.id)
        .order("created_at", { ascending: true })
        .limit(1),
      supabase
        .from("booking_links")
        .select("id, token, is_active")
        .eq("student_id", id)
        .eq("tutor_id", user.id)
        .maybeSingle(),
    ]);
    if (studentError) setError(studentError.message);
    setStudent(studentData ?? null);
    setLessons(lessonsData ?? []);
    setCycles(cyclesData ?? []);
    setTutorProfile(tutorData ?? {});
    // Primary (first-added) subject's billing type — the same convention
    // used when saving a student — so the flat rate shown here matches
    // what the "per session (flat fee)" setting actually means.
    setPrimarySubject(subjectRows?.[0] ?? null);
    setNoteDrafts(
      Object.fromEntries((lessonsData ?? []).map((l) => [l.id, l.notes ?? ""])),
    );
    setBookingLink(bookingLinkData ?? null);
    setLoading(false);
  };

  useEffect(() => {
    const run = async () => {
      setLoading(true);
      await load();
    };
    run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const isMonthlyBilled =
    student?.payment_mode === "monthly" ||
    student?.payment_mode === "custom_date";
  const isPerLesson = student?.payment_mode === "per_lesson";
  const paymentCycleCount = student?.payment_cycle_count;

  const lessonPosition = useMemo(() => {
    const groupKey = (l) =>
      isMonthlyBilled ? l.lesson_date?.slice(0, 7) : "all";
    const groups = new Map();
    for (const l of lessons) {
      const key = groupKey(l);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(l);
    }
    const positions = new Map();
    const cycleCount = paymentCycleCount ?? 4;
    for (const group of groups.values()) {
      const sorted = [...group].sort((a, b) =>
        a.lesson_date < b.lesson_date
          ? -1
          : a.lesson_date > b.lesson_date
            ? 1
            : 0,
      );
      sorted.forEach((l, i) =>
        positions.set(
          l.id,
          isMonthlyBilled || isPerLesson ? i + 1 : (i % cycleCount) + 1,
        ),
      );
    }
    return positions;
  }, [lessons, isMonthlyBilled, isPerLesson, paymentCycleCount]);

  const completedLessons = lessons.filter((l) => l.is_completed);
  const openLessons = completedLessons.filter((l) => !l.payment_cycle_id);
  const openCount = openLessons.length;
  const canBillNow = openLessons.length > 0;
  const cycleCount = student?.payment_cycle_count ?? 4;
  const currentCycleProgress = `${terms.lesson} ${Math.min(openCount, cycleCount)} of ${cycleCount}`;
  const lessonsThisMonth = useMemo(() => {
    const now = new Date();
    return lessons.filter((l) => {
      const d = new Date(`${l.lesson_date}T00:00:00`);
      return (
        d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
      );
    }).length;
  }, [lessons]);

  const lessonStats = useMemo(() => {
    const now = new Date();
    const completed = lessons.filter((l) => l.is_completed);
    const thisMonth = completed.filter((l) => {
      const d = new Date(`${l.lesson_date}T00:00:00`);
      return (
        d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()
      );
    });
    const thisYear = completed.filter((l) => {
      const d = new Date(`${l.lesson_date}T00:00:00`);
      return d.getFullYear() === now.getFullYear();
    });
    const earned = completed.reduce(
      (sum, l) => sum + lessonAmount(l, student),
      0,
    );
    return {
      totalCount: completed.length,
      monthCount: thisMonth.length,
      yearCount: thisYear.length,
      earned,
    };
  }, [lessons, student]);

  const lessonDatesByCycle = useMemo(() => {
    const map = new Map();
    for (const c of cycles) {
      map.set(
        c.id,
        lessons
          .filter(
            (l) =>
              l.is_completed &&
              l.lesson_date >= c.period_start &&
              l.lesson_date <= c.period_end,
          )
          .map((l) => l.lesson_date)
          .sort(),
      );
    }
    return map;
  }, [lessons, cycles]);

  const handleRequestPayment = (cycle) => {
    const message = buildPaymentRequestMessage({
      studentName: student.name,
      subject: student.subject,
      lessonDates: lessonDatesByCycle.get(cycle.id) ?? [],
      amountDue: cycle.amount_due,
      tutorName: tutorProfile.full_name,
      guardianName: student.guardian_name,
      paymentLink: isPractitioner
        ? null
        : buildPaymentSummaryUrl(student.payment_token),
      paynowNumber: tutorProfile.paynow_number,
      paymentMode: student.payment_mode,
      monthLabel: formatMonth(cycle.period_end),
      dueDateLabel: formatDateFull(cycle.period_end),
    });
    setPreview({
      title: "Payment request",
      message,
      mode: "whatsapp",
      phone: student.guardian_contact,
    });
  };

  const handleSendReceipt = (cycle) => {
    const message = buildPaidReceiptMessage({
      studentName: student.name,
      subject: student.subject,
      lessonDates: lessonDatesByCycle.get(cycle.id) ?? [],
      amountDue: cycle.amount_due,
      tutorName: tutorProfile.full_name,
      guardianName: student.guardian_name,
    });
    setPreview({
      title: "Payment receipt",
      message,
      mode: "whatsapp",
      phone: student.guardian_contact,
    });
  };

  // Changes the date a paid notice was received (moves it between months' cash figures).
  const handleEditPaidDate = async (c) => {
    const oldDay = paidDayOf(c.paid_at);
    const newDay = await askPaidDate({
      title: "Edit paid date",
      subtitle: `${student.name} · ${formatSGD(Number(c.amount_due))}`,
      defaultDay: oldDay,
      confirmLabel: "Save date",
    });
    if (!newDay || newDay === oldDay) return;
    if (!(await confirmClosedMonthChange({ tutorId: user.id, kind: "paid_date", skip: student.is_practice, dateKeys: [c.period_end, oldDay, newDay] }))) return;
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

  const handleBillNow = async () => {
    if (!(await confirmClosedMonthChange({ tutorId: user.id, kind: "notice", skip: student.is_practice, dateKeys: () => latestUnbilledLessonDate(user.id, student.id) }))) return;
    const prep = await prepareCloseoff({ tutorId: user.id, studentId: student.id, studentName: student.name, choose });
    if (!prep.ok) return;
    setBillNowLoading(true);
    setBillNowError(null);
    const { error } = await closeoffRpc(student.id, prep.includeIds);
    setBillNowLoading(false);
    if (error) {
      setBillNowError(error.message);
      return;
    }
    setBillNowOpen(false);
    await load();
    showToast("Billing cycle created.");
  };

  const handleUndoCycle = async (cycleId) => {
    if (
      !window.confirm(
        "Undo this cycle? The lessons will return to normal billing.",
      )
    )
      return;
    if (!(await confirmClosedMonthChange({ tutorId: user.id, kind: "notice", skip: student.is_practice, dateKeys: [cycles.find((c) => c.id === cycleId)?.period_end] }))) return;
    const { error } = await supabase.rpc("delete_manual_closeout_cycle", {
      p_cycle_id: cycleId,
    });
    if (error) {
      showToast(error.message, "error");
      return;
    }
    await load();
    showToast("Cycle undone.");
  };

  const handleSaveNote = async (lessonId) => {
    setSavingNoteId(lessonId);
    const { error } = await supabase
      .from("lessons")
      .update({ notes: noteDrafts[lessonId]?.trim() || null })
      .eq("id", lessonId)
      .eq("tutor_id", user.id);
    setSavingNoteId(null);
    if (error) {
      showToast(error.message, "error");
      return;
    }
    setLessons((prev) =>
      prev.map((l) =>
        l.id === lessonId
          ? { ...l, notes: noteDrafts[lessonId]?.trim() || null }
          : l,
      ),
    );
    setEditingNoteId(null);
    showToast("Note saved.");
  };

  const handleCreateBookingLink = async () => {
    setBookingLinkLoading(true);
    setBookingLinkError(null);
    const { data, error } = await supabase
      .from("booking_links")
      .insert({ tutor_id: user.id, student_id: student.id })
      .select("id, token, is_active")
      .single();
    setBookingLinkLoading(false);
    if (error) {
      setBookingLinkError(error.message);
    } else {
      setBookingLink(data);
    }
  };

  const handleToggleBookingLink = async () => {
    if (!bookingLink) return;
    setBookingLinkLoading(true);
    setBookingLinkError(null);
    const newActive = !bookingLink.is_active;
    const { error } = await supabase
      .from("booking_links")
      .update({ is_active: newActive })
      .eq("id", bookingLink.id)
      .eq("tutor_id", user.id);
    setBookingLinkLoading(false);
    if (error) {
      setBookingLinkError(error.message);
    } else {
      setBookingLink((prev) => ({ ...prev, is_active: newActive }));
    }
  };

  const handleCopyBookingLink = async (url) => {
    try {
      await navigator.clipboard.writeText(url);
      showToast("Booking link copied!");
    } catch {
      showToast("Couldn't copy the link.", "error");
    }
  };

  const handleShareBookingWhatsApp = (url) => {
    const msg = `Hi! You can book a lesson with me here: ${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank");
  };

  if (loading) {
    return (
      <AppShell>
        <p className="text-sm text-gray-500">Loading...</p>
      </AppShell>
    );
  }

  if (!student) {
    return (
      <AppShell>
        <p className="text-sm text-red-600">{error || `${terms.student} not found.`}</p>
        <Link
          to="/students"
          className="text-sm font-medium text-[#5ecfaa] hover:text-[#1b2d4f]"
        >
          ← Back to {terms.students.toLowerCase()}
        </Link>
      </AppShell>
    );
  }

  return (
    <AppShell>
      <Link
        to="/students"
        className="text-sm font-medium text-gray-500 hover:text-gray-900"
      >
        ← Back to {terms.students.toLowerCase()}
      </Link>

      <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm transition hover:shadow-md">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold text-gray-900">
                {student.name}
              </h1>
              {student.is_practice && <PracticeBadge />}
              {isPractitioner ? (
                student.client_type && (
                  <span className="inline-block rounded-full bg-[#d6ede6] px-2.5 py-0.5 text-xs font-medium text-[#1b2d4f]">
                    {CLIENT_TYPE_LABEL[student.client_type] ?? student.client_type}
                  </span>
                )
              ) : (
                <>
                  {student.subject && (
                    <span className="inline-block rounded-full bg-[#d6ede6] px-2.5 py-0.5 text-xs font-medium text-[#1b2d4f]">
                      {student.subject}
                    </span>
                  )}
                  {student.level && (
                    <span className="inline-block rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-600">
                      {student.level}
                    </span>
                  )}
                </>
              )}
              {!isPractitioner && (
                <span className="inline-block rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800">
                  {paymentModeLabel(student)}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-gray-600">
              {isPractitioner ? (
                student.lesson_duration_hours != null
                  ? `${student.lesson_duration_hours}h per ${terms.lesson.toLowerCase()}`
                  : null
              ) : (
                <>
                  {student.hourly_rate != null
                    ? primarySubject?.rate_type === "per_session"
                      ? `$${student.hourly_rate}/session`
                      : `$${student.hourly_rate}/hr`
                    : "Rate not set"}
                  {student.lesson_duration_hours != null &&
                    ` · ${student.lesson_duration_hours}h ${terms.lessons.toLowerCase()}`}
                </>
              )}
            </p>
            {!isPractitioner && <SchoolExamLine student={student} className="mt-1 text-sm text-gray-600" />}
            {student.address && (
              <p className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-gray-600">
                <span>📍 {student.address}</span>
                <a
                  href={buildGoogleMapsUrl(student.address)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-medium text-[#5ecfaa] hover:text-[#1b2d4f]"
                >
                  Open in Maps
                </a>
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setScheduling(true)}
              className="min-h-11 rounded-md border border-gray-300 px-4 text-sm font-medium text-gray-700 transition hover:bg-gray-100"
            >
              Schedule {terms.lessons}
            </button>
            <button
              onClick={() =>
                navigate("/students", { state: { editStudentId: student.id } })
              }
              className="min-h-11 rounded-md border border-gray-300 px-4 text-sm font-medium text-gray-700 transition hover:bg-gray-100"
            >
              Edit {terms.student}
            </button>
            <button
              onClick={() => setReporting(true)}
              className="min-h-11 rounded-md border border-gray-300 px-4 text-sm font-medium text-gray-700 transition hover:bg-gray-100"
            >
              📄 Progress Report
            </button>
            <button
              onClick={handleSharePaymentSummary}
              disabled={!student.payment_token}
              className="min-h-11 rounded-md border border-gray-300 px-4 text-sm font-medium text-gray-700 transition hover:bg-gray-100 disabled:opacity-50"
            >
              🔗 Share payment summary
            </button>
            {!student.archived && (
              <button
                onClick={handleArchive}
                className="min-h-11 rounded-md border border-gray-300 px-4 text-sm font-medium text-gray-500 transition hover:bg-gray-100"
              >
                Archive {terms.student.toLowerCase()}
              </button>
            )}
          </div>
        </div>

        {!isPractitioner && (
          <div className="mt-4 rounded-lg border border-gray-100 px-3">
            <PracticeToggle
              checked={Boolean(student.is_practice)}
              onChange={handleTogglePractice}
            />
          </div>
        )}

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg bg-[#edf6f3] p-3 text-center">
            <p className="text-xl font-semibold text-[#1b2d4f]">
              {lessonStats.totalCount}
            </p>
            <p className="mt-0.5 text-xs font-medium text-[#0f7a58]">
              Total {terms.lessons.toLowerCase()}
            </p>
          </div>
          <div className="rounded-lg bg-[#edf6f3] p-3 text-center">
            <p className="text-xl font-semibold text-[#1b2d4f]">
              {lessonStats.monthCount}
            </p>
            <p className="mt-0.5 text-xs font-medium text-[#0f7a58]">
              This month
            </p>
          </div>
          <div className="rounded-lg bg-[#edf6f3] p-3 text-center">
            <p className="text-xl font-semibold text-[#1b2d4f]">
              {lessonStats.yearCount}
            </p>
            <p className="mt-0.5 text-xs font-medium text-[#0f7a58]">
              This year
            </p>
          </div>
          <div className="rounded-lg bg-[#edf6f3] p-3 text-center">
            <p className="text-xl font-semibold text-[#1b2d4f]">
              {formatSGD(lessonStats.earned)}
            </p>
            <p className="mt-0.5 text-xs font-medium text-[#0f7a58]">
              Total earned
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
        <h2 className="mb-4 text-base font-semibold text-gray-900">
          {terms.lesson} history
        </h2>
        {lessons.length === 0 ? (
          <p className="text-sm text-gray-500">No {terms.lessons.toLowerCase()} logged yet.</p>
        ) : (
          <ul className="space-y-4 divide-y divide-gray-100">
            {lessons.map((l) => (
              <li key={l.id} className="pt-4 first:pt-0">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-gray-900">
                      {formatDMY(l.lesson_date)}
                    </span>
                    {!l.is_completed && (
                      <span className="inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                        Scheduled
                      </span>
                    )}
                    <span className="rounded-full bg-[#edf6f3] px-2.5 py-0.5 text-xs font-medium text-[#0f7a58]">
                      {isMonthlyBilled
                        ? `${terms.lesson} ${lessonPosition.get(l.id) ?? "?"} · ${formatMonth(
                            new Date(`${l.lesson_date}T00:00:00`),
                          )}`
                        : isPerLesson
                          ? `${terms.lesson} ${lessonPosition.get(l.id) ?? "?"}`
                          : `${terms.lesson} ${lessonPosition.get(l.id) ?? "?"} of ${
                              student?.payment_cycle_count ?? 4
                            }`}
                    </span>
                    <button
                      onClick={() =>
                        setEditingNoteId((prev) =>
                          prev === l.id ? null : l.id,
                        )
                      }
                      aria-label={`Edit ${terms.lesson.toLowerCase()} notes`}
                      className="text-sm text-gray-400 hover:text-gray-600"
                    >
                      ✏️
                    </button>
                  </div>
                  <span className="text-xs text-gray-500">
                    {(l.duration_minutes / 60).toFixed(2)}h
                    {l.rate != null &&
                      ` · $${l.rate}${l.rate_type === "per_session" ? "/session" : "/hr"}`}
                  </span>
                </div>
                {l.notes && editingNoteId !== l.id && (
                  <p className="mt-1 text-sm italic text-gray-500">{l.notes}</p>
                )}
                {editingNoteId === l.id && (
                  <>
                    <textarea
                      value={noteDrafts[l.id] ?? ""}
                      onChange={(e) =>
                        setNoteDrafts((prev) => ({
                          ...prev,
                          [l.id]: e.target.value,
                        }))
                      }
                      placeholder={`Add a quick note for this ${terms.lesson.toLowerCase()}...`}
                      rows={2}
                      className="mt-2 w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-[#5ecfaa] focus:outline-none focus:ring-1 focus:ring-[#5ecfaa]"
                    />
                    {noteDrafts[l.id] !== (l.notes ?? "") && (
                      <button
                        onClick={() => handleSaveNote(l.id)}
                        disabled={savingNoteId === l.id}
                        className="mt-2 min-h-11 rounded-md bg-[#1b2d4f] px-3 text-xs font-medium text-white transition hover:bg-[#15243f] disabled:opacity-50"
                      >
                        {savingNoteId === l.id ? "Saving..." : "Save note"}
                      </button>
                    )}
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {!isPractitioner && (
        <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
          <h2 className="mb-4 text-base font-semibold text-gray-900">
            Booking link
          </h2>
          {bookingLinkError && (
            <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              {bookingLinkError}
            </p>
          )}
          {!bookingLink ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <p className="text-sm text-gray-500">
                No booking link yet. Create one to let this student's parent book lessons directly.
              </p>
              <button
                onClick={handleCreateBookingLink}
                disabled={bookingLinkLoading}
                className="min-h-11 shrink-0 rounded-md bg-[#1b2d4f] px-4 text-sm font-medium text-white transition hover:bg-[#15243f] disabled:opacity-50"
              >
                {bookingLinkLoading ? "Creating…" : "Create link"}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {(() => {
                const url = `https://chopeandpay.com/book/${bookingLink.token}`;
                return (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          bookingLink.is_active
                            ? "bg-[#d6ede6] text-[#0f7a58]"
                            : "bg-gray-100 text-gray-500"
                        }`}
                      >
                        {bookingLink.is_active ? "Active" : "Inactive"}
                      </span>
                    </div>
                    <p className="break-all rounded-md bg-gray-50 px-3 py-2 text-sm font-mono text-gray-700">
                      {url}
                    </p>
                    <p className="text-xs text-gray-400">
                      Parent booking page coming soon.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => handleCopyBookingLink(url)}
                        className="min-h-11 rounded-md border border-gray-300 px-3 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
                      >
                        Copy link
                      </button>
                      <button
                        onClick={() => handleShareBookingWhatsApp(url)}
                        className="min-h-11 rounded-md border border-gray-300 px-3 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
                      >
                        💬 Share via WhatsApp
                      </button>
                      <button
                        onClick={handleToggleBookingLink}
                        disabled={bookingLinkLoading}
                        className="min-h-11 rounded-md border border-gray-300 px-3 text-sm font-medium text-gray-700 transition hover:bg-gray-50 disabled:opacity-50"
                      >
                        {bookingLinkLoading
                          ? "Updating…"
                          : bookingLink.is_active
                            ? "Deactivate"
                            : "Reactivate"}
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          )}
        </section>
      )}

      <section className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold text-gray-900">
            Payment history
          </h2>
          {canBillNow && (
            <button
              onClick={() => {
                setBillNowError(null);
                setBillNowOpen(true);
              }}
              className="min-h-11 rounded-md bg-[#1b2d4f] px-3 text-xs font-medium text-white transition hover:bg-[#15243f]"
            >
              Bill now
            </button>
          )}
        </div>
        {cycles.length === 0 ? (
          <p className="text-sm text-gray-500">No payment cycles yet.</p>
        ) : (
          <ol className="space-y-4 border-l border-gray-200 pl-4">
            {cycles.map((c) => (
              <li key={c.id} className="relative">
                <span
                  className={`absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full ${
                    c.status === "paid"
                      ? "bg-[#5ecfaa]"
                      : c.status === "waived"
                        ? "bg-gray-300"
                        : "bg-red-500"
                  }`}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm text-gray-700">
                    {formatDMY(c.period_start)} – {formatDMY(c.period_end)}
                  </span>
                  <span className="flex items-center gap-2">
                    {c.is_manual_closeout && (
                      <span className="inline-block rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-800">
                        Partial cycle
                      </span>
                    )}
                    <span className="text-sm font-semibold text-gray-900">
                      {formatSGD(c.amount_due)}
                    </span>
                    <StatusBadge status={c.status} />
                  </span>
                </div>
                {c.paid_at && (
                  <p className="mt-0.5 text-xs text-gray-400">
                    Paid on {formatDMY(c.paid_at)}
                    {c.status === "paid" && (
                      <>
                        {" · "}
                        <button type="button" onClick={() => handleEditPaidDate(c)} className="font-medium text-[#0f7a58] underline">
                          Edit paid date
                        </button>
                      </>
                    )}
                  </p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  {c.status === "paid" ? (
                    <button
                      onClick={() => handleSendReceipt(c)}
                      className="min-h-11 rounded-md bg-[#1b2d4f] px-3 text-xs font-medium text-white transition hover:bg-[#15243f] hover:shadow"
                    >
                      💬 Send WhatsApp Receipt
                    </button>
                  ) : c.status === "waived" ? null : (
                    <button
                      onClick={() => handleRequestPayment(c)}
                      className="min-h-11 rounded-md bg-orange-500 px-3 text-xs font-medium text-white transition hover:bg-orange-600 hover:shadow"
                    >
                      💬 Request Payment
                    </button>
                  )}
                  {c.is_manual_closeout && c.status === "pending" && (
                    <button
                      onClick={() => handleUndoCycle(c.id)}
                      className="min-h-11 rounded-md border border-gray-300 bg-white px-3 text-xs font-medium text-gray-700 transition hover:bg-gray-100"
                    >
                      Undo
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      {billNowOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h3 className="mb-3 text-base font-semibold text-gray-900">
              Bill now —{" "}
              {openLessons.length === 1
                ? `1 ${terms.lesson.toLowerCase()}`
                : `${openLessons.length} ${terms.lessons.toLowerCase()}`}
            </h3>
            <p className="mb-3 text-sm text-gray-600">
              Bills all completed {terms.lessons.toLowerCase()} not yet billed.{" "}
              {isMonthlyBilled
                ? `Later ${terms.lessons.toLowerCase()} carry on in the normal billing cycle.`
                : `${terms.lessons} after this start a new count as normal.`}
            </p>
            <ol className="mb-3 space-y-1 rounded-md bg-gray-50 p-3 text-sm text-gray-700">
              {[...openLessons]
                .sort((a, b) =>
                  a.lesson_date < b.lesson_date
                    ? -1
                    : a.lesson_date > b.lesson_date
                      ? 1
                      : 0,
                )
                .map((l) => (
                  <li key={l.id} className="flex justify-between">
                    <span>{formatDMY(l.lesson_date)}</span>
                    <span className="font-medium">
                      {formatSGD(lessonAmount(l, student))}
                    </span>
                  </li>
                ))}
            </ol>
            <div className="mb-4 flex justify-between border-t border-gray-200 pt-2 text-sm font-semibold text-gray-900">
              <span>Total</span>
              <span>
                {formatSGD(
                  openLessons.reduce(
                    (sum, l) => sum + lessonAmount(l, student),
                    0,
                  ),
                )}
              </span>
            </div>
            {billNowError && (
              <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                {billNowError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setBillNowOpen(false)}
                disabled={billNowLoading}
                className="min-h-11 rounded-md border border-gray-300 px-4 text-sm font-medium text-gray-700 transition hover:bg-gray-100 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleBillNow}
                disabled={billNowLoading}
                className="min-h-11 rounded-md bg-[#1b2d4f] px-4 text-sm font-medium text-white transition hover:bg-[#15243f] disabled:opacity-50"
              >
                {billNowLoading ? "Creating..." : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}

      {scheduling && (
        <ScheduleLessonsModal
          student={student}
          onClose={() => setScheduling(false)}
          onScheduled={load}
        />
      )}

      {paidDateDialog}
      {confirmDialog}

      {preview && (
        <MessagePreviewModal
          title={preview.title}
          initialMessage={preview.message}
          mode={preview.mode}
          phone={preview.phone}
          onClose={() => setPreview(null)}
        />
      )}

      {reporting && (
        <ProgressReportModal
          student={student}
          lessons={lessons}
          cycles={cycles}
          tutorName={tutorProfile.full_name}
          lessonPosition={lessonPosition}
          currentCycleProgress={currentCycleProgress}
          lessonsThisMonth={lessonsThisMonth}
          onClose={() => setReporting(false)}
        />
      )}

      {archivePrompt && student && (
        <ArchiveDeletePromptModal
          student={student}
          action="archive"
          pendingAmount={archivePrompt.pendingAmount}
          unbilledAmount={archivePrompt.unbilledAmount}
          onBillNow={handleArchivePromptBillNow}
          onWriteOffAll={handleArchivePromptWriteOffAll}
          onKeepAsOwed={handleArchivePromptKeepAsOwed}
          onCancel={() => setArchivePrompt(null)}
          loading={archiveLoading}
        />
      )}
    </AppShell>
  );
}
