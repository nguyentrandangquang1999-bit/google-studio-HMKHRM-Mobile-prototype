import React, { useEffect, useRef, useState } from "react";
import {
  X,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  FileText,
  Download,
  AlertTriangle,
  ShieldAlert,
  Loader2,
  Play,
  Pause,
  Film,
  Lock,
} from "lucide-react";
import type { EvidenceAttachment } from "@/types/attendanceEvidence";
import {
  evaluateAttachmentPreviewAccess,
  formatFileSize,
  getAttachmentPreviewKind,
} from "@/lib/evidenceValidation";
import {
  EMPLOYEE_COPY,
  getAttachmentUploadStateMeta,
} from "@/lib/attendancePresentationLabels";
import { offlineDraftStore } from "@/services/offlineDraftStore";
import {
  attendanceEvidenceApi,
  isApiError,
} from "@/services/attendanceEvidenceAdapter";
import { cn } from "@/lib/utils";

interface EvidencePreviewModalProps {
  attachment: EvidenceAttachment | null;
  isOpen: boolean;
  onClose: () => void;
  readOnly?: boolean;
  expectedEmployeeId?: string;
  expectedTicketId?: string | null;
  expectedTicketItemId?: string | null;
}

export const EvidencePreviewModal: React.FC<EvidencePreviewModalProps> = ({
  attachment,
  isOpen,
  onClose,
  readOnly = true,
  expectedEmployeeId,
  expectedTicketId,
  expectedTicketItemId,
}) => {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!isOpen || !attachment) {
      setResolvedUrl(null);
      setLoadError(null);
      setIsLoading(false);
      setZoom(1);
      setVideoDuration(null);
      setIsPlaying(false);
      return;
    }

    let cancelled = false;
    let createdObjectUrl: string | null = null;

    const resolveSource = async () => {
      setIsLoading(true);
      setLoadError(null);

      try {
        // R11-F10: Separate Submitted Evidence Retrieval Authority from Draft Binary Ownership.
        // 1) If authorizedAccessUrl is present, prefer authorized remote URL (Production contract).
        // 2) If submitted attachment (ATTACHED_TO_SUBMISSION or has attachmentId without draft localBlobKey)
        //    and running in mock mode, retrieve authorized binary from authoritative mock adapter.
        // 3) Otherwise for Draft/pre-submit attachments with localBlobKey, hydrate from offlineDraftStore.
        let authoritativeSubmittedBlob: Blob | null = null;
        let authoritativeErrorCode: string | null = null;

        const isSubmittedAttachment =
          attachment.uploadState === "ATTACHED_TO_SUBMISSION" ||
          (Boolean(attachment.attachmentId) && !attachment.localBlobKey);

        // Run strict client ownership/expiry metadata check before attempting retrieval
        const preCheck = evaluateAttachmentPreviewAccess(attachment, {
          expectedEmployeeId,
          expectedTicketId,
          expectedTicketItemId,
        });
        const blockedByMetadata =
          !preCheck.allowed &&
          (preCheck.reasonCode === "UNAUTHORIZED_OWNER" ||
            preCheck.reasonCode === "TICKET_SCOPE_MISMATCH" ||
            preCheck.reasonCode === "ACCESS_EXPIRED" ||
            preCheck.reasonCode === "UNSAFE_STORAGE_PATH");

        if (
          !blockedByMetadata &&
          !attachment.authorizedAccessUrl &&
          isSubmittedAttachment &&
          attachment.attachmentId &&
          attendanceEvidenceApi.isMockMode
        ) {
          const authBlobRes = await attendanceEvidenceApi.getAuthorizedAttachmentBlob({
            attachmentId: attachment.attachmentId,
            employeeId: expectedEmployeeId || attachment.employeeId,
            ticketId: expectedTicketId ?? attachment.ticketId,
            ticketItemId: expectedTicketItemId ?? attachment.ticketItemId,
          });
          if (cancelled) return;
          if (isApiError(authBlobRes)) {
            authoritativeErrorCode = authBlobRes.errorCode;
          } else if (
            authBlobRes.data.blob instanceof Blob &&
            authBlobRes.data.blob.size > 0
          ) {
            authoritativeSubmittedBlob = authBlobRes.data.blob;
          }
        }

        // F06: For Draft/pre-submit attachments, ALWAYS hydrate fresh Blob when localBlobKey exists
        let draftBlob: Blob | null = null;
        if (
          !blockedByMetadata &&
          !attachment.authorizedAccessUrl &&
          !authoritativeSubmittedBlob &&
          attachment.localBlobKey
        ) {
          const stored = await offlineDraftStore.getBlob(attachment.localBlobKey);
          draftBlob =
            stored?.blob instanceof Blob && stored.blob.size > 0
              ? stored.blob
              : null;
        }

        // If no remote URL, no authoritative submitted blob, and no localBlobKey, probe transient blob: previewUrl
        let isPreviewUrlRevoked = false;
        if (
          !blockedByMetadata &&
          !attachment.authorizedAccessUrl &&
          !authoritativeSubmittedBlob &&
          !attachment.localBlobKey &&
          attachment.previewUrl?.startsWith("blob:") &&
          typeof fetch === "function"
        ) {
          try {
            const probe = await fetch(attachment.previewUrl);
            if (!probe.ok) {
              isPreviewUrlRevoked = true;
            }
          } catch {
            isPreviewUrlRevoked = true;
          }
        }

        if (cancelled) return;

        // Surface authoritative adapter access denial / expiry errors immediately
        if (
          authoritativeErrorCode === "UNAUTHORIZED_OWNER" ||
          authoritativeErrorCode === "TICKET_SCOPE_MISMATCH"
        ) {
          setLoadError(
            "Bạn không có quyền truy cập tệp đính kèm này hoặc tệp không thuộc phiếu hiện tại."
          );
          setResolvedUrl(null);
          return;
        }
        if (authoritativeErrorCode === "ACCESS_EXPIRED") {
          setLoadError(
            "Liên kết xem tệp đã hết hạn. Vui lòng mở lại chi tiết phiếu để tải lại quyền truy cập."
          );
          setResolvedUrl(null);
          return;
        }

        const access = evaluateAttachmentPreviewAccess(attachment, {
          expectedEmployeeId,
          expectedTicketId,
          expectedTicketItemId,
          hasAuthoritativeSubmittedBlob: Boolean(authoritativeSubmittedBlob),
          hasLocalBlob: Boolean(draftBlob),
          isPreviewUrlRevoked,
        });

        if (cancelled) return;

        if (!access.allowed) {
          switch (access.reasonCode) {
            case "UNAUTHORIZED_OWNER":
            case "TICKET_SCOPE_MISMATCH":
              setLoadError(
                "Bạn không có quyền truy cập tệp đính kèm này hoặc tệp không thuộc phiếu hiện tại."
              );
              break;
            case "ACCESS_EXPIRED":
              setLoadError(
                "Liên kết xem tệp đã hết hạn. Vui lòng mở lại chi tiết phiếu để tải lại quyền truy cập."
              );
              break;
            case "MISSING_LOCAL_BLOB":
              setLoadError(EMPLOYEE_COPY.MISSING_LOCAL_BLOB_MESSAGE);
              break;
            case "REVOKED_OBJECT_URL":
              setLoadError(
                "Liên kết xem trước tạm thời đã hết hiệu lực. Vui lòng mở lại phiếu hoặc chọn lại tệp nếu chưa gửi."
              );
              break;
            case "UNSAFE_STORAGE_PATH":
              setLoadError(
                "Không thể hiển thị tệp do liên kết không hợp lệ. Vui lòng liên hệ quản trị viên."
              );
              break;
            default:
              setLoadError(
                "Tệp này hiện chưa có bản xem trước khả dụng trên thiết bị."
              );
              break;
          }
          setResolvedUrl(null);
          return;
        }

        if (access.sourceKind === "AUTHORIZED_REMOTE" && access.safeRemoteUrl) {
          setResolvedUrl(access.safeRemoteUrl);
        } else if (
          access.sourceKind === "AUTHORITATIVE_SUBMITTED_BLOB" &&
          authoritativeSubmittedBlob
        ) {
          createdObjectUrl = URL.createObjectURL(authoritativeSubmittedBlob);
          setResolvedUrl(createdObjectUrl);
        } else if (access.sourceKind === "LOCAL_BLOB" && draftBlob) {
          createdObjectUrl = URL.createObjectURL(draftBlob);
          setResolvedUrl(createdObjectUrl);
        } else if (access.safeRemoteUrl) {
          setResolvedUrl(access.safeRemoteUrl);
        } else {
          setLoadError(
            "Không tìm thấy dữ liệu tệp trên thiết bị. Vui lòng chọn lại tệp nếu phiếu chưa gửi."
          );
          setResolvedUrl(null);
        }
      } catch {
        if (!cancelled) {
          setLoadError("Không thể mở tệp đính kèm. Vui lòng thử lại sau.");
          setResolvedUrl(null);
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void resolveSource();

    return () => {
      cancelled = true;
      // Revoke ONLY the object URL created and owned by this modal instance
      if (createdObjectUrl) {
        try {
          URL.revokeObjectURL(createdObjectUrl);
        } catch {
          // ignore revoke errors
        }
      }
    };
  }, [
    isOpen,
    attachment,
    expectedEmployeeId,
    expectedTicketId,
    expectedTicketItemId,
  ]);

  if (!isOpen || !attachment) return null;

  const previewKind = getAttachmentPreviewKind(attachment);
  const uploadMeta = getAttachmentUploadStateMeta(attachment.uploadState);

  const formatDuration = (sec: number | null) => {
    if (sec === null || !Number.isFinite(sec)) return "--:--";
    const mins = Math.floor(sec / 60);
    const rem = Math.floor(sec % 60);
    return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  };

  const handleTogglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      void v.play();
    } else {
      v.pause();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col bg-slate-950/92 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Xem tệp đính kèm ${attachment.fileName}`}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 bg-slate-900/90 border-b border-slate-800 text-white shrink-0">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-bold truncate">
            {attachment.fileName}
          </div>
          <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-slate-300">
            <span>{formatFileSize(attachment.sizeBytes)}</span>
            <span>·</span>
            <span>{uploadMeta.label}</span>
            {readOnly && (
              <>
                <span>·</span>
                <span className="inline-flex items-center gap-0.5 text-emerald-300 font-semibold">
                  <Lock className="w-3 h-3" />
                  Chỉ xem
                </span>
              </>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 text-white flex items-center justify-center shrink-0 transition-colors"
          aria-label="Đóng xem trước"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Main Viewer Canvas */}
      <div className="flex-1 overflow-auto flex items-center justify-center p-4">
        {isLoading ? (
          <div className="flex flex-col items-center gap-2 text-slate-300">
            <Loader2 className="w-7 h-7 animate-spin text-[#558BAD]" />
            <span className="text-[12px]">Đang tải nội dung tệp...</span>
          </div>
        ) : loadError ? (
          <div className="max-w-sm w-full bg-slate-900 border border-slate-700 rounded-2xl p-5 text-center space-y-2.5 text-slate-200">
            <div className="w-11 h-11 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center mx-auto">
              {loadError.includes("quyền") ? (
                <ShieldAlert className="w-5 h-5" />
              ) : (
                <AlertTriangle className="w-5 h-5" />
              )}
            </div>
            <div className="text-[13px] font-bold text-white">
              Không thể xem trước tệp
            </div>
            <p className="text-[12px] text-slate-300 leading-relaxed">
              {loadError}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-[12px] font-bold text-white"
            >
              Đóng
            </button>
          </div>
        ) : previewKind === "IMAGE" && resolvedUrl ? (
          <div className="w-full h-full flex flex-col items-center justify-center gap-3">
            <div className="overflow-auto max-w-full max-h-[70vh] flex items-center justify-center rounded-xl">
              <img
                src={resolvedUrl}
                alt={attachment.fileName}
                onError={() =>
                  setLoadError("Không thể tải hình ảnh. Tệp có thể đã bị hỏng hoặc hết hạn truy cập.")
                }
                className={cn(
                  "max-w-full max-h-[68vh] object-contain rounded-xl transition-transform duration-150 select-none origin-center",
                  zoom <= 1
                    ? "scale-100"
                    : zoom <= 1.5
                    ? "scale-150"
                    : zoom <= 2
                    ? "scale-200"
                    : zoom <= 2.5
                    ? "scale-[2.5]"
                    : "scale-[3]"
                )}
              />
            </div>

            {/* Zoom Controls */}
            <div className="flex items-center gap-2 bg-slate-900/90 border border-slate-700 rounded-full px-3 py-1.5 text-white">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                disabled={zoom <= 1}
                className="p-1.5 rounded-full hover:bg-slate-800 disabled:opacity-40"
                aria-label="Thu nhỏ"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-[11px] font-bold min-w-[42px] text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(1))))}
                disabled={zoom >= 3}
                className="p-1.5 rounded-full hover:bg-slate-800 disabled:opacity-40"
                aria-label="Phóng to"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              {zoom !== 1 && (
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="p-1.5 rounded-full hover:bg-slate-800"
                  aria-label="Đặt lại kích thước"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        ) : previewKind === "VIDEO" && resolvedUrl ? (
          <div className="w-full max-w-md space-y-3">
            <div className="rounded-2xl overflow-hidden bg-black border border-slate-800 shadow-xl">
              <video
                ref={videoRef}
                src={resolvedUrl}
                controls
                playsInline
                onLoadedMetadata={(e) =>
                  setVideoDuration(e.currentTarget.duration || null)
                }
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onError={() =>
                  setLoadError("Không thể phát video này trên trình duyệt hiện tại.")
                }
                className="w-full max-h-[62vh] bg-black"
              />
            </div>

            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-[11px] text-slate-300">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#558BAD] text-white font-semibold"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      Tạm dừng
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      Phát video
                    </>
                  )}
                </button>
              </div>
              <div className="flex items-center gap-1 text-slate-300">
                <Film className="w-3.5 h-3.5 text-slate-400" />
                <span>Thời lượng: {formatDuration(videoDuration)}</span>
              </div>
            </div>
          </div>
        ) : previewKind === "PDF" && resolvedUrl ? (
          <div className="w-full max-w-md h-[74vh] flex flex-col gap-2.5">
            <div className="flex-1 rounded-2xl overflow-hidden bg-white border border-slate-700">
              <iframe
                src={resolvedUrl}
                title={attachment.fileName}
                className="w-full h-full border-0"
              />
            </div>
            <div className="flex items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-xl px-3 py-2">
              <span className="text-[11px] text-slate-300">
                Tài liệu PDF · {formatFileSize(attachment.sizeBytes)}
              </span>
              <a
                href={resolvedUrl}
                download={attachment.fileName}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#558BAD] hover:bg-[#446E8A] text-white text-[11px] font-bold transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Tải / Mở tệp
              </a>
            </div>
          </div>
        ) : previewKind === "DOC_DOCX" ? (
          <div className="max-w-sm w-full bg-slate-900 border border-slate-700 rounded-2xl p-5 text-center space-y-3 text-slate-200">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/20 text-indigo-300 flex items-center justify-center mx-auto">
              <FileText className="w-6 h-6" />
            </div>
            <div>
              <div className="text-[14px] font-bold text-white break-all">
                {attachment.fileName}
              </div>
              <p className="text-[11px] text-slate-400 mt-1">
                Tài liệu Word ({attachment.extension.toUpperCase()}) ·{" "}
                {formatFileSize(attachment.sizeBytes)}
              </p>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed bg-slate-800/80 rounded-xl p-2.5">
              Trình duyệt di động không hỗ trợ hiển thị trực tiếp định dạng DOC/DOCX. Bạn có thể tải tệp về để mở bằng ứng dụng đọc tài liệu trên thiết bị.
            </p>
            {resolvedUrl && (
              <a
                href={resolvedUrl}
                download={attachment.fileName}
                className={cn(
                  "w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#558BAD] hover:bg-[#446E8A] text-white text-[12px] font-bold transition-colors"
                )}
              >
                <Download className="w-4 h-4" />
                Tải về để mở trên thiết bị
              </a>
            )}
          </div>
        ) : (
          <div className="max-w-sm w-full bg-slate-900 border border-slate-700 rounded-2xl p-5 text-center space-y-2 text-slate-200">
            <AlertTriangle className="w-7 h-7 text-amber-400 mx-auto" />
            <div className="text-[13px] font-bold text-white">
              Định dạng không hỗ trợ xem trực tiếp
            </div>
            <p className="text-[11px] text-slate-300">
              Vui lòng tải tệp về thiết bị nếu cần kiểm tra nội dung.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
