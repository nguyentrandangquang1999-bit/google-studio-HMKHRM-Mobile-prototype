import React from "react";
import { Calendar, Clock, MapPin, X } from "lucide-react";
import {
  resolveShiftDisplayModel,
  SHIFT_IDENTITY_LABELS,
  ShiftInstanceLike,
} from "../../lib/shiftDisplayAdapter";
import { ShiftDetailIdentitySection } from "./ShiftIdentityBlock";

export type ShiftDetailEntryContext =
  | "PERSONAL_SCHEDULE"
  | "SHIFT_REGISTRATION"
  | "ATTENDANCE"
  | "TICKET_REFERENCE";

interface UnifiedShiftDetailSheetProps<T extends ShiftInstanceLike> {
  shift: T | null;
  context: ShiftDetailEntryContext;
  onClose: () => void;
  /** Optional contextual status tag(s) in Section A summary card */
  statusBadgeSlot?: React.ReactNode;
  /** Optional Section C context-specific operational block (e.g. Registration Quota/Skill selector, Personal Schedule status, Attendance info) */
  contextSectionSlot?: React.ReactNode;
  /** Optional custom sticky footer (used ONLY by SHIFT_REGISTRATION for Register/Cancel/Withdraw CTAs; defaults to read-only "Đóng" button) */
  footerSlot?: React.ReactNode;
  /** Configurable z-index so the sheet layers properly over Ticket modals while allowing Schedule sub-confirm modals above it */
  zIndexClass?: string;
}

/**
 * Single Shared Shift Detail Bottom Sheet (`UnifiedShiftDetailSheet`) reused across all 4 Mobile screens:
 * 1. Lịch làm > Lịch cá nhân (`PERSONAL_SCHEDULE`)
 * 2. Lịch làm > Đăng ký ca (`SHIFT_REGISTRATION`)
 * 3. Chấm công > Danh sách ca hôm nay (`ATTENDANCE`)
 * 4. Yêu cầu > Ticket / Đơn từ có gắn ca (`TICKET_REFERENCE`)
 */
export function UnifiedShiftDetailSheet<T extends ShiftInstanceLike>({
  shift,
  context,
  onClose,
  statusBadgeSlot,
  contextSectionSlot,
  footerSlot,
  zIndexClass = "z-[180]",
}: UnifiedShiftDetailSheetProps<T>) {
  if (!shift) return null;

  const model = resolveShiftDisplayModel(shift);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unified-shift-detail-title"
      data-testid="unified-shift-detail-sheet"
      data-detail-context={context}
      data-shift-id={model.stableId}
      className={`fixed inset-0 ${zIndexClass} flex items-end justify-center bg-slate-900/55 backdrop-blur-[2px] transition-opacity`}
      onClick={onClose}
    >
      <div
        className="bg-white w-full max-w-md rounded-t-3xl max-h-[88vh] flex flex-col shadow-2xl overflow-hidden border-t border-slate-200/80"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag Handle + Header Bar */}
        <div className="pt-2.5 px-4 pb-3 border-b border-slate-100 shrink-0">
          <div
            aria-hidden="true"
            className="w-10 h-1.5 bg-slate-200 rounded-full mx-auto mb-2.5"
          />
          <div className="flex items-center justify-between gap-3">
            <h3
              id="unified-shift-detail-title"
              className="text-[17px] font-bold text-slate-900 tracking-tight"
            >
              {SHIFT_IDENTITY_LABELS.SHEET_TITLE}
            </h3>
            <button
              type="button"
              data-testid="unified-shift-detail-close-btn"
              onClick={onClose}
              aria-label="Đóng chi tiết ca làm việc"
              className="min-w-[44px] min-h-[44px] -mr-2 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {/* SECTION A: Operational Summary */}
          <section
            data-testid="shift-detail-operational-summary"
            className="rounded-2xl border border-slate-200/80 bg-white p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="text-[22px] font-bold text-slate-900 tabular-nums tracking-tight leading-tight">
                {model.scheduledTimeStr}
              </div>
              {statusBadgeSlot && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {statusBadgeSlot}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-slate-600">
              <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                <Calendar size={14} className="text-[#558BAD] shrink-0" />
                {model.workDateLabel}
              </span>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span
                data-testid="shift-detail-duration"
                className="inline-flex items-center gap-1 font-semibold text-slate-700 tabular-nums"
              >
                <Clock size={14} className="text-slate-400 shrink-0" />
                {model.scheduledDurationLabel}
              </span>
            </div>

            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-800 min-w-0">
              <MapPin size={14} className="text-[#558BAD] shrink-0" />
              <span className="break-words [overflow-wrap:anywhere]">
                {model.branchName}
              </span>
            </div>
          </section>

          {/* SECTION B: Canonical Shift Identity (`THÔNG TIN CA LÀM VIỆC` — exact 6-field order) */}
          <ShiftDetailIdentitySection model={model} />

          {/* SECTION C: Context-Specific Operational Details */}
          {contextSectionSlot && (
            <section data-testid="shift-detail-context-section">
              {contextSectionSlot}
            </section>
          )}
        </div>

        {/* Sticky Footer Action Bar */}
        <div
          data-testid="shift-detail-footer"
          className="px-4 py-3.5 border-t border-slate-100 bg-white shrink-0"
        >
          {footerSlot ? (
            footerSlot
          ) : (
            <button
              type="button"
              data-testid="unified-shift-detail-dismiss-btn"
              onClick={onClose}
              className="w-full min-h-[46px] rounded-xl bg-slate-100 hover:bg-slate-200 active:bg-slate-200/90 text-slate-800 font-semibold text-[14px] transition-colors"
            >
              Đóng
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
