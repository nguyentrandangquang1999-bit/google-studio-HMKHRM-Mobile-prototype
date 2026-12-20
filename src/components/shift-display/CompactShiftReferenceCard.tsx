import React from "react";
import { Calendar, Clock, MapPin } from "lucide-react";
import {
  resolveShiftDisplayModel,
  ShiftInstanceLike,
} from "../../lib/shiftDisplayAdapter";
import { ShiftCardIdentityRows } from "./ShiftIdentityBlock";

interface CompactShiftReferenceCardProps<T extends ShiftInstanceLike> {
  key?: React.Key;
  shift: T;
  onInspectDetail: (shift: T) => void;
  /** Optional explicit role label for multi-shift requests (e.g. "Ca hiện tại", "Ca muốn đổi", "Ca bị ảnh hưởng #1") */
  roleLabel?: string;
  /** Optional right-side metadata text on the role header (e.g. requested skill or status) */
  headerMeta?: React.ReactNode;
  /** Whether to show a compact operational subline (Date · Time · Branch) underneath Mã ca / Mã ca chuẩn */
  showOperationalSubline?: boolean;
  className?: string;
}

/**
 * Compact Shift Reference Card for Screen 04 (Menu "Yêu cầu" — Tickets, Leave, Shift Cancel, Swap):
 * - Always displays canonical `Mã ca` and `Mã ca chuẩn` + explicit detail chevron affordance.
 * - Stops click propagation so tapping it inside a Ticket list row opens UnifiedShiftDetailSheet
 *   directly without resetting or closing the underlying Ticket view.
 */
export function CompactShiftReferenceCard<T extends ShiftInstanceLike>({
  shift,
  onInspectDetail,
  roleLabel,
  headerMeta,
  showOperationalSubline = true,
  className = "",
}: CompactShiftReferenceCardProps<T>) {
  const model = resolveShiftDisplayModel(shift);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onInspectDetail(shift);
  };

  return (
    <button
      type="button"
      data-testid="compact-shift-reference-card"
      data-shift-id={model.stableId}
      data-instance-code={model.instanceCodeDisplay}
      onClick={handleClick}
      aria-label={`Xem chi tiết ca ${model.instanceCodeDisplay}`}
      className={`group w-full text-left rounded-xl border border-slate-200/85 bg-white hover:border-[#558BAD]/50 active:bg-slate-50 p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-colors min-h-[48px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#558BAD] ${className}`}
    >
      {(roleLabel || headerMeta) && (
        <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1.5 px-0.5">
          {roleLabel && (
            <span
              data-testid="compact-shift-role-label"
              className="text-[11px] font-bold text-[#375A72]"
            >
              {roleLabel}
            </span>
          )}
          {headerMeta && (
            <span className="text-[11px] font-medium text-slate-500">
              {headerMeta}
            </span>
          )}
        </div>
      )}

      <ShiftCardIdentityRows model={model} showChevron={true} compact={true} />

      {showOperationalSubline && (
        <div className="mt-2 px-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-slate-600 min-w-0">
          {shift.date && (
            <span className="inline-flex items-center gap-1 tabular-nums text-slate-600">
              <Calendar size={11.5} className="text-slate-400 shrink-0" />
              {model.workDateLabel}
            </span>
          )}
          {shift.timeStr && (
            <>
              {shift.date && (
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
              )}
              <span className="inline-flex items-center gap-1 font-semibold text-slate-700 tabular-nums">
                <Clock size={11.5} className="text-slate-400 shrink-0" />
                {model.scheduledTimeStr}
              </span>
            </>
          )}
          {shift.storeName && (
            <>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="inline-flex items-center gap-1 font-medium text-slate-600 min-w-0 break-words">
                <MapPin size={11.5} className="text-[#558BAD] shrink-0" />
                <span className="break-words [overflow-wrap:anywhere]">
                  {model.branchName}
                </span>
              </span>
            </>
          )}
        </div>
      )}
    </button>
  );
}
