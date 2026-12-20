import React from "react";
import { ChevronRight } from "lucide-react";
import {
  SHIFT_IDENTITY_LABELS,
  ShiftDisplayModel,
} from "../../lib/shiftDisplayAdapter";

interface ShiftCardIdentityRowsProps {
  model: ShiftDisplayModel;
  showChevron?: boolean;
  compact?: boolean;
}

/**
 * Shared 2-field canonical identity block used on every Shift Card and Compact Shift Reference Card:
 * 1. Mã ca (Primary Shift Instance Code — bold contrast)
 * 2. Mã ca chuẩn (Secondary Global Shift Code — distinct muted-blue/slate contrast)
 * Never truncates codes with irreversible "..."; wraps cleanly on narrow 320px viewports.
 */
export const ShiftCardIdentityRows: React.FC<ShiftCardIdentityRowsProps> = ({
  model,
  showChevron = true,
  compact = false,
}) => {
  return (
    <div
      data-testid="shift-card-identity-rows"
      className={`flex items-center justify-between gap-2.5 rounded-xl bg-slate-50/90 border border-slate-200/75 ${
        compact ? "px-3 py-2" : "px-3 py-2.5"
      }`}
    >
      <div className="min-w-0 flex-1 space-y-1">
        {/* Row 1: Mã ca (Shift Instance Code — Primary Identity) */}
        <div
          data-testid="shift-card-row-instance-code"
          className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0"
        >
          <span className="text-[11px] font-medium text-slate-500 shrink-0">
            {SHIFT_IDENTITY_LABELS.INSTANCE_CODE}:
          </span>
          <span
            data-testid="shift-instance-code-value"
            className={`${
              compact ? "text-[12.5px]" : "text-[13px]"
            } font-mono tabular-nums font-bold text-slate-900 leading-snug break-words [overflow-wrap:anywhere] min-w-0`}
          >
            {model.instanceCodeDisplay}
          </span>
        </div>

        {/* Row 2: Mã ca chuẩn (Global Shift Code — Secondary Master Identity) */}
        <div
          data-testid="shift-card-row-global-code"
          className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0"
        >
          <span className="text-[11px] font-medium text-slate-500 shrink-0">
            {SHIFT_IDENTITY_LABELS.GLOBAL_SHIFT_CODE}:
          </span>
          <span
            data-testid="shift-global-code-value"
            className="text-[12px] font-mono tabular-nums font-semibold text-[#375A72] leading-snug break-words [overflow-wrap:anywhere] min-w-0"
          >
            {model.globalShiftCodeDisplay}
          </span>
        </div>
      </div>

      {showChevron && (
        <div
          aria-hidden="true"
          className="w-7 h-7 rounded-lg bg-white border border-slate-200/80 flex items-center justify-center text-slate-400 group-hover:text-[#558BAD] group-hover:border-[#558BAD]/40 transition-colors shrink-0"
        >
          <ChevronRight size={15} />
        </div>
      )}
    </div>
  );
};

interface ShiftDetailIdentitySectionProps {
  model: ShiftDisplayModel;
}

/**
 * Shared 6-field canonical identity section inside UnifiedShiftDetailSheet (`THÔNG TIN CA LÀM VIỆC`):
 * Exact mandatory field order (§4.2):
 *   1. Mã ca
 *   2. Mã ca chuẩn
 *   --- subtle divider ---
 *   3. Tên nhóm ca
 *   4. Mã nhóm ca
 *   5. Tên ca chuẩn (Optional — hidden completely when null)
 *   6. Tên ca (Optional — hidden completely when null; never copied from Tên ca chuẩn)
 */
export const ShiftDetailIdentitySection: React.FC<
  ShiftDetailIdentitySectionProps
