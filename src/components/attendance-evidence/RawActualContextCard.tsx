import React from "react";
import { Clock, MapPin, AlertCircle, ShieldAlert, Info } from "lucide-react";
import type {
  RawAttendanceFacts,
  TimeDeviationContext,
} from "@/types/attendanceEvidence";
import { resolveTimeDeviationSummary } from "@/lib/evidenceValidation";
import {
  EMPLOYEE_COPY,
  getTicketItemTypeLabel,
} from "@/lib/attendancePresentationLabels";

interface RawActualContextCardProps {
  shiftName?: string;
  scheduledTimeStr?: string;
  branchName?: string;
  workDateLabel?: string;
  rawAttendanceFacts?: RawAttendanceFacts | null;
  missingDirection?: "IN" | "OUT" | "BOTH" | null;
  /** Optional server-derived deviation/threshold read-only context (Q01/Q02) */
  deviationContext?: TimeDeviationContext | null;
  legacyActualTimeNote?: string;
  compact?: boolean;
}

/**
 * Read-only provenance-safe Attendance Facts card (R1.1-B01, R1.2-B11, R1.3-G02, HH-780 Q01/Q02/Q09).
 * NEVER displays Scheduled Time, Employee Claim, fallback "08:00 - 15:00", or System Auto-Close
 * as Employee Raw Actual.
 * NEVER renders editable inputs for Approved Time, Payable Minutes, or claimedAdjustmentMinutes.
 */
