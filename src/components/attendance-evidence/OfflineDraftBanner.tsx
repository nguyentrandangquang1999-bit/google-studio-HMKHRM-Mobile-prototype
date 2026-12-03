import React from "react";
import { WifiOff, RefreshCw, Trash2, AlertTriangle } from "lucide-react";
import type { OfflineDraftRecord } from "@/types/attendanceEvidence";
import {
  formatEmployeeFriendlyMessage,
  getOfflineDraftStatusMeta,
} from "@/lib/attendancePresentationLabels";

interface OfflineDraftBannerProps {
  draft: OfflineDraftRecord;
  isRetrying?: boolean;
  onRetry: () => void;
  onDiscard: () => void;
}

/**
 * Displays non-success status for Offline Drafts (amber/slate — NEVER green Submitted).
 * Distinguishes PROVISIONAL_UNBOUND Security Drafts (no fake ticketId) from BOUND_TO_TICKET drafts.
 */
export default function OfflineDraftBanner({
  draft,
  isRetrying = false,
  onRetry,
  onDiscard,
}: OfflineDraftBannerProps) {
  const isProvisional = draft.bindingState === "PROVISIONAL_UNBOUND";
  const isFailed = draft.status === "FAILED";
  const isMemoryOnly = draft.storageDurability === "MEMORY_ONLY";
  const statusMeta = getOfflineDraftStatusMeta(draft.status);

  return (
    <div
      data-testid="offline-draft-banner"
      data-storage-durability={draft.storageDurability || "DURABLE_SAVED"}
      className={`p-3 rounded-xl border text-xs space-y-2 ${
        isFailed
          ? "bg-red-50 border-red-200 text-red-900"
          : "bg-amber-50 border-amber-200 text-amber-950"
      }`}
    >
      <div className="flex items-start gap-2">
        {isFailed ? (
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
        ) : (
          <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        )}
        <div className="flex-1 min-w-0">
          <p className="font-bold leading-snug">
            {isProvisional
              ? "Bản nháp tạm thời · Chưa tạo phiếu trên hệ thống"
              : isMemoryOnly
              ? `${statusMeta.label} · Chỉ lưu tạm trong phiên (không bền vững)`
              : statusMeta.label}
          </p>
          <p className="text-[11px] opacity-85 mt-0.5 leading-relaxed">
            {draft.lastErrorMessage
              ? formatEmployeeFriendlyMessage(draft.lastErrorMessage)
              : isProvisional
              ? "Thiết bị mất kết nối trước khi tạo phiếu bảo mật. Khi có mạng, hệ thống sẽ kiểm tra và tạo phiếu hợp lệ trước khi tải bằng chứng."
              : "Nội dung chưa được gửi lên hệ thống. Khi kết nối ổn định, bấm Kiểm tra & gửi lại để hoàn tất."}
          </p>
          {isMemoryOnly && (
            <p
              data-testid="offline-draft-memory-only-warning"
              className="text-[10px] font-semibold text-amber-900 bg-amber-100/80 border border-amber-300 rounded-lg px-2 py-1 mt-1.5 leading-snug"
            >
              Bản nháp chỉ được lưu tạm và có thể bị mất nếu bạn đóng ứng dụng.
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={isRetrying}
          onClick={onRetry}
          className="flex-1 py-2 px-3 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-bold rounded-lg text-[11px] flex items-center justify-center gap-1.5 transition-colors"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isRetrying ? "animate-spin" : ""}`}
          />
          {isRetrying ? "Đang kiểm tra & gửi lại..." : "Kiểm tra & gửi lại"}
        </button>
        <button
          type="button"
          disabled={isRetrying}
          onClick={onDiscard}
          className="py-2 px-2.5 bg-white hover:bg-slate-100 text-slate-600 border border-slate-300 font-bold rounded-lg text-[11px] flex items-center gap-1"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Xóa nháp
        </button>
      </div>
    </div>
  );
}
