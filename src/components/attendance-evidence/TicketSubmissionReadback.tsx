import React, { useState } from "react";
import {
  Lock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Building2,
  Info,
} from "lucide-react";
import {
  EXCEPTION_CATEGORY_OPTIONS,
  TRAVEL_INCIDENT_CATEGORY_OPTIONS,
  type AttendanceTicketItem,
  type EvidenceAttachment,
  type RawAttendanceFacts,
  type TicketDecisionReadback,
  type TimeDeviationContext,
  type TravelComponentClaim,
} from "@/types/attendanceEvidence";
import { resolveTicketItemsForDisplay } from "@/lib/evidenceValidation";
import {
  EMPLOYEE_COPY,
  getManagerDecisionPresentation,
  getSubmissionModeLabel,
  getTicketItemTypeLabel,
} from "@/lib/attendancePresentationLabels";
import RawActualContextCard from "@/components/attendance-evidence/RawActualContextCard";
import AttachmentPreviewCard from "@/components/attendance-evidence/AttachmentPreviewCard";
import { EvidencePreviewModal } from "@/components/attendance-evidence/EvidencePreviewModal";

interface TicketSubmissionReadbackProps {
  ticketId: string;
  ticketTitle: string;
  ticketStatusLabel: string;
  employeeId?: string;
  shiftName?: string;
  scheduledTimeStr?: string;
  branchName?: string;
  workDateLabel?: string;
  rawAttendanceFacts?: RawAttendanceFacts | null;
  deviationContext?: TimeDeviationContext | null;
  legacyActualTimeNote?: string;
  explanationItem?: AttendanceTicketItem | null;
  /** Optional multi-item readback list (Q03) */
  ticketItems?: AttendanceTicketItem[] | null;
  travelClaim?: TravelComponentClaim | null;
  decisionReadback?: TicketDecisionReadback | null;
  fallbackReason?: string;
}

/**
 * 100% Read-Only Submitted Ticket & Manager Three-Level Decision Readback (SF-10, D06, D08, D10, HH-780 Q03/Q05/Q09).
 * - NEVER renders edit controls, attachment mutation buttons, or Manager approval actions.
 * - Interactive attachment preview modal is strictly read-only.
 * - NEVER calculates Payable Hours locally on Mobile.
 */
