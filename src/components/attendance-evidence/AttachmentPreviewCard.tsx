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
  Eye,
} from "lucide-react";
import type { EvidenceAttachment } from "@/types/attendanceEvidence";
import {
  formatEmployeeFriendlyMessage,
  getAttachmentUploadStateMeta,
} from "@/lib/attendancePresentationLabels";
import { cn } from "@/lib/utils";

interface AttachmentPreviewCardProps {
  attachment: EvidenceAttachment;
  readOnly?: boolean;
  onRetry?: (localId: string) => void;
  onRemove?: (localId: string) => void;
  onPreview?: (attachment: EvidenceAttachment) => void;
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
  onPreview,
}) => {
  const stateMeta = getAttachmentUploadStateMeta(attachment.uploadState);
  const canPreview = Boolean(onPreview);

  const renderIcon = () => {
    if (attachment.category === "IMAGE" && attachment.previewUrl) {
      return (
        <div className="relative w-10 h-10 rounded-lg overflow-hidden border border-slate-200 shrink-0 bg-slate-100">
          <img
            src={attachment.previewUrl}
            alt={attachment.fileName}
            className="w-full h-full object-cover"
          />
        </div>
      );
    }
    if (attachment.category === "IMAGE") {
      return (
        <div className="w-10 h-10 rounded-lg bg-[#F0F6FA] text-[#558BAD] flex items-center justify-center shrink-0 border border-[#558BAD]/20">
          <ImageIcon className="w-5 h-5" />
        </div>
      );
    }
    if (attachment.category === "VIDEO") {
      return (
        <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 border border-amber-200/70">
          <Film className="w-5 h-5" />
        </div>
      );
    }
    return (
      <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0 border border-indigo-200/70">
        <FileText className="w-5 h-5" />
      </div>
    );
  };

  const renderStateIcon = () => {
    switch (attachment.uploadState) {
      case "SERVER_VALIDATED":
      case "ATTACHED_TO_SUBMISSION":
        return <CheckCircle2 className="w-3 h-3 shrink-0" />;
      case "UPLOADING":
        return <Loader2 className="w-3 h-3 animate-spin shrink-0" />;
      case "UPLOAD_FAILED":
        return <AlertTriangle className="w-3 h-3 shrink-0" />;
      default:
        return <Clock className="w-3 h-3 shrink-0" />;
    }
  };

  const handleOpenPreview = () => {
    if (onPreview) {
      onPreview(attachment);
    }
  };

  return (
    <div
      className={cn(
        "p-2.5 rounded-xl bg-white border border-slate-200 flex items-start gap-2.5 transition-colors",
        canPreview && "hover:border-[#558BAD]/60"
      )}
    >
      <button
        type="button"
        disabled={!canPreview}
        onClick={handleOpenPreview}
        className={cn(
          "flex items-start gap-2.5 flex-1 min-w-0 text-left",
          canPreview ? "cursor-pointer" : "cursor-default"
        )}
        aria-label={`Xem tệp ${attachment.fileName}`}
      >
        {renderIcon()}
        <div className="flex-1 min-w-0">
          <p className="text-xs font-bold text-slate-900 truncate">
            {attachment.fileName}
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            <span className="text-[10px] font-mono text-slate-500">
              {formatFileSize(attachment.sizeBytes)}
            </span>
            <span
              className={cn(
                "inline-flex items-center gap-1 text-[10px] font-bold border px-1.5 py-0.5 rounded",
                stateMeta.badgeClass
              )}
            >
              {renderStateIcon()}
              {stateMeta.label}
            </span>
          </div>
          {attachment.validationError && (
            <p className="text-[10px] text-red-600 font-medium mt-1 leading-snug">
              {formatEmployeeFriendlyMessage(attachment.validationError)}
            </p>
          )}
        </div>
      </button>

      <div className="flex items-center gap-1 shrink-0">
        {canPreview && (
          <button
            type="button"
            onClick={handleOpenPreview}
            title="Xem trước tệp"
            aria-label={`Xem trước ${attachment.fileName}`}
            className="p-1.5 rounded-lg bg-[#F0F6FA] hover:bg-[#558BAD]/15 text-[#446E8A] border border-[#558BAD]/25 transition-colors"
          >
            <Eye className="w-3.5 h-3.5" />
          </button>
        )}

        {!readOnly && (
          <>
            {attachment.uploadState === "UPLOAD_FAILED" && onRetry && (
              <button
                type="button"
                onClick={() => onRetry(attachment.localId)}
                title="Thử tải lại"
                aria-label="Thử tải lại tệp"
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
                aria-label="Xóa tệp đính kèm"
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-red-50 text-slate-500 hover:text-red-600"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default AttachmentPreviewCard;
