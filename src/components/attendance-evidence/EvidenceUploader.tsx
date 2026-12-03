import React, { useEffect, useRef, useState } from "react";
import { PlusCircle, AlertCircle, Paperclip } from "lucide-react";
import type { EvidenceAttachment } from "@/types/attendanceEvidence";
import { validateEvidenceFile } from "@/lib/evidenceValidation";
import {
  EMPLOYEE_COPY,
  formatEmployeeFriendlyMessage,
} from "@/lib/attendancePresentationLabels";
import {
  attendanceEvidenceApi,
  isApiError,
} from "@/services/attendanceEvidenceAdapter";
import { offlineDraftStore } from "@/services/offlineDraftStore";
import AttachmentPreviewCard from "@/components/attendance-evidence/AttachmentPreviewCard";
import {
  EvidenceSourceActionSheet,
  type EvidenceSourceOption,
} from "@/components/attendance-evidence/EvidenceSourceActionSheet";
import { EvidencePreviewModal } from "@/components/attendance-evidence/EvidencePreviewModal";

interface EvidenceUploaderProps {
  /** Authoritative ticketId if already created, or null in PROVISIONAL_UNBOUND offline security mode */
  ticketId: string | null;
  /** Optional TicketItem ID for multi-item isolated ownership (Q03) */
  ticketItemId?: string | null;
  draftKey: string;
  employeeId: string;
  attachments: EvidenceAttachment[];
  onChange: (next: EvidenceAttachment[]) => void;
  disabled?: boolean;
  isOffline?: boolean;
  label?: string;
  /** Optional hook to ensure authoritative ticketId before uploading (B10 Security two-stage) */
  onEnsureTicketBeforeUpload?: () => Promise<string | null>;
}

