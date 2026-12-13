import { examCountdown, schoolExamLine } from "../lib/examMonth";

// "ACS (Independent) · Final exam Nov 2027 · 11 months to exam". Fields that are empty are
// left out; renders nothing when both are empty. The countdown is hidden once the month has
// passed and always uses Singapore time.
export default function SchoolExamLine({ student, className = "text-xs text-gray-500" }) {
  const line = schoolExamLine(student);
  if (!line) return null;
  const countdown = examCountdown(student.final_exam_month);
  return (
    <p className={className}>
      {line}
      {countdown && <span className="ml-1 font-medium text-[#0f7a58]">· {countdown}</span>}
    </p>
  );
}