> = ({ model }) => {
  return (
    <section
      data-testid="shift-detail-identity-section"
      aria-label={SHIFT_IDENTITY_LABELS.SECTION_IDENTITY_HEADER}
      className="rounded-2xl bg-slate-50/85 border border-slate-200/80 p-3.5"
    >
      <h4
        data-testid="shift-detail-identity-heading"
        className="text-[11px] font-bold tracking-wider text-slate-500 uppercase mb-2.5"
      >
        {SHIFT_IDENTITY_LABELS.SECTION_IDENTITY_HEADER}
      </h4>

      <dl className="space-y-2.5 text-[13px]">
        {/* 1. Mã ca */}
        <div
          data-testid="detail-field-instance-code"
          data-field-order="1"
          className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-3 min-w-0"
        >
          <dt className="text-[12px] font-medium text-slate-500 shrink-0">
            {SHIFT_IDENTITY_LABELS.INSTANCE_CODE}
          </dt>
          <dd className="font-mono tabular-nums font-bold text-slate-900 sm:text-right break-words [overflow-wrap:anywhere] min-w-0">
            {model.instanceCodeDisplay}
          </dd>
        </div>

        {/* 2. Mã ca chuẩn */}
        <div
          data-testid="detail-field-global-code"
          data-field-order="2"
          className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-3 min-w-0"
        >
          <dt className="text-[12px] font-medium text-slate-500 shrink-0">
            {SHIFT_IDENTITY_LABELS.GLOBAL_SHIFT_CODE}
          </dt>
          <dd className="font-mono tabular-nums font-semibold text-[#375A72] sm:text-right break-words [overflow-wrap:anywhere] min-w-0">
            {model.globalShiftCodeDisplay}
          </dd>
        </div>

        {/* Subtle visual divider separating Shift Codes from Group & Optional Names */}
        <div className="border-t border-slate-200/80 my-1.5" role="separator" />

        {/* 3. Tên nhóm ca */}
        <div
          data-testid="detail-field-group-name"
          data-field-order="3"
          className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-3 min-w-0"
        >
          <dt className="text-[12px] font-medium text-slate-500 shrink-0">
            {SHIFT_IDENTITY_LABELS.SHIFT_GROUP_NAME}
          </dt>
          <dd className="font-semibold text-slate-800 sm:text-right break-words [overflow-wrap:anywhere] min-w-0">
            {model.shiftGroupNameDisplay}
          </dd>
        </div>

        {/* 4. Mã nhóm ca */}
        <div
          data-testid="detail-field-group-code"
          data-field-order="4"
          className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-3 min-w-0"
        >
          <dt className="text-[12px] font-medium text-slate-500 shrink-0">
            {SHIFT_IDENTITY_LABELS.SHIFT_GROUP_CODE}
          </dt>
          <dd className="font-mono tabular-nums font-semibold text-slate-700 sm:text-right break-words [overflow-wrap:anywhere] min-w-0">
            {model.shiftGroupCodeDisplay}
          </dd>
        </div>

        {/* 5. Tên ca chuẩn (Optional — hide entire row when absent) */}
        {model.globalShiftNameOptional !== null && (
          <div
            data-testid="detail-field-global-name"
            data-field-order="5"
            className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-3 min-w-0"
          >
            <dt className="text-[12px] font-medium text-slate-500 shrink-0">
              {SHIFT_IDENTITY_LABELS.GLOBAL_SHIFT_NAME}
            </dt>
            <dd className="font-medium text-slate-800 sm:text-right break-words [overflow-wrap:anywhere] min-w-0">
              {model.globalShiftNameOptional}
            </dd>
          </div>
        )}

        {/* 6. Tên ca (Optional — hide entire row when absent; NEVER duplicated from Tên ca chuẩn) */}
        {model.instanceNameOptional !== null && (
          <div
            data-testid="detail-field-instance-name"
            data-field-order="6"
            className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-0.5 sm:gap-3 min-w-0"
          >
            <dt className="text-[12px] font-medium text-slate-500 shrink-0">
              {SHIFT_IDENTITY_LABELS.INSTANCE_NAME}
            </dt>
            <dd className="font-medium text-slate-800 sm:text-right break-words [overflow-wrap:anywhere] min-w-0">
              {model.instanceNameOptional}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
};