export default function EvidenceUploader({
  ticketId,
  ticketItemId = null,
  draftKey,
  employeeId,
  attachments,
  onChange,
  disabled = false,
  isOffline = false,
  label = "Bằng chứng đính kèm",
  onEnsureTicketBeforeUpload,
}: EvidenceUploaderProps) {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const documentInputRef = useRef<HTMLInputElement | null>(null);

  const [isSourceSheetOpen, setIsSourceSheetOpen] = useState(false);
  const [previewAttachment, setPreviewAttachment] =
    useState<EvidenceAttachment | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  /** F06: Component-owned thumbnail URLs re-hydrated from persisted local blobs on mount/item switch */
  const [hydratedThumbUrls, setHydratedThumbUrls] = useState<
    Record<string, string>
  >({});

  const localFilesRef = useRef<Map<string, File>>(new Map());
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const createdObjectUrlsRef = useRef<Set<string>>(new Set());

  // Clean up object URLs created directly by upload flow on unmount
  useEffect(() => {
    const urls = createdObjectUrlsRef.current;
    return () => {
      urls.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore revoke errors
        }
      });
      urls.clear();
    };
  }, []);

  // F06: Re-hydrate thumbnail preview URLs from persisted blobs whenever attachments or ticketItemId changes,
  // revoking ONLY the URLs owned by this effect when switching items or unmounting.
  useEffect(() => {
    let cancelled = false;
    const ownedByEffect: string[] = [];

    const hydrate = async () => {
      const nextMap: Record<string, string> = {};
      for (const att of attachments) {
        if (att.authorizedAccessUrl || !att.localBlobKey) continue;
        if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
          continue;
        }
        try {
          const stored = await offlineDraftStore.getBlob(att.localBlobKey);
          if (cancelled) return;
          if (stored?.blob instanceof Blob && stored.blob.size > 0) {
            const freshUrl = URL.createObjectURL(stored.blob);
            ownedByEffect.push(freshUrl);
            nextMap[att.localId] = freshUrl;
          }
        } catch {
          // ignore individual blob hydration errors
        }
      }
      if (!cancelled) {
        setHydratedThumbUrls(nextMap);
      }
    };

    void hydrate();

    return () => {
      cancelled = true;
      for (const u of ownedByEffect) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore revoke errors
        }
      }
    };
  }, [attachments, ticketItemId]);

  const createTrackablePreviewUrl = (
    file: File,
    category?: string,
    extension?: string
  ): string | undefined => {
    const ext = (extension || "").toLowerCase();
    const shouldCreate =
      category === "IMAGE" ||
      category === "VIDEO" ||
      ext === ".pdf" ||
      ext === ".doc" ||
      ext === ".docx";
    if (!shouldCreate || typeof URL === "undefined" || !URL.createObjectURL) {
      return undefined;
    }
    const url = URL.createObjectURL(file);
    createdObjectUrlsRef.current.add(url);
    return url;
  };

  const processSingleFile = async (file: File, existingLocalId?: string) => {
    setInlineError(null);
    const validation = validateEvidenceFile({
      name: file.name,
      type: file.type,
      size: file.size,
    });

    if (!validation.valid) {
      setInlineError(
        formatEmployeeFriendlyMessage(
          validation.errorMessage,
          validation.errorCode
        )
      );
      return;
    }

    const localId =
      existingLocalId ||
      `loc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    localFilesRef.current.set(localId, file);

    // Abort any previous in-flight upload for this localId
    const prevCtrl = abortControllersRef.current.get(localId);
    if (prevCtrl) {
      prevCtrl.abort();
      abortControllersRef.current.delete(localId);
    }

    const previewUrl = createTrackablePreviewUrl(
      file,
      validation.category,
      validation.extension
    );
    const blobKey = `blob::${draftKey}::${ticketItemId || "default"}::${localId}`;

    // Persist blob selectively into IndexedDB for offline resilience (B07 / B10 / R11-F11)
    const blobSaveRes = await offlineDraftStore.saveBlobWithDurability({
      blobKey,
      draftKey,
      employeeId,
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      blob: file,
      savedAt: new Date().toISOString(),
    });

    if (blobSaveRes.outcome === "SAVE_FAILED") {
      setInlineError(
        blobSaveRes.errorMessage || EMPLOYEE_COPY.BLOB_SAVE_FAILED_MESSAGE
      );
      return;
    }

    if (
      blobSaveRes.outcome === "MEMORY_ONLY" &&
      (isOffline || (typeof navigator !== "undefined" && navigator.onLine === false))
    ) {
      setInlineError(
        blobSaveRes.errorMessage || EMPLOYEE_COPY.BLOB_MEMORY_ONLY_NOTICE
      );
    }

    // If offline -> keep LOCAL_SELECTED (provisional/offline draft)
    if (
      isOffline ||
      (typeof navigator !== "undefined" && navigator.onLine === false)
    ) {
      const localAtt: EvidenceAttachment = {
        localId,
        ticketId: ticketId,
        ticketItemId,
        employeeId,
        fileName: file.name,
        mimeType: file.type,
        extension: validation.extension || "",
        sizeBytes: file.size,
        category: validation.category || "IMAGE",
        uploadState: "LOCAL_SELECTED",
        previewUrl,
        localBlobKey: blobKey,
      };
      const updated = existingLocalId
        ? attachments.map((a) => (a.localId === localId ? localAtt : a))
        : [...attachments, localAtt];
      onChange(updated);
      return;
    }

    // B10: Ensure authoritative ticketId exists BEFORE calling uploadEvidence
    let resolvedTicketId = ticketId;
    if (!resolvedTicketId && onEnsureTicketBeforeUpload) {
      resolvedTicketId = await onEnsureTicketBeforeUpload();
    }

    if (!resolvedTicketId) {
      const provisionalAtt: EvidenceAttachment = {
        localId,
        ticketId: null,
        ticketItemId,
        employeeId,
        fileName: file.name,
        mimeType: file.type,
        extension: validation.extension || "",
        sizeBytes: file.size,
        category: validation.category || "IMAGE",
        uploadState: "LOCAL_SELECTED",
        previewUrl,
        localBlobKey: blobKey,
        validationError:
          "Đang lưu nháp tạm thời — sẽ tạo phiếu và tải tệp khi có mạng.",
      };
      const updated = existingLocalId
        ? attachments.map((a) => (a.localId === localId ? provisionalAtt : a))
        : [...attachments, provisionalAtt];
      onChange(updated);
      return;
    }

    const uploadingAtt: EvidenceAttachment = {
      localId,
      ticketId: resolvedTicketId,
      ticketItemId,
      employeeId,
      fileName: file.name,
      mimeType: file.type,
      extension: validation.extension || "",
      sizeBytes: file.size,
      category: validation.category || "IMAGE",
      uploadState: "UPLOADING",
      previewUrl,
      localBlobKey: blobKey,
    };

    const withUploading = existingLocalId
      ? attachments.map((a) => (a.localId === localId ? uploadingAtt : a))
      : [...attachments, uploadingAtt];
    onChange(withUploading);

    const controller = new AbortController();
    abortControllersRef.current.set(localId, controller);

    const res = await attendanceEvidenceApi.uploadEvidence({
      ticketId: resolvedTicketId,
      ticketItemId,
      employeeId,
      localId,
      previewUrl,
      file,
      fileName: file.name,
      mimeType: file.type,
      signal: controller.signal,
    });

    abortControllersRef.current.delete(localId);

    // If user removed/cancelled this file mid-flight, do NOT restore it back into attachments
    if (
      controller.signal.aborted ||
      (isApiError(res) && res.errorCode === "UPLOAD_CANCELLED")
    ) {
      return;
    }

    if (isApiError(res)) {
      const failedAtt: EvidenceAttachment = {
        ...uploadingAtt,
        uploadState: res.isNetworkError ? "LOCAL_SELECTED" : "UPLOAD_FAILED",
        validationError: formatEmployeeFriendlyMessage(
          res.message,
          res.errorCode
        ),
      };
      onChange(
        withUploading.map((a) => (a.localId === localId ? failedAtt : a))
      );
      return;
    }

    const finalAtt: EvidenceAttachment = {
      ...res.data,
      ticketItemId,
      localBlobKey: blobKey,
      previewUrl: res.data.previewUrl || previewUrl,
    };
    onChange(withUploading.map((a) => (a.localId === localId ? finalAtt : a)));
  };

  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    for (let i = 0; i < files.length; i++) {
      await processSingleFile(files[i]);
    }
    e.target.value = "";
  };

  const handleSelectSource = (source: EvidenceSourceOption) => {
    setIsSourceSheetOpen(false);
    switch (source) {
      case "camera":
        cameraInputRef.current?.click();
        break;
      case "gallery":
        galleryInputRef.current?.click();
        break;
      case "video":
        videoInputRef.current?.click();
        break;
      case "document":
        documentInputRef.current?.click();
        break;
    }
  };

  const handleRetry = async (localId: string) => {
    setInlineError(null);
    const file = localFilesRef.current.get(localId);
    if (file) {
      await processSingleFile(file, localId);
      return;
    }
    const existing = attachments.find((a) => a.localId === localId);
    const stored =
      existing && existing.localBlobKey
        ? await offlineDraftStore.getBlob(existing.localBlobKey)
        : null;
    if (stored && stored.blob instanceof Blob && stored.blob.size > 0) {
      const reconstructed = new File([stored.blob], stored.fileName, {
        type: stored.mimeType,
      });
      await processSingleFile(reconstructed, localId);
      return;
    }

    const missingMsg = EMPLOYEE_COPY.MISSING_LOCAL_BLOB_MESSAGE;
    setInlineError(missingMsg);
    if (existing) {
      onChange(
        attachments.map((a) =>
          a.localId === localId
            ? {
                ...a,
                uploadState: "UPLOAD_FAILED",
                validationError: missingMsg,
              }
            : a
        )
      );
    }
  };

  const handleRemove = (localId: string) => {
    const ctrl = abortControllersRef.current.get(localId);
    if (ctrl) {
      ctrl.abort();
      abortControllersRef.current.delete(localId);
    }
    const target = attachments.find((a) => a.localId === localId);
    if (target?.previewUrl && target.previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(target.previewUrl);
      createdObjectUrlsRef.current.delete(target.previewUrl);
    }
    if (previewAttachment?.localId === localId) {
      setPreviewAttachment(null);
    }
    localFilesRef.current.delete(localId);
    onChange(attachments.filter((a) => a.localId !== localId));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-bold text-slate-800 uppercase tracking-wide">
          {label} <span className="text-red-500">*</span>
        </label>
        <span className="text-[10px] font-semibold text-slate-500">
          Ảnh / Video / Tài liệu · Nhỏ hơn 5 MB
        </span>
      </div>

      {/* 4 Dedicated Platform File Inputs for Q04 Mobile Action Sheet */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        disabled={disabled}
        onChange={handleFileInput}
        className="hidden"
        aria-label="Chụp ảnh bằng chứng"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/heic,.jpg,.jpeg,.png,.webp,.heic"
        multiple
        disabled={disabled}
        onChange={handleFileInput}
        className="hidden"
        aria-label="Chọn ảnh từ thư viện"
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
        capture="environment"
        disabled={disabled}
        onChange={handleFileInput}
        className="hidden"
        aria-label="Quay hoặc chọn video bằng chứng"
      />
      <input
        ref={documentInputRef}
        type="file"
        accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        multiple
        disabled={disabled}
        onChange={handleFileInput}
        className="hidden"
        aria-label="Chọn tài liệu bằng chứng"
      />

      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsSourceSheetOpen(true)}
        className="w-full border-2 border-dashed border-slate-300 hover:border-[#558BAD] hover:bg-[#F0F6FA]/50 disabled:opacity-50 rounded-xl p-3.5 text-center transition-all flex flex-col items-center justify-center gap-1 active:scale-[0.99]"
      >
        <div className="flex items-center gap-1.5 text-[#558BAD]">
          <PlusCircle className="w-4.5 h-4.5" />
          <span className="text-xs font-bold text-slate-800">
            Thêm bằng chứng (Ảnh / Video / Tài liệu)
          </span>
        </div>
        <span className="text-[10px] text-slate-500">
          Chụp ảnh, chọn thư viện, quay video hoặc chọn tệp PDF, DOC, DOCX (&lt; 5 MB)
        </span>
      </button>

      {inlineError && (
        <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700 font-semibold flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
          <span>{inlineError}</span>
        </div>
      )}

      {attachments.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[10px] text-slate-500 font-semibold px-0.5">
            <span className="inline-flex items-center gap-1">
              <Paperclip className="w-3 h-3" />
              Đã chọn {attachments.length} tệp · Chạm vào tệp để xem trước
            </span>
          </div>
          {attachments.map((att) => {
            const displayAtt: EvidenceAttachment = hydratedThumbUrls[att.localId]
              ? { ...att, previewUrl: hydratedThumbUrls[att.localId] }
              : att;
            return (
              <AttachmentPreviewCard
                key={att.localId}
                attachment={displayAtt}
                readOnly={disabled}
                onRetry={handleRetry}
                onRemove={handleRemove}
                onPreview={(selected) => setPreviewAttachment(selected)}
              />
            );
          })}
        </div>
      )}

      <EvidenceSourceActionSheet
        isOpen={isSourceSheetOpen}
        onClose={() => setIsSourceSheetOpen(false)}
        onSelectSource={handleSelectSource}
        disabled={disabled}
      />

      <EvidencePreviewModal
        attachment={previewAttachment}
        isOpen={Boolean(previewAttachment)}
        onClose={() => setPreviewAttachment(null)}
        readOnly={disabled}
        expectedEmployeeId={employeeId}
        expectedTicketId={ticketId}
        expectedTicketItemId={ticketItemId}
      />
    </div>
  );
}
