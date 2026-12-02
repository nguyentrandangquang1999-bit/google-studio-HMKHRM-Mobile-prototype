import React from "react";
import { FileText, ShieldCheck, Info } from "lucide-react";
import { cn } from "@/lib/utils";
import type { SubmissionMode } from "@/types/attendanceEvidence";

interface SubmissionModeSelectorProps {
  value: SubmissionMode;
  onChange: (mode: SubmissionMode) => void;
  isMissingTicket?: boolean;
  disabled?: boolean;
}

/**
 * Segmented mode selector enforcing D01 (REASON_ONLY default, no attachment required)
 * and D04 (REASON_ONLY does NOT unlock Missing Time Regularization).
 */
export default function SubmissionModeSelector({
  value,
  onChange,
  isMissingTicket = false,
  disabled = false,
}: SubmissionModeSelectorProps) {
  return (
    <div className="space-y-2">
      <label className="block text-xs font-bold text-slate-800 uppercase tracking-wide">
        Hình thức gửi <span className="text-red-500">*</span>
      </label>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange("REASON_ONLY")}
          className={cn(
            "p-3 rounded-xl border text-left transition-all flex flex-col gap-1",
            value === "REASON_ONLY"
              ? "bg-[#F0F6FA] border-[#558BAD] ring-1 ring-[#558BAD]"
              : "bg-white border-slate-200 hover:border-slate-300",
            disabled && "opacity-60 cursor-not-allowed"
          )}
        >
          <div className="flex items-center gap-1.5">
            <FileText
              className={cn(
                "w-4 h-4 shrink-0",
                value === "REASON_ONLY" ? "text-[#558BAD]" : "text-slate-400"
              )}
            />
            <span className="text-xs font-bold text-slate-900 leading-tight">
              Giải trình thông thường
            </span>
          </div>
          <span className="text-[10px] text-slate-500 leading-snug">
            Chỉ cần lý do · Không bắt buộc bằng chứng
          </span>
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange("EVIDENCE_EXCEPTION")}
          className={cn(
            "p-3 rounded-xl border text-left transition-all flex flex-col gap-1",
            value === "EVIDENCE_EXCEPTION"
              ? "bg-[#F0F6FA] border-[#558BAD] ring-1 ring-[#558BAD]"
              : "bg-white border-slate-200 hover:border-slate-300",
            disabled && "opacity-60 cursor-not-allowed"
          )}
        >
          <div className="flex items-center gap-1.5">
            <ShieldCheck
              className={cn(
                "w-4 h-4 shrink-0",
                value === "EVIDENCE_EXCEPTION" ? "text-[#558BAD]" : "text-slate-400"
              )}
            />
            <span className="text-xs font-bold text-slate-900 leading-tight">
              Xét công ngoại lệ
            </span>
          </div>
          <span className="text-[10px] text-slate-500 leading-snug">
            Bắt buộc danh mục & bằng chứng (&lt; 5 MB)
          </span>
        </button>
      </div>

      {/* D04 disclosure for Missing Tickets on REASON_ONLY */}
      {isMissingTicket && value === "REASON_ONLY" && (
        <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 flex items-start gap-2 leading-relaxed">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            <strong>Lưu ý:</strong> Giải trình thông thường không đủ điều kiện để Quản lý bổ sung
            giờ chấm công bị thiếu. Để xin xét bổ sung công, vui lòng chọn{" "}
            <strong>Xét công ngoại lệ</strong> kèm bằng chứng hợp lệ.
          </span>
        </div>
      )}

      {/* D02 disclosure on EVIDENCE_EXCEPTION */}
      {value === "EVIDENCE_EXCEPTION" && (
        <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-700 flex items-start gap-2 leading-relaxed">
          <Info className="w-4 h-4 text-[#558BAD] shrink-0 mt-0.5" />
          <span>
            Việc đính kèm bằng chứng không tự động ghi nhận giờ công. Quản lý sẽ xem xét và đưa ra
            quyết định cuối cùng.
          </span>
        </div>
      )}
    </div>
  );
}