export default function RawActualContextCard({
  shiftName,
  scheduledTimeStr,
  branchName,
  workDateLabel,
  rawAttendanceFacts,
  missingDirection,
  deviationContext,
  legacyActualTimeNote,
  compact = false,
}: RawActualContextCardProps) {
  const rawInLabel =
    rawAttendanceFacts?.rawInStatus === "RECORDED" &&
    rawAttendanceFacts.rawActualInTime
      ? rawAttendanceFacts.rawActualInTime
      : rawAttendanceFacts?.rawInStatus === "UNAVAILABLE"
      ? "Chưa có dữ liệu từ hệ thống"
      : "Chưa ghi nhận";

  const rawOutLabel =
    rawAttendanceFacts?.rawOutStatus === "RECORDED" &&
    rawAttendanceFacts.rawActualOutTime
      ? rawAttendanceFacts.rawActualOutTime
      : rawAttendanceFacts?.rawOutStatus === "UNAVAILABLE"
      ? "Chưa có dữ liệu từ hệ thống"
      : "Chưa ghi nhận";

  const missingBadgeText =
    missingDirection === "BOTH"
      ? "Thiếu cả giờ vào và giờ ra"
      : missingDirection === "IN"
      ? "Thiếu giờ vào ca"
      : missingDirection === "OUT"
      ? "Thiếu giờ ra ca"
      : null;

  const isSystemAutoClose =
    rawAttendanceFacts?.closeSource === "AUTO_CHECKOUT_THRESHOLD" &&
    Boolean(rawAttendanceFacts.systemClosedAt);
  const isOverlapClose =
    rawAttendanceFacts?.closeSource === "STANDARD_SHIFT_OVERLAP" &&
    Boolean(rawAttendanceFacts.systemClosedAt);

  const deviationSummary = resolveTimeDeviationSummary(deviationContext);

  return (
    <div
      className={`bg-slate-50 border border-slate-200 rounded-2xl ${
        compact ? "p-3" : "p-3.5"
      } space-y-2.5 text-xs`}
    >
      {/* Shift & Date Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-bold text-slate-900 text-xs leading-snug">
            {shiftName || "Ca làm việc liên quan"}
          </p>
          {workDateLabel && (
            <p className="text-[11px] text-slate-500 font-medium mt-0.5">
              {workDateLabel}
            </p>
          )}
        </div>
        {missingBadgeText && (
          <span className="shrink-0 px-2 py-0.5 rounded-md bg-red-50 text-red-700 border border-red-200 text-[10px] font-bold">
            {missingBadgeText}
          </span>
        )}
      </div>

      {/* Scheduled Reference & Branch */}
      <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/70">
        <div>
          <span className="text-[10px] font-bold text-slate-400 uppercase block">
            {EMPLOYEE_COPY.SCHEDULED_TIME_LABEL}
          </span>
          <span className="font-mono font-bold text-slate-800 flex items-center gap-1 mt-0.5">
            <Clock className="w-3 h-3 text-[#558BAD] shrink-0" />
            {scheduledTimeStr || "Chưa xác định ca"}
          </span>
        </div>
        <div>
          <span className="text-[10px] font-bold text-slate-400 uppercase block">
            Chi nhánh
          </span>
          <span className="font-semibold text-slate-800 flex items-center gap-1 mt-0.5 truncate">
            <MapPin className="w-3 h-3 text-[#558BAD] shrink-0" />
            <span className="truncate">{branchName || "HMK Nguyễn Trãi"}</span>
          </span>
        </div>
      </div>

      {/* Provenance-safe Actual Attendance Facts (READ-ONLY) */}
      <div className="bg-white border border-slate-200/80 rounded-xl p-2.5 space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">
            {EMPLOYEE_COPY.ACTUAL_TIME_READONLY_LABEL}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 pt-1">
          <div className="bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100">
            <span className="text-[10px] text-slate-400 block">
              Giờ vào thực tế
            </span>
            <span
              className={`font-mono font-bold text-xs ${
                rawAttendanceFacts?.rawInStatus === "RECORDED"
                  ? "text-slate-900"
                  : "text-slate-400 italic font-sans font-medium"
              }`}
            >
              {rawInLabel}
            </span>
          </div>
          <div className="bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100">
            <span className="text-[10px] text-slate-400 block">
              Giờ ra thực tế
            </span>
            <span
              className={`font-mono font-bold text-xs ${
                rawAttendanceFacts?.rawOutStatus === "RECORDED"
                  ? "text-slate-900"
                  : "text-slate-400 italic font-sans font-medium"
              }`}
            >
              {rawOutLabel}
            </span>
          </div>
        </div>

        {/* Server-derived Time Deviation & Threshold Context (Q01/Q02 — strictly read-only) */}
        {deviationContext && (
          <div className="mt-1.5 rounded-lg bg-[#F0F6FA] border border-[#558BAD]/25 px-2.5 py-2 space-y-1 text-[11px] text-[#335770]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold">
                {getTicketItemTypeLabel(deviationContext.deviationType)}
              </span>
              {deviationSummary.hasActualDeviation ? (
                <span className="font-mono font-bold text-slate-900">
                  Chênh lệch: {deviationContext.actualDeviationMinutes} phút
                </span>
              ) : (
                <span className="text-[10px] text-slate-500 italic">
                  Đang chờ hệ thống tổng hợp số phút
                </span>
              )}
            </div>

            {deviationSummary.hasThreshold ? (
              <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-600">
                <span>
                  Ngưỡng quy định hệ thống:{" "}
                  <strong className="font-mono text-slate-800">
                    {deviationContext.thresholdMinutes} phút
                  </strong>
                </span>
                {deviationContext.deviationType === "LATE_OUT" &&
                  deviationSummary.eligibleOtMinutes !== null && (
                    <span className="font-semibold text-emerald-700">
                      Tăng ca đủ điều kiện xét:{" "}
                      <strong className="font-mono">
                        {deviationSummary.eligibleOtMinutes} phút
                      </strong>
                    </span>
                  )}
              </div>
            ) : (
              <div className="text-[10px] text-slate-500 flex items-start gap-1">
                <Info className="w-3 h-3 shrink-0 mt-0.5 text-[#558BAD]" />
                <span>
                  Ngưỡng quy định do hệ thống tính tự động khi Quản lý xét duyệt.
                </span>
              </div>
            )}

            {deviationContext.deviationType === "LATE_OUT" && (
              <p className="text-[10px] text-slate-600 leading-snug pt-0.5 border-t border-[#558BAD]/15">
                {EMPLOYEE_COPY.LATE_OUT_OT_POLICY_NOTE}
              </p>
            )}
          </div>
        )}

        {/* Separated System Auto-Close metadata (B11 & G02) */}
        {isSystemAutoClose && (
          <div className="flex items-start gap-1.5 pt-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Hệ thống tự đóng ca lúc{" "}
              <strong className="font-mono">
                {rawAttendanceFacts?.systemClosedAt}
              </strong>{" "}
              ({EMPLOYEE_COPY.SYSTEM_CLOSED_NOTE}).
            </span>
          </div>
        )}

        {isOverlapClose && (
          <div className="flex items-start gap-1.5 pt-1.5 text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-2.5 py-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
            <span>
              Đóng vận hành do chuyển sang ca chuẩn lúc{" "}
              <strong className="font-mono">
                {rawAttendanceFacts?.systemClosedAt}
              </strong>{" "}
              (không phải giờ ra ca thực tế, không tự động tính lỗi quên ra ca và không tự chấm công vào ca tiếp theo).
            </span>
          </div>
        )}

        {/* Legacy actualTime note ONLY when untrusted legacy data exists */}
        {legacyActualTimeNote && (
          <p className="text-[10px] text-slate-400 pt-1">
            Dữ liệu tham khảo cũ (không phải giờ chấm công thực tế):{" "}
            <span className="font-mono">{legacyActualTimeNote}</span>
          </p>
        )}
      </div>
    </div>
  );
}
