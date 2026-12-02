import React from "react";
import { Lock, CheckCircle2, AlertTriangle, XCircle, Building2, Info } from "lucide-react";
import {
  EXCEPTION_CATEGORY_OPTIONS,
  MANAGER_DECISION_META,
  TRAVEL_INCIDENT_CATEGORY_OPTIONS,
  type AttendanceTicketItem,
  type RawAttendanceFacts,
  type TicketDecisionReadback,
  type TravelComponentClaim,
} from "@/types/attendanceEvidence";
import RawActualContextCard from "@/components/attendance-evidence/RawActualContextCard";
import AttachmentPreviewCard from "@/components/attendance-evidence/AttachmentPreviewCard";

interface TicketSubmissionReadbackProps {
  ticketId: string;
  ticketTitle: string;
  ticketStatusLabel: string;
  shiftName?: string;
  scheduledTimeStr?: string;
  branchName?: string;
  workDateLabel?: string;
  rawAttendanceFacts?: RawAttendanceFacts | null;
  legacyActualTimeNote?: string;
  explanationItem?: AttendanceTicketItem | null;
  travelClaim?: TravelComponentClaim | null;
  decisionReadback?: TicketDecisionReadback | null;
  fallbackReason?: string;
}

/**
 * 100% Read-Only Submitted Ticket & Manager Three-Level Decision Readback (SF-10, D06, D08, D10).
 * - NEVER renders edit controls, attachment mutation buttons, or Manager approval actions.
 * - NEVER calculates Payable Hours locally on Mobile.
 */
