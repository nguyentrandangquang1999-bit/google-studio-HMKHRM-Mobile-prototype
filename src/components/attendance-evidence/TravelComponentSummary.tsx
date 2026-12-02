import React from "react";
import { Info } from "lucide-react";
import type { TravelSummaryRows } from "@/lib/evidenceValidation";

interface TravelComponentSummaryProps {
  summary: TravelSummaryRows;
  effectiveWindowMinutes: number | null;
  costCenterBranchName: string;
}

/**
 * 4-row Travel Claim Summary (T06 / D07):
 * - Normal Travel
 * - Incident Exception
 * - Unclaimed (Chưa yêu cầu)
 * - Total Requested (Tổng đề nghị xét — NEVER presented as Approved Payable!)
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
            Trần hợp lệ: {effectiveWindowMinutes}p
          </span>
        )}
      </div>

      <div className="space-y-1.5">
        <div className="flex justify-between items-center">
          <span className="text-slate-600">Di chuyển thông thường (Normal Travel)</span>
          <span className="font-mono font-bold text-slate-900">
            {summary.normalTravelMinutes} phút
          </span>
        </div>

        <div className="flex justify-between items-center">
          <span className="text-slate-600">Ngoại lệ sự cố (Incident Exception)</span>
          <span className="font-mono font-bold text-slate-900">
            {summary.incidentExceptionMinutes} phút
          </span>
        </div>

        <div className="flex justify-between items-center">
          <span className="text-slate-500">Chưa yêu cầu (Unclaimed)</span>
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
          <strong>Đơn vị chịu chi phí di chuyển (Cost Center):</strong>{" "}
          <span className="font-bold text-slate-900">{costCenterBranchName}</span>. Hai thành phần
          Normal Travel và Incident Exception được Quản lý duyệt độc lập theo quy tắc{" "}
          <strong>Claim-or-Zero</strong> (tổng đề nghị xét chưa phải giờ công đã duyệt).
        </span>
      </div>
    </div>
  );
}
