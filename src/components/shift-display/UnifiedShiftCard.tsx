import React from "react";
import { Clock, MapPin } from "lucide-react";
import {
  resolveShiftDisplayModel,
  ShiftInstanceLike,
} from "../../lib/shiftDisplayAdapter";
import { ShiftCardIdentityRows } from "./ShiftIdentityBlock";

export type UnifiedShiftCardVariant =
  | "PERSONAL_SCHEDULE"
  | "SHIFT_REGISTRATION"
  | "ATTENDANCE";

interface UnifiedShiftCardProps<T extends ShiftInstanceLike> {
  key?: React.Key;
  shift: T;
  variant: UnifiedShiftCardVariant;
  onInspectDetail: (shift: T) => void;
  /** Top-right contextual status badge(s) */
  statusSlot?: React.ReactNode;
  /** Optional interactive info/audit icon in top-right (click-isolated from card tap) */
  auditSlot?: React.ReactNode;
  /** Additional operational metadata items on Level 3 (e.g. Position/Skill, Registration date) */
  operationalMetaSlot?: React.ReactNode;
  /** Optional contextual notice banner inside the card body (e.g. handshake, pending cancel, continuity) */
  noticeSlot?: React.ReactNode;
  /** Isolated Level 4 action bar / CTA area — clicks inside NEVER open the Detail Sheet */
  actionFooter?: React.ReactNode;
  /** Optional subdued visual state for inactive/historical/dimmed cards (still tappable to inspect!) */
  subdued?: boolean;
  /** Optional subtle highlight border (e.g. active ongoing attendance shift or pending action) */
  highlightedBorderClass?: string;
  className?: string;
}

/**
 * Unified 4-level Shift Instance Card shared across:
 * - Screen 01: Lịch làm > Lịch cá nhân (Đang hiệu lực & Không còn hiệu lực)
 * - Screen 02: Lịch làm > Đăng ký ca
 * - Screen 03: Chấm công > Danh sách ca hôm nay
 */
export function UnifiedShiftCard<T extends ShiftInstanceLike>({
  shift,
  variant,
  onInspectDetail,
  statusSlot,
  auditSlot,
  operationalMetaSlot,
  noticeSlot,
  actionFooter,
  subdued = false,
  highlightedBorderClass,
  className = "",
}: UnifiedShiftCardProps<T>) {
  const model = resolveShiftDisplayModel(shift);

  const handleCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onInspectDetail(shift);
    }
  };

  const borderStyle = highlightedBorderClass
    ? highlightedBorderClass
    : subdued
    ? "border-slate-200/80 bg-slate-50/55"
    : "border-slate-200/85 bg-white hover:border-[#558BAD]/45";

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`unified-shift-card-${variant.toLowerCase()}`}
      data-shift-id={model.stableId}
      data-instance-code={model.instanceCodeDisplay}
      aria-label={`Xem chi tiết ca ${model.instanceCodeDisplay} (${model.scheduledTimeStr})`}
      onClick={() => onInspectDetail(shift)}
      onKeyDown={handleCardKeyDown}
      className={`group rounded-2xl border p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] transition-colors cursor-pointer active:bg-slate-50/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#558BAD] ${borderStyle} ${className}`}
    >
      {/* LEVEL 1: Scheduled Time Range + Context Status Badges */}
      <div className="flex flex-wrap items-start justify-between gap-2 mb-2.5">
        <div className="text-[20px] font-bold tracking-tight text-slate-900 tabular-nums leading-tight">
          {model.scheduledTimeStr}
        </div>

        {(statusSlot || auditSlot) && (
          <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-0">
            {statusSlot}
            {auditSlot && (
              <div
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
                className="inline-flex items-center"
              >
                {auditSlot}
              </div>
            )}
          </div>
        )}
      </div>

      {/* LEVEL 2: Canonical Shift Identity (Mã ca + Mã ca chuẩn + Detail Chevron) */}
      <div className="mb-2.5">
        <ShiftCardIdentityRows model={model} showChevron={true} />
      </div>

      {/* LEVEL 3: Operational Metadata (Branch + Exact Scheduled Duration + Context Metadata) */}
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-slate-600 min-w-0">
        <span className="inline-flex items-center gap-1 font-semibold text-slate-700 min-w-0 break-words">
          <MapPin size={13.5} className="text-[#558BAD] shrink-0" />
          <span className="break-words [overflow-wrap:anywhere]">
            {model.branchName}
          </span>
        </span>

        <span aria-hidden="true" className="text-slate-300">
          ·
        </span>

        <span
          data-testid="shift-card-duration"
          className="inline-flex items-center gap-1 font-medium text-slate-600 tabular-nums shrink-0"
        >
          <Clock size={13} className="text-slate-400 shrink-0" />
          {model.scheduledDurationLabel}
        </span>

        {operationalMetaSlot && (
          <>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            {operationalMetaSlot}
          </>
        )}
      </div>

      {/* Optional contextual notice banner */}
      {noticeSlot && <div className="mt-2.5">{noticeSlot}</div>}

      {/* LEVEL 4: Isolated Context Actions (stopPropagation prevents accidental Detail Sheet open) */}
      {actionFooter && (
        <div
          data-testid="shift-card-action-footer"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          className="mt-3 pt-3 border-t border-slate-100 cursor-default"
        >
          {actionFooter}
        </div>
      )}
    </div>
  );
}
