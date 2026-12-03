import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileCheck2,
  Loader2,
  Lock,
  Paperclip,
  Send,
  X,
} from "lucide-react";
import type { SubmissionMode } from "@/types/attendanceEvidence";
import {
  EMPLOYEE_COPY,
  getSubmissionModeShortBadge,
} from "@/lib/attendancePresentationLabels";
import { cn } from "@/lib/utils";

export interface ConfirmSubmissionItemSummary {
  itemId: string;
  label: string;
  submissionMode: SubmissionMode;
  reason: string;
  evidenceCount: number;
  categoryLabel?: string | null;
}

interface FinalSubmissionConfirmSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  isSubmitting?: boolean;
  ticketTitle: string;
  shiftSummary: string;
  workDateLabel?: string;
  items: ConfirmSubmissionItemSummary[];
  /** Optional extra summary line (e.g., Travel claim minutes or Missing Both branch commitment note) */
  extraSummaryNote?: string | null;
}

export const FinalSubmissionConfirmSheet: React.FC<
  FinalSubmissionConfirmSheetProps
> = ({
  isOpen,
  onClose,
  onConfirm,
  isSubmitting = false,
  ticketTitle,
  shiftSummary,
  workDateLabel,
  items,
  extraSummaryNote,
}) => {
  if (!isOpen) return null;

  const totalEvidenceCount = items.reduce((sum, i) => sum + i.evidenceCount, 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/55 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Xác nhận gửi giải trình"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        className="w-full max-w-md bg-white rounded-t-3xl shadow-2xl border-t border-slate-200 max-h-[88vh] flex flex-col animate-in slide-in-from-bottom duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pt-3 px-4 pb-2 shrink-0">
          <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto mb-3" />
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-xl bg-[#F0F6FA] border border-[#558BAD]/25 flex items-center justify-center shrink-0">
                <FileCheck2 className="w-4.5 h-4.5 text-[#558BAD]" />
              </div>
              <div>
                <h3 className="text-[15px] font-bold text-slate-900">
                  Xác nhận gửi giải trình
                </h3>
                <p className="text-[11px] text-slate-500">
                  Kiểm tra lại thông tin trước khi nộp lên hệ thống
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center hover:bg-slate-200 disabled:opacity-40"
              aria-label="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Summary Content */}
        <div className="flex-1 overflow-y-auto px-4 py-2 space-y-3">
          {/* Ticket Context Card */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1">
            <div className="text-[12px] font-bold text-slate-900">
              {ticketTitle}
            </div>
            <div className="text-[11px] text-slate-600">{shiftSummary}</div>
            {workDateLabel && (
              <div className="text-[11px] text-slate-500">
                Ngày làm việc: <span className="font-semibold text-slate-700">{workDateLabel}</span>
              </div>
            )}
          </div>

          {/* TicketItems List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-600 uppercase tracking-wider">
              <span>Nội dung sẽ gửi ({items.length} mục)</span>
              <span className="inline-flex items-center gap-1 normal-case font-semibold text-slate-500">
                <Paperclip className="w-3 h-3" />
                {totalEvidenceCount} tệp đính kèm
              </span>
            </div>

            {items.map((item) => {
              const modeBadge = getSubmissionModeShortBadge(item.submissionMode);
              return (
                <div
                  key={item.itemId}
                  className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-bold text-slate-900">
                      {item.label}
                    </span>
                    <span
                      className={cn(
                        "text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0",
                        modeBadge.badgeClass
                      )}
                    >
                      {modeBadge.label}
                    </span>
                  </div>

                  {item.categoryLabel && (
                    <div className="text-[11px] text-slate-600">
                      Danh mục ngoại lệ:{" "}
                      <span className="font-semibold text-slate-800">
                        {item.categoryLabel}
                      </span>
                    </div>
                  )}

                  <div className="text-[11px] text-slate-700 bg-slate-50 rounded-lg p-2 border border-slate-100 leading-relaxed line-clamp-3">
                    {item.reason}
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-slate-500 pt-0.5">
                    <span>
                      Bằng chứng đính kèm:{" "}
                      <strong className="text-slate-700">
                        {item.evidenceCount} tệp
                      </strong>
                    </span>
                    {item.submissionMode === "EVIDENCE_EXCEPTION" &&
                      item.evidenceCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-emerald-700 font-semibold">
                          <CheckCircle2 className="w-3 h-3" />
                          Đã xác thực
                        </span>
                      )}
                  </div>
                </div>
              );
            })}
          </div>

          {extraSummaryNote && (
            <div className="rounded-xl bg-[#F0F6FA] border border-[#558BAD]/25 p-2.5 text-[11px] text-[#335770] leading-relaxed">
              {extraSummaryNote}
            </div>
          )}

          {/* Irreversible Warning Banner */}
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                <Lock className="w-3 h-3" />
                Lưu ý quan trọng trước khi gửi
              </div>
              <p className="text-[11px] text-amber-800 leading-relaxed">
                {EMPLOYEE_COPY.IRREVERSIBLE_SUBMIT_WARNING}
              </p>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 border-t border-slate-100 bg-white flex items-center gap-2.5 shrink-0 pb-5">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="flex-1 py-3 rounded-xl border border-slate-200 bg-white text-slate-700 text-[13px] font-bold hover:bg-slate-50 disabled:opacity-50 transition-colors"
          >
            Quay lại chỉnh sửa
          </button>
          <button
            type="button"
            data-testid="confirm-final-submit-btn"
            disabled={isSubmitting}
            onClick={onConfirm}
            className={cn(
              "flex-1 py-3 rounded-xl text-[13px] font-bold flex items-center justify-center gap-1.5 transition-all",
              isSubmitting
                ? "bg-slate-300 text-slate-500 cursor-not-allowed"
                : "bg-[#558BAD] hover:bg-[#446E8A] text-white shadow-sm active:scale-[0.99]"
            )}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Đang gửi...
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                Xác nhận gửi
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
