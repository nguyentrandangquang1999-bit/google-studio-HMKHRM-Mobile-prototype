import React from "react";
import { Info } from "lucide-react";
import type { TravelSummaryRows } from "@/lib/evidenceValidation";
import { EMPLOYEE_COPY } from "@/lib/attendancePresentationLabels";

interface TravelComponentSummaryProps {
  summary: TravelSummaryRows;
  effectiveWindowMinutes: number | null;
  costCenterBranchName: string;
}

/**
 * 4-row Travel Claim Summary (T06 / D07 / HH-780 Q09):
 * - Di chuyển thông thường (Normal Travel)
 * - Ngoại lệ sự cố (Incident Exception)
 * - Phần chưa khai báo (Unclaimed)
 * - Tổng đề nghị xét (NEVER presented as Approved Payable!)
 */
export default function TravelComponentSummary({
  summary,
  effectiveWindowMinutes,
  costCenterBranchName,
}: TravelComponentSummaryProps) {
  return (
    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2 text-xs">
      <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/80">
        <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wide">
          Tổng hợp đề nghị xét di chuyển
        </span>
        {effectiveWindowMinutes !== null && (
          <span className="text-[10px] font-mono font-bold text-[#558BAD] bg-[#F0F6FA] px-2 py-0.5 rounded border border-[#558BAD]/20">
            Trần hợp lệ: {effectiveWindowMinutes} phút
          </span>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex justify-between items-center">
          <span className="text-slate-600">
            {EMPLOYEE_COPY.NORMAL_TRAVEL_LABEL}
          </span>
          <span className="font-mono font-bold text-slate-900">
            {summary.normalTravelMinutes} phút
          </span>
        </div>

        <div className="flex justify-between items-center">
          <span className="text-slate-600">
            {EMPLOYEE_COPY.INCIDENT_EXCEPTION_LABEL}
          </span>
          <span className="font-mono font-bold text-slate-900">
            {summary.incidentExceptionMinutes} phút
          </span>
        </div>

        <div className="flex justify-between items-center">
          <span className="text-slate-500">
            {EMPLOYEE_COPY.UNCLAIMED_TRAVEL_LABEL}
          </span>
          <span className="font-mono font-semibold text-slate-600">
            {summary.unclaimedMinutes} phút
          </span>
        </div>

        <div className="flex justify-between items-center pt-2 border-t border-slate-200">
          <span className="font-bold text-slate-900">Tổng đề nghị xét</span>
          <span
            className={`font-mono font-extrabold text-sm ${
              summary.isOverclaimed ? "text-red-600" : "text-[#558BAD]"
            }`}
          >
            {summary.totalRequestedMinutes} phút
          </span>
        </div>
      </div>

      <div className="pt-2 border-t border-slate-200/70 flex items-start gap-1.5 text-[10px] text-slate-600 leading-relaxed">
        <Info className="w-3.5 h-3.5 text-[#558BAD] shrink-0 mt-0.5" />
        <span>
          <strong>{EMPLOYEE_COPY.COST_CENTER_LABEL}:</strong>{" "}
          <span className="font-bold text-slate-900">
            {costCenterBranchName}
          </span>
          . {EMPLOYEE_COPY.CLAIM_OR_ZERO_NOTE} Tổng đề nghị xét chưa phải số phút đã được duyệt tính công.
        </span>
      </div>
    </div>
  );
}
