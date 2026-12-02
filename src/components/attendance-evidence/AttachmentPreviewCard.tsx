import React from "react";
import {
  FileText,
  Image as ImageIcon,
  Film,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  Clock,
  RefreshCw,
  Trash2,
} from "lucide-react";
import type { EvidenceAttachment } from "@/types/attendanceEvidence";

interface AttachmentPreviewCardProps {
  attachment: EvidenceAttachment;
  readOnly?: boolean;
  onRetry?: (localId: string) => void;
  onRemove?: (localId: string) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const AttachmentPreviewCard: React.FC<AttachmentPreviewCardProps> = ({
  attachment,
  readOnly = false,
  onRetry,
  onRemove,
}) => {
  const renderIcon = () => {
    if (attachment.category === "IMAGE" && attachment.previewUrl) {
      return (
        <img
          src={attachment.previewUrl}
          alt={attachment.fileName}
          className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
        />
      );
    }
    if (attachment.category === "IMAGE") {
      return (
        <div className="w-10 h-10 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
          <ImageIcon className="w-5 h-5" />
        </div>
      );
    }
    if (attachment.category === "VIDEO") {
      return (
        <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
          <Film className="w-5 h-5" />
        </div>
      );
    }
    return (
      <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
        <FileText className="w-5 h-5" />
      </div>
    );
  };

  const renderStateBadge = () => {
    switch (attachment.uploadState) {
      case "SERVER_VALIDATED":
      case "ATTACHED_TO_SUBMISSION":
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
            <CheckCircle2 className="w-3 h-3" />
            {attachment.uploadState === "ATTACHED_TO_SUBMISSION"
              ? "Đã đính kèm"
              : "Hợp lệ (SERVER_VALIDATED)"}
          </span>
        );
      case "UPLOADING":
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#558BAD] bg-[#F0F6FA] border border-[#558BAD]/30 px-1.5 py-0.5 rounded">
            <Loader2 className="w-3 h-3 animate-spin" />
            Đang tải lên...
          </span>
        );
      case "UPLOADED":
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
            <Clock className="w-3 h-3" />
            Đã tải · Chờ xác thực máy chủ
          </span>
        );
      case "LOCAL_SELECTED":
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-700 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded">
            <Clock className="w-3 h-3" />
            Lưu nháp cục bộ (Chờ mạng)
          </span>
        );
      case "UPLOAD_FAILED":
        return (
          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-red-700 bg-red-50 border border-red-200 px-1.5 py-0.5 rounded">
            <AlertTriangle className="w-3 h-3" />
            Tải lên thất bại
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="p-2.5 rounded-xl bg-white border border-slate-200 flex items-start gap-2.5">
      {renderIcon()}
      <div className="flex-1 min-w-0">
        <p className="text-xs font-bold text-slate-900 truncate">{attachment.fileName}</p>
        <div className="flex flex-wrap items-center gap-1.5 mt-1">
          <span className="text-[10px] font-mono text-slate-500">
            {formatFileSize(attachment.sizeBytes)}
          </span>
          {renderStateBadge()}
        </div>
        {attachment.validationError && (
          <p className="text-[10px] text-red-600 font-medium mt-1 leading-snug">
            {attachment.validationError}
          </p>
        )}
      </div>

      {!readOnly && (
        <div className="flex items-center gap-1 shrink-0">
          {attachment.uploadState === "UPLOAD_FAILED" && onRetry && (
            <button
              type="button"
              onClick={() => onRetry(attachment.localId)}
              title="Thử tải lại"
              className="p-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(attachment.localId)}
              title="Xóa tệp"
              className="p-1.5 rounded-lg bg-slate-100 hover:bg-red-50 text-slate-500 hover:text-red-600"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};

export default AttachmentPreviewCard;