export default function TicketSubmissionReadback({
  ticketId,
  ticketTitle,
  ticketStatusLabel,
  employeeId,
  shiftName,
  scheduledTimeStr,
  branchName,
  workDateLabel,
  rawAttendanceFacts,
  deviationContext,
  legacyActualTimeNote,
  explanationItem,
  ticketItems,
  travelClaim,
  decisionReadback,
  fallbackReason,
}: TicketSubmissionReadbackProps) {
  const [previewTarget, setPreviewTarget] = useState<{
    attachment: EvidenceAttachment;
    itemId?: string | null;
  } | null>(null);

  const displayItems = resolveTicketItemsForDisplay(ticketItems, explanationItem);
  const isMultiItem = displayItems.length > 1;
  const hasAnyImmutable = displayItems.some((item) => item.isImmutable);

  const primarySnapshot = explanationItem?.submittedSnapshot;
  const incidentCategoryLabel = TRAVEL_INCIDENT_CATEGORY_OPTIONS.find(
    (o) =>
      o.value ===
      (primarySnapshot?.travelSnapshot?.incidentCategory ||
        travelClaim?.incidentCategory)
  )?.label;

  const travelOnlyAttachments =
    displayItems.length === 0 ? travelClaim?.incidentAttachments || [] : [];

  const decisionPresentation = decisionReadback
    ? getManagerDecisionPresentation(decisionReadback.decisionCode)
    : null;

  return (
    <div className="space-y-3.5 text-xs">
      {/* Header & Immutability Lock Badge (D06) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-mono text-[11px] font-bold text-slate-400">
            {ticketId}
          </span>
          <h4 className="text-sm font-bold text-slate-900">{ticketTitle}</h4>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {hasAnyImmutable && (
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

      {/* Provenance-Safe Actual Attendance Context */}
      <RawActualContextCard
        shiftName={shiftName}
        scheduledTimeStr={scheduledTimeStr}
        branchName={branchName}
        workDateLabel={workDateLabel}
        rawAttendanceFacts={rawAttendanceFacts}
        deviationContext={deviationContext}
        legacyActualTimeNote={legacyActualTimeNote}
        compact
      />

      {/* Immutable Employee Submission Snapshots (Single or Multi-Item Q03) */}
      {displayItems.length > 0 ? (
        <div className="space-y-2.5">
          {displayItems.map((item, idx) => {
            const snapshot = item.submittedSnapshot;
            const mode = snapshot?.submissionMode || item.submissionMode;
            const category =
              snapshot?.exceptionCategory || item.exceptionCategory;
            const categoryLabel = EXCEPTION_CATEGORY_OPTIONS.find(
              (o) => o.value === category
            )?.label;
            const itemAttachments =
              snapshot?.attachments ||
              item.attachments ||
              (idx === 0 ? travelClaim?.incidentAttachments || [] : []);
            const itemHeading =
              item.itemTitle ||
              (item.itemType
                ? getTicketItemTypeLabel(item.itemType)
                : isMultiItem
                ? `Mục giải trình #${idx + 1}`
                : "Nội dung giải trình đã gửi");

            return (
              <div
                key={item.itemId || idx}
                className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wide block">
                      {itemHeading}
                    </span>
                    {item.isImmutable && (
                      <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 mt-0.5">
                        <Lock className="w-2.5 h-2.5" />
                        Đã khóa sau khi gửi
                      </span>
                    )}
                  </div>
                  {mode && (
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold border shrink-0 ${
                        mode === "EVIDENCE_EXCEPTION"
                          ? "bg-[#F0F6FA] text-[#446E8A] border-[#558BAD]/30"
                          : "bg-slate-100 text-slate-700 border-slate-200"
                      }`}
                    >
                      {getSubmissionModeLabel(mode)}
                    </span>
                  )}
                </div>

                {item.systemClosureNote && (
                  <div className="text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5">
                    {item.systemClosureNote}
                  </div>
                )}

                {categoryLabel && (
                  <div className="flex justify-between gap-2 text-[11px]">
                    <span className="text-slate-500">Danh mục ngoại lệ:</span>
                    <span className="font-bold text-slate-900 text-right">
                      {categoryLabel}
                    </span>
                  </div>
                )}

                <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5 text-slate-800 font-medium leading-relaxed">
                  {snapshot?.reason ||
                    item.reason ||
                    fallbackReason ||
                    "Chưa có nội dung giải trình."}
                </div>

                {itemAttachments.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">
                      Bằng chứng đính kèm ({itemAttachments.length}) · Chạm để xem
                    </span>
                    {itemAttachments.map((att) => (
                      <AttachmentPreviewCard
                        key={att.localId}
                        attachment={att}
                        readOnly
                        onPreview={(selected) =>
                          setPreviewTarget({
                            attachment: selected,
                            itemId: item.itemId,
                          })
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
          <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide block">
            Nội dung giải trình đã gửi
          </span>
          <div className="bg-slate-50 border border-slate-100 rounded-xl p-2.5 text-slate-800 font-medium leading-relaxed">
            {fallbackReason || "Chưa có nội dung giải trình."}
          </div>
          {travelOnlyAttachments.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <span className="text-[10px] font-bold text-slate-500 uppercase">
                Bằng chứng đính kèm ({travelOnlyAttachments.length}) · Chạm để xem
              </span>
              {travelOnlyAttachments.map((att) => (
                <AttachmentPreviewCard
                  key={att.localId}
                  attachment={att}
                  readOnly
                  onPreview={(selected) =>
                    setPreviewTarget({ attachment: selected, itemId: null })
                  }
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* Travel Claim Breakdown & Destination Cost Center */}
      {(travelClaim || primarySnapshot?.travelSnapshot) && (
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
                {(primarySnapshot?.travelSnapshot?.segmentDirection ||
                  travelClaim?.segmentDirection) === "A_TO_B"
                  ? "A → B"
                  : "B → A"}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-[#558BAD]" />
              {EMPLOYEE_COPY.COST_CENTER_LABEL}:
            </span>
            <span className="font-bold text-slate-900">
              {primarySnapshot?.travelSnapshot?.costCenterBranchName ||
                travelClaim?.costCenterBranchName}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-slate-100">
            <div className="bg-slate-50 rounded-lg p-2">
              <span className="text-[10px] text-slate-500 block">
                {EMPLOYEE_COPY.NORMAL_TRAVEL_LABEL} đề nghị
              </span>
              <span className="font-mono font-bold text-slate-900">
                {primarySnapshot?.travelSnapshot?.claimedTravelMinutes ??
                  travelClaim?.claimedTravelMinutes ??
                  0}{" "}
                phút
              </span>
            </div>
            <div className="bg-slate-50 rounded-lg p-2">
              <span className="text-[10px] text-slate-500 block">
                {EMPLOYEE_COPY.INCIDENT_EXCEPTION_LABEL} đề nghị
              </span>
              <span className="font-mono font-bold text-slate-900">
                {primarySnapshot?.travelSnapshot?.claimedExceptionMinutes ??
                  travelClaim?.claimedExceptionMinutes ??
                  0}{" "}
                phút
              </span>
            </div>
          </div>

          {incidentCategoryLabel && (
            <p className="text-[11px] text-slate-600">
              Loại sự cố:{" "}
              <strong className="text-slate-900">{incidentCategoryLabel}</strong>
            </p>
          )}
        </div>
      )}

      {/* Manager Three-Level Decision Readback (D08 / D10 — Backend Authoritative Read-Only) */}
      {decisionReadback && decisionPresentation && (
        <div className="bg-white border-2 border-slate-200 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wide">
              Kết quả duyệt của Quản lý
            </span>
          </div>

          <div
            className={`p-2.5 rounded-xl border text-[11px] space-y-1 ${decisionPresentation.badgeClass}`}
          >
            <div className="flex items-center gap-1.5 font-bold">
              {decisionReadback.decisionCode === "APPROVE" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : decisionReadback.decisionCode === "REJECT_DEVIATION_ONLY" ? (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0" />
              )}
              <span>{decisionPresentation.label}</span>
            </div>
            <p className="leading-relaxed opacity-90">
              {decisionPresentation.description}
            </p>
          </div>

          {/* Approved Missing Times (Separate from actual punch) */}
          {(decisionReadback.approvedInTime ||
            decisionReadback.approvedOutTime) && (
            <div className="p-2.5 bg-indigo-50 border border-indigo-200 rounded-xl space-y-1 text-[11px] text-indigo-950">
              <p className="font-bold">
                {EMPLOYEE_COPY.REGULARIZED_TIME_LABEL}
              </p>
              <div className="flex gap-4 font-mono">
                {decisionReadback.approvedInTime && (
                  <span>Giờ vào: {decisionReadback.approvedInTime}</span>
                )}
                {decisionReadback.approvedOutTime && (
                  <span>Giờ ra: {decisionReadback.approvedOutTime}</span>
                )}
              </div>
              <p className="text-[10px] text-indigo-700">
                Mốc giờ bổ sung này tách biệt và không ghi đè dữ liệu giờ chấm công thực tế của bạn.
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
                <li>
                  Giờ công tính lương ca này: <strong>0 giờ</strong> (không tính công).
                </li>
                <li>
                  Dữ liệu giờ chấm công thực tế vẫn được lưu giữ, không tự chuyển thành vắng mặt.
                </li>
                <li>
                  Thời gian di chuyển được xét độc lập theo chặng điều động.
                </li>
              </ul>
            </div>
          )}

          {/* Travel Component Resolution Readback (T05 / T06) */}
          {decisionReadback.travelResolution && (
            <div className="p-2.5 bg-[#F0F6FA] border border-[#558BAD]/25 rounded-xl space-y-1.5 text-[11px]">
              <p className="font-bold text-slate-900">
                Kết quả duyệt thời gian di chuyển
              </p>
              <div className="flex justify-between">
                <span className="text-slate-600">
                  {EMPLOYEE_COPY.NORMAL_TRAVEL_LABEL} được duyệt:
                </span>
                <span className="font-mono font-bold text-slate-900">
                  {decisionReadback.travelResolution.approvedTravelMinutes} phút
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">
                  {EMPLOYEE_COPY.INCIDENT_EXCEPTION_LABEL} được duyệt:
                </span>
                <span className="font-mono font-bold text-slate-900">
                  {decisionReadback.travelResolution.approvedIncidentMinutes ??
                    0}{" "}
                  phút
                </span>
              </div>
              <div className="flex justify-between pt-1 border-t border-[#558BAD]/20">
                <span className="text-slate-600">
                  {EMPLOYEE_COPY.COST_CENTER_LABEL}:
                </span>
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
              {EMPLOYEE_COPY.CONTROLLED_CORRECTION_LABEL}:{" "}
              {decisionReadback.controlledCorrectionNote}
            </p>
          )}
        </div>
      )}

      {/* Read-Only Interactive Evidence Preview Modal (Q05) */}
      <EvidencePreviewModal
        attachment={previewTarget?.attachment || null}
        isOpen={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        readOnly
        expectedEmployeeId={employeeId}
        expectedTicketId={ticketId}
        expectedTicketItemId={previewTarget?.itemId ?? null}
      />
    </div>
  );
}