export default function TicketSubmissionReadback({
  ticketId,
  ticketTitle,
  ticketStatusLabel,
  shiftName,
  scheduledTimeStr,
  branchName,
  workDateLabel,
  rawAttendanceFacts,
  legacyActualTimeNote,
  explanationItem,
  travelClaim,
  decisionReadback,
  fallbackReason,
}: TicketSubmissionReadbackProps) {
  const snapshot = explanationItem?.submittedSnapshot;
  const mode = snapshot?.submissionMode || explanationItem?.submissionMode;
  const category = snapshot?.exceptionCategory || explanationItem?.exceptionCategory;
  const categoryLabel = EXCEPTION_CATEGORY_OPTIONS.find((o) => o.value === category)?.label;
  const incidentCategoryLabel = TRAVEL_INCIDENT_CATEGORY_OPTIONS.find(
    (o) =>
      o.value === (snapshot?.travelSnapshot?.incidentCategory || travelClaim?.incidentCategory)
  )?.label;

  const attachments = snapshot?.attachments || explanationItem?.attachments || travelClaim?.incidentAttachments || [];

  return (
    <div className="space-y-3.5 text-xs">
      {/* Header & Immutability Lock Badge (D06) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-mono text-[11px] font-bold text-slate-400">{ticketId}</span>
          <h4 className="text-sm font-bold text-slate-900">{ticketTitle}</h4>
        </div>
        <div className="flex items-center gap-1.5">
          {explanationItem?.isImmutable && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-bold">
              <Lock className="w-3 h-3 text-slate-500" />
              Đã gửi · Không thể chỉnh sửa
            </span>
          )}
          <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
            {ticketStatusLabel}
          </span>
        </div>
      </div>

      {/* Provenance-Safe Raw Actual Context */}
      <RawActualContextCard
        shiftName={shiftName}
        scheduledTimeStr={scheduledTimeStr}
        branchName={branchName}
        workDateLabel={workDateLabel}
        rawAttendanceFacts={rawAttendanceFacts}
        legacyActualTimeNote={legacyActualTimeNote}
        compact
      />

      {/* Immutable Employee Submission Snapshot */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide">
            Nội dung giải trình đã gửi
          </span>
          {mode && (
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                mode === "EVIDENCE_EXCEPTION"
                  ? "bg-[#F0F6FA] text-[#558BAD] border-[#558BAD]/30"
                  : "bg-slate-100 text-slate-700 border-slate-200"
              }`}
            >
              {mode === "EVIDENCE_EXCEPTION" ? "Xét công ngoại lệ" : "Giải trình thông thường"}
            </span>
          )}
        </div>

        {categoryLabel && (
          <div className="flex justify-between gap-2 text-[11px]">
            <span className="text-slate-500">Danh mục ngoại lệ:</span>
            <span className="font-bold text-slate-900 text-right">{categoryLabel}</span>
          </div>
        )}

        <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5 text-slate-800 font-medium leading-relaxed">
          {snapshot?.reason || explanationItem?.reason || fallbackReason || "Chưa có nội dung giải trình."}
        </div>

        {attachments.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <span className="text-[10px] font-bold text-slate-500 uppercase">
              Bằng chứng đính kèm ({attachments.length})
            </span>
            {attachments.map((att) => (
              <AttachmentPreviewCard key={att.localId} attachment={att} readOnly />
            ))}
          </div>
        )}
      </div>

      {/* Travel Claim Breakdown & Destination Cost Center */}
      {(travelClaim || snapshot?.travelSnapshot) && (
        <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide">
              Chi tiết khai báo di chuyển
            </span>
            <div className="flex items-center gap-1.5">
              {!decisionReadback?.travelResolution && (
                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                  Chờ Quản lý duyệt
                </span>
              )}
              <span className="text-[10px] font-bold text-[#558BAD]">
                {(snapshot?.travelSnapshot?.segmentDirection || travelClaim?.segmentDirection) ===
                "A_TO_B"
                  ? "A → B"
                  : "B → A"}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-[#558BAD]" />
              Cost Center (Chi nhánh chịu phí):
            </span>
            <span className="font-bold text-slate-900">
              {snapshot?.travelSnapshot?.costCenterBranchName || travelClaim?.costCenterBranchName}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-100">
            <div className="bg-slate-50 rounded-lg p-2">
              <span className="text-[10px] text-slate-500 block">Normal Travel đề nghị</span>
              <span className="font-mono font-bold text-slate-900">
                {snapshot?.travelSnapshot?.claimedTravelMinutes ??
                  travelClaim?.claimedTravelMinutes ??
                  0}{" "}
                phút
              </span>
            </div>
            <div className="bg-slate-50 rounded-lg p-2">
              <span className="text-[10px] text-slate-500 block">Incident Exception đề nghị</span>
              <span className="font-mono font-bold text-slate-900">
                {snapshot?.travelSnapshot?.claimedExceptionMinutes ??
                  travelClaim?.claimedExceptionMinutes ??
                  0}{" "}
                phút
              </span>
            </div>
          </div>

          {incidentCategoryLabel && (
            <p className="text-[11px] text-slate-600">
              Loại sự cố: <strong className="text-slate-900">{incidentCategoryLabel}</strong>
            </p>
          )}
        </div>
      )}

      {/* Manager Three-Level Decision Readback (D08 / D10 — Backend Authoritative Read-Only) */}
      {decisionReadback && (
        <div className="bg-white border-2 border-slate-200 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wide">
              Kết quả duyệt của Quản lý
            </span>
            {decisionReadback.isMockSimulated && (
              <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                MOCK / QA
              </span>
            )}
          </div>

          <div
            className={`p-2.5 rounded-xl border text-[11px] space-y-1 ${
              MANAGER_DECISION_META[decisionReadback.decisionCode].badgeClass
            }`}
          >
            <div className="flex items-center gap-1.5 font-bold">
              {decisionReadback.decisionCode === "APPROVE" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : decisionReadback.decisionCode === "REJECT_DEVIATION_ONLY" ? (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{MANAGER_DECISION_META[decisionReadback.decisionCode].label}</span>
            </div>
            <p className="leading-relaxed opacity-90">
              {MANAGER_DECISION_META[decisionReadback.decisionCode].summary}
            </p>
          </div>

          {/* Approved Missing Times (Separate from Raw Actual) */}
          {(decisionReadback.approvedInTime || decisionReadback.approvedOutTime) && (
            <div className="p-2.5 bg-indigo-50 border border-indigo-200 rounded-xl space-y-1 text-[11px] text-indigo-950">
              <p className="font-bold">Mốc giờ được Quản lý duyệt bổ sung (Regularized)</p>
              <div className="flex gap-4 font-mono">
                {decisionReadback.approvedInTime && (
                  <span>In: {decisionReadback.approvedInTime}</span>
                )}
                {decisionReadback.approvedOutTime && (
                  <span>Out: {decisionReadback.approvedOutTime}</span>
                )}
              </div>
              <p className="text-[10px] text-indigo-700">
                Mốc này tách biệt và không ghi đè dữ liệu chấm công thực tế (Raw Actual).
              </p>
            </div>
          )}

          {/* REJECT_FULL_TICKET Explicit Invariants (D08 + D10) */}
          {decisionReadback.decisionCode === "REJECT_FULL_TICKET" && (
            <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-700 space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-slate-900">
                <Info className="w-3.5 h-3.5 text-[#558BAD]" />
                <span>Tác động lên bản ghi chấm công</span>
              </div>
              <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                <li>Giờ công tính lương ca này: <strong>0 giờ</strong> (Non-Payable).</li>
                <li>Dữ liệu Raw Actual vẫn được bảo toàn, không tự chuyển thành Vắng mặt (ABSENT).</li>
                <li>Thời gian di chuyển (Travel) được xét độc lập theo chặng điều động.</li>
              </ul>
            </div>
          )}

          {/* Travel Component Claim-or-Zero Resolution Readback (T05 / T06) */}
          {decisionReadback.travelResolution && (
            <div className="p-2.5 bg-[#F0F6FA] border border-[#558BAD]/25 rounded-xl space-y-1.5 text-[11px]">
              <p className="font-bold text-slate-900">
                Kết quả duyệt di chuyển (Claim-or-Zero)
              </p>
              <div className="flex justify-between">
                <span className="text-slate-600">Approved Normal Travel:</span>
                <span className="font-mono font-bold text-slate-900">
                  {decisionReadback.travelResolution.approvedTravelMinutes} phút
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Approved Incident Exception:</span>
                <span className="font-mono font-bold text-slate-900">
                  {decisionReadback.travelResolution.approvedIncidentMinutes ?? 0} phút
                </span>
              </div>
              <div className="flex justify-between pt-1 border-t border-[#558BAD]/20">
                <span className="text-slate-600">Cost Center:</span>
                <span className="font-bold text-[#558BAD]">
                  {decisionReadback.travelResolution.costCenterBranchName}
                </span>
              </div>
            </div>
          )}

          {decisionReadback.managerNote && (
            <p className="text-[11px] text-slate-700 bg-slate-50 p-2 rounded-lg border border-slate-100">
              <strong>Ghi chú Quản lý:</strong> {decisionReadback.managerNote}
            </p>
          )}

          {decisionReadback.controlledCorrectionNote && (
            <p className="text-[10px] text-indigo-700 font-medium">
              Controlled Correction (Audit): {decisionReadback.controlledCorrectionNote}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
