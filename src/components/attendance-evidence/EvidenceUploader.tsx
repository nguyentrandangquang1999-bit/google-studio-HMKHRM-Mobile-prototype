import React, { useRef, useState } from "react";
import { Upload, AlertCircle } from "lucide-react";
import type { EvidenceAttachment } from "@/types/attendanceEvidence";
import {
  EVIDENCE_ACCEPT_STRING,
  validateEvidenceFile,
} from "@/lib/evidenceValidation";
import { attendanceEvidenceApi, isApiError } from "@/services/attendanceEvidenceAdapter";
import { offlineDraftStore } from "@/services/offlineDraftStore";
import AttachmentPreviewCard from "@/components/attendance-evidence/AttachmentPreviewCard";

interface EvidenceUploaderProps {
  /** Authoritative ticketId if already created, or null in PROVISIONAL_UNBOUND offline security mode */
  ticketId: string | null;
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
  draftKey,
  employeeId,
  attachments,
  onChange,
  disabled = false,
  isOffline = false,
  label = "Bằng chứng đính kèm",
  onEnsureTicketBeforeUpload,
}: EvidenceUploaderProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const localFilesRef = useRef<Map<string, File>>(new Map());
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  const processSingleFile = async (file: File, existingLocalId?: string) => {
    setInlineError(null);
    const validation = validateEvidenceFile({
      name: file.name,
      type: file.type,
      size: file.size,
    });

    if (!validation.valid) {
      setInlineError(validation.errorMessage || "Tệp không hợp lệ.");
      return;
    }

    const localId =
      existingLocalId || `loc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    localFilesRef.current.set(localId, file);

    // Abort any previous in-flight upload for this localId
    const prevCtrl = abortControllersRef.current.get(localId);
    if (prevCtrl) {
      prevCtrl.abort();
      abortControllersRef.current.delete(localId);
    }

    const previewUrl =
      validation.category === "IMAGE" ? URL.createObjectURL(file) : undefined;
    const blobKey = `blob::${draftKey}::${localId}`;

    // Persist blob selectively into IndexedDB for offline resilience (B07 / B10)
    await offlineDraftStore.saveBlob({
      blobKey,
      draftKey,
      employeeId,
      fileName: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      blob: file,
      savedAt: new Date().toISOString(),
    });

    // If offline -> keep LOCAL_SELECTED (provisional/offline draft)
    if (isOffline || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      const localAtt: EvidenceAttachment = {
        localId,
        ticketId: ticketId,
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
      // Network failed during ticket creation -> store LOCAL_SELECTED in provisional draft
      const provisionalAtt: EvidenceAttachment = {
        localId,
        ticketId: null,
        employeeId,
        fileName: file.name,
        mimeType: file.type,
        extension: validation.extension || "",
        sizeBytes: file.size,
        category: validation.category || "IMAGE",
        uploadState: "LOCAL_SELECTED",
        previewUrl,
        localBlobKey: blobKey,
        validationError: "Đang lưu nháp tạm thời — sẽ tạo phiếu & tải tệp khi có mạng.",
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
    if (controller.signal.aborted || (isApiError(res) && res.errorCode === "UPLOAD_CANCELLED")) {
      return;
    }

    if (isApiError(res)) {
      const failedAtt: EvidenceAttachment = {
        ...uploadingAtt,
        uploadState: res.isNetworkError ? "LOCAL_SELECTED" : "UPLOAD_FAILED",
        validationError: res.message,
      };
      onChange(withUploading.map((a) => (a.localId === localId ? failedAtt : a)));
      return;
    }

    const finalAtt: EvidenceAttachment = {
      ...res.data,
      localBlobKey: blobKey,
    };
    onChange(withUploading.map((a) => (a.localId === localId ? finalAtt : a)));
  };

  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    for (let i = 0; i < files.length; i++) {
      await processSingleFile(files[i]);
    }
    if (inputRef.current) {
      inputRef.current.value = "";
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

    const missingMsg =
      "Tệp cục bộ đã bị mất trên thiết bị (MISSING_LOCAL_BLOB). Vui lòng chọn lại tệp bằng chứng.";
    setInlineError(missingMsg);
    if (existing) {
      onChange(
        attachments.map((a) =>
          a.localId === localId
            ? { ...a, uploadState: "UPLOAD_FAILED", validationError: missingMsg }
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
          Ảnh / PDF / DOC / Video · &lt; 5 MB / tệp
        </span>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={EVIDENCE_ACCEPT_STRING}
        multiple
        disabled={disabled}
        onChange={handleFileInput}
        className="hidden"
      />

      <button
        type="button"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
        className="w-full border-2 border-dashed border-slate-300 hover:border-[#558BAD] hover:bg-[#F0F6FA]/50 disabled:opacity-50 rounded-xl p-3.5 text-center transition-all flex flex-col items-center justify-center gap-1"
      >
        <Upload className="w-5 h-5 text-[#558BAD]" />
        <span className="text-xs font-bold text-slate-700">
          Chọn tệp bằng chứng từ thiết bị
        </span>
        <span className="text-[10px] text-slate-400">
          JPG, PNG, WEBP, HEIC, PDF, DOC/DOCX, MP4, MOV, WEBM (nhỏ hơn 5 MB)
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
          {attachments.map((att) => (
            <AttachmentPreviewCard
              key={att.localId}
              attachment={att}
              readOnly={disabled}
              onRetry={handleRetry}
              onRemove={handleRemove}
            />
          ))}
        </div>
      )}
    </div>
  );
}
