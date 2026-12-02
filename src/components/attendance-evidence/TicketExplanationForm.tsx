import React, { useEffect, useState } from "react";
import { Send, AlertCircle, ShieldAlert, CheckSquare, Square, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  EvidenceAttachment,
  ExceptionCategory,
  OfflineDraftRecord,
  ProvisionalSecurityContext,
  RawAttendanceFacts,
  SubmissionMode,
} from "@/types/attendanceEvidence";
import {
  buildBoundDraftKey,
  buildProvisionalSecurityDraftKey,
  validateExplanationSubmission,
} from "@/lib/evidenceValidation";
import { offlineDraftStore } from "@/services/offlineDraftStore";
import RawActualContextCard from "@/components/attendance-evidence/RawActualContextCard";
import SubmissionModeSelector from "@/components/attendance-evidence/SubmissionModeSelector";
import ExceptionCategorySelect from "@/components/attendance-evidence/ExceptionCategorySelect";
import EvidenceUploader from "@/components/attendance-evidence/EvidenceUploader";
import OfflineDraftBanner from "@/components/attendance-evidence/OfflineDraftBanner";

export interface TicketExplanationSubmitPayload {
  ticketId: string | null;
  submissionMode: SubmissionMode;
  exceptionCategory?: ExceptionCategory;
  reason: string;
  attachments: EvidenceAttachment[];
  idempotencyKey: string;
  ensureIdempotencyKey?: string;
  branchCommitmentConfirmed: boolean;
  draftKey: string;
}

interface TicketExplanationFormProps {
  ticketId: string | null;
  ticketType: string;
  employeeId: string;
  shiftName?: string;
  scheduledTimeStr?: string;
  branchName?: string;
  workDateLabel?: string;
  rawAttendanceFacts?: RawAttendanceFacts | null;
  missingDirection?: "IN" | "OUT" | "BOTH" | null;
  legacyActualTimeNote?: string;
  isPeriodLocked?: boolean;
  isImmutable?: boolean;
  /** Optional security context for B10 two-stage creation / provisional offline draft */
  securityContext?: ProvisionalSecurityContext;
  onEnsureTicketBeforeUpload?: () => Promise<string | null>;
  onSubmit: (payload: TicketExplanationSubmitPayload) => Promise<{
    ok: boolean;
    savedAsOfflineDraft?: boolean;
    message?: string;
  }>;
  onRetryDraft?: (draftKey: string) => Promise<{ ok: boolean; message?: string }>;
  onCancel?: () => void;
  submitLabel?: string;
  cancelLabel?: string;
}

/**
 * Unified controlled Attendance Explanation Form (T02).
 * - NO manual Missing Time inputs (OB-02).
 * - REASON_ONLY default without attachment (D01).
 * - EVIDENCE_EXCEPTION requires Category + Reason + SERVER_VALIDATED attachment (D01, B07).
 * - Missing Both EVIDENCE_EXCEPTION requires Explicit Branch Commitment Confirmation (C01, OB-08).
 * - Supports Offline Draft persistence (BOUND_TO_TICKET & PROVISIONAL_UNBOUND).
 */
export default function TicketExplanationForm({
  ticketId,
  ticketType,
  employeeId,
  shiftName,
  scheduledTimeStr,
  branchName,
  workDateLabel,
  rawAttendanceFacts,
  missingDirection,
  legacyActualTimeNote,
  isPeriodLocked = false,
  isImmutable = false,
  securityContext,
  onEnsureTicketBeforeUpload,
  onSubmit,
  onRetryDraft,
  onCancel,
  submitLabel,
  cancelLabel = "Hủy",
}: TicketExplanationFormProps) {
  const [resolvedTicketId, setResolvedTicketId] = useState<string | null>(ticketId);
  const [submissionMode, setSubmissionMode] = useState<SubmissionMode>("REASON_ONLY");
  const [exceptionCategory, setExceptionCategory] = useState<ExceptionCategory | undefined>(
    undefined
  );
  const [reason, setReason] = useState("");
  const [attachments, setAttachments] = useState<EvidenceAttachment[]>([]);
  const [branchCommitmentConfirmed, setBranchCommitmentConfirmed] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [existingDraft, setExistingDraft] = useState<OfflineDraftRecord | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(
    () => `idem-exp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const [ensureIdempotencyKey, setEnsureIdempotencyKey] = useState<string>(
    () => `idem-sec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  useEffect(() => {
    setResolvedTicketId(ticketId);
  }, [ticketId]);

  const draftKey = resolvedTicketId
    ? buildBoundDraftKey(employeeId, resolvedTicketId)
    : securityContext
    ? buildProvisionalSecurityDraftKey({
        employeeId: securityContext.employeeId,
        shiftId: securityContext.shiftId,
        actionType: securityContext.actionType,
        violationType: securityContext.violationType,
        workDate: securityContext.workDate,
      })
    : buildBoundDraftKey(employeeId, "pending");

  // Restore any existing offline draft on mount & reconstruct image blob previews if needed
  useEffect(() => {
    let active = true;
    offlineDraftStore.getDraft(draftKey).then(async (draft) => {
      if (!active || !draft) return;
      setExistingDraft(draft);
      if (draft.payload.submissionMode) setSubmissionMode(draft.payload.submissionMode);
      if (draft.payload.exceptionCategory) setExceptionCategory(draft.payload.exceptionCategory);
      if (draft.payload.reason) setReason(draft.payload.reason);
      if (draft.payload.attachments) {
        const hydrated = await Promise.all(
          draft.payload.attachments.map(async (att) => {
            if (att.category === "IMAGE" && att.localBlobKey && !att.previewUrl) {
              const stored = await offlineDraftStore.getBlob(att.localBlobKey);
              if (stored?.blob instanceof Blob && stored.blob.size > 0) {
                return { ...att, previewUrl: URL.createObjectURL(stored.blob) };
              }
            }
            return att;
          })
        );
        if (active) setAttachments(hydrated);
      }
      if (draft.payload.branchCommitmentConfirmed !== undefined) {
        setBranchCommitmentConfirmed(Boolean(draft.payload.branchCommitmentConfirmed));
      }
      if (draft.idempotencyKey) setIdempotencyKey(draft.idempotencyKey);
      if (draft.ensureIdempotencyKey) setEnsureIdempotencyKey(draft.ensureIdempotencyKey);
      if (draft.ticketId) setResolvedTicketId(draft.ticketId);
    });
    return () => {
      active = false;
    };
  }, [draftKey]);

  const isMissingTicket =
    ticketType === "missing_both" ||
    ticketType === "missing_check_in" ||
    ticketType === "missing_checkout" ||
    ticketType === "forgot_in" ||
    ticketType === "forgot_out";

  const isMissingBothException =
    ticketType === "missing_both" && submissionMode === "EVIDENCE_EXCEPTION";

  const isCurrentlyOffline =
    typeof navigator !== "undefined" && navigator.onLine === false;

  const buildDraftRecord = (
    status: OfflineDraftRecord["status"] = "WAITING_TO_SEND",
    lastErrorMessage?: string
  ): OfflineDraftRecord => {
    const activeAttachments = submissionMode === "EVIDENCE_EXCEPTION" ? attachments : [];
    return {
      draftKey,
      bindingState: resolvedTicketId ? "BOUND_TO_TICKET" : "PROVISIONAL_UNBOUND",
      draftType: "ATTENDANCE_EXPLANATION",
      ticketId: resolvedTicketId,
      employeeId,
      idempotencyKey,
      ensureIdempotencyKey: !resolvedTicketId ? ensureIdempotencyKey : undefined,
      securityContext: !resolvedTicketId ? securityContext : undefined,
      status,
      retryCount: existingDraft?.retryCount ?? 0,
      lastErrorCode: existingDraft?.lastErrorCode,
      lastErrorMessage,
      localBlobKeys: activeAttachments
        .map((a) => a.localBlobKey)
        .filter((k): k is string => Boolean(k)),
      payload: {
        submissionMode,
        exceptionCategory: submissionMode === "EVIDENCE_EXCEPTION" ? exceptionCategory : undefined,
        reason: reason.trim(),
        branchCommitmentConfirmed: isMissingBothException ? branchCommitmentConfirmed : false,
        attachments: activeAttachments,
      },
      updatedAt: new Date().toISOString(),
    };
  };

  // Auto-persist offline draft while composing offline or updating an existing saved draft (B06)
  useEffect(() => {
    if (isImmutable || isPeriodLocked) return;
    const hasMeaningfulContent =
      Boolean(reason.trim()) ||
      attachments.length > 0 ||
      Boolean(exceptionCategory) ||
      Boolean(existingDraft);
    if (!hasMeaningfulContent) return;
    if (!isCurrentlyOffline && !existingDraft) return;

    const record = buildDraftRecord("WAITING_TO_SEND", existingDraft?.lastErrorMessage);
    void offlineDraftStore.saveDraft(record);
  }, [
    draftKey,
    resolvedTicketId,
    submissionMode,
    exceptionCategory,
    reason,
    attachments,
    branchCommitmentConfirmed,
    isCurrentlyOffline,
    isImmutable,
    isPeriodLocked,
  ]);

  const liveValidation = validateExplanationSubmission({
    ticketType,
    ticketId: resolvedTicketId,
    employeeId,
    submissionMode,
    exceptionCategory,
    reason,
    attachments: submissionMode === "EVIDENCE_EXCEPTION" ? attachments : [],
    isImmutable,
    isPeriodLocked,
    branchCommitmentConfirmed: isMissingBothException ? branchCommitmentConfirmed : true,
    isOfflineDraftSave: isCurrentlyOffline,
  });

  const handleEnsureBeforeUpload = async (): Promise<string | null> => {
    if (resolvedTicketId) return resolvedTicketId;
    if (!onEnsureTicketBeforeUpload) return null;
    const ensuredId = await onEnsureTicketBeforeUpload();
    if (ensuredId) {
      setResolvedTicketId(ensuredId);
    }
    return ensuredId;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isImmutable) return;
    setFormError(null);

    const check = validateExplanationSubmission({
      ticketType,
      ticketId: resolvedTicketId,
      employeeId,
      submissionMode,
      exceptionCategory,
      reason,
      attachments: submissionMode === "EVIDENCE_EXCEPTION" ? attachments : [],
      isImmutable,
      isPeriodLocked,
      branchCommitmentConfirmed: isMissingBothException ? branchCommitmentConfirmed : true,
      isOfflineDraftSave: isCurrentlyOffline,
    });

    if (!check.valid) {
      setFormError(check.errorMessage || "Vui lòng kiểm tra lại thông tin giải trình.");
      return;
    }

    // B06: If offline at submit time, persist full OfflineDraftRecord (BOUND or PROVISIONAL_UNBOUND)
    if (isCurrentlyOffline) {
      const record = buildDraftRecord(
        "WAITING_TO_SEND",
        "Đang ngoại tuyến — đã lưu nháp để gửi lại khi có mạng."
      );
      await offlineDraftStore.saveDraft(record);
      setExistingDraft(record);
      setFormError(
        "Đang mất kết nối mạng. Bản nháp giải trình (kèm tệp và lựa chọn hiện tại) đã được lưu ở trạng thái WAITING_TO_SEND."
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await onSubmit({
        ticketId: resolvedTicketId,
        submissionMode,
        exceptionCategory: submissionMode === "EVIDENCE_EXCEPTION" ? exceptionCategory : undefined,
        reason: reason.trim(),
        attachments: submissionMode === "EVIDENCE_EXCEPTION" ? attachments : [],
        idempotencyKey,
        ensureIdempotencyKey,
        branchCommitmentConfirmed: isMissingBothException ? branchCommitmentConfirmed : false,
        draftKey,
      });

      if (!res.ok) {
        setFormError(res.message || "Không thể gửi giải trình. Vui lòng thử lại.");
        if (res.savedAsOfflineDraft) {
          const record = buildDraftRecord("WAITING_TO_SEND", res.message);
          await offlineDraftStore.saveDraft(record);
          setExistingDraft(record);
        }
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRetryExistingDraft = async () => {
    if (!existingDraft || !onRetryDraft) return;
    setIsRetrying(true);
    setFormError(null);
    try {
      const res = await onRetryDraft(existingDraft.draftKey);
      if (!res.ok) {
        setFormError(res.message || "Gửi lại bản nháp thất bại.");
        const reloaded = await offlineDraftStore.getDraft(existingDraft.draftKey);
        setExistingDraft(reloaded);
      } else {
        setExistingDraft(null);
      }
    } finally {
      setIsRetrying(false);
    }
  };

  const handleDiscardDraft = async () => {
    if (!existingDraft) return;
    await offlineDraftStore.deleteDraftWithBlobs(existingDraft.draftKey);
    setExistingDraft(null);
    setReason("");
    setAttachments([]);
    setBranchCommitmentConfirmed(false);
  };

  const resolvedSubmitLabel =
    submitLabel ||
    (isCurrentlyOffline
      ? "Lưu bản nháp chờ gửi"
      : submissionMode === "EVIDENCE_EXCEPTION"
      ? "Gửi yêu cầu xét công ngoại lệ"
      : "Gửi giải trình");

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Offline Draft Recovery Banner */}
      {existingDraft && (
        <OfflineDraftBanner
          draft={existingDraft}
          isRetrying={isRetrying}
          onRetry={handleRetryExistingDraft}
          onDiscard={handleDiscardDraft}
        />
      )}

      {/* Read-only Provenance-Safe Raw Actual Context (NO manual time inputs per OB-02) */}
      <RawActualContextCard
        shiftName={shiftName}
        scheduledTimeStr={scheduledTimeStr}
        branchName={branchName}
        workDateLabel={workDateLabel}
        rawAttendanceFacts={rawAttendanceFacts}
        missingDirection={missingDirection}
        legacyActualTimeNote={legacyActualTimeNote}
      />

      {/* Submission Mode Selector (REASON_ONLY default vs EVIDENCE_EXCEPTION) */}
      <SubmissionModeSelector
        value={submissionMode}
        onChange={(nextMode) => {
          setSubmissionMode(nextMode);
          setFormError(null);
          if (nextMode === "REASON_ONLY") {
            setBranchCommitmentConfirmed(false);
          }
        }}
        isMissingTicket={isMissingTicket}
        disabled={isSubmitting || isImmutable || isPeriodLocked}
      />

      {/* Exception Category (only when EVIDENCE_EXCEPTION) */}
      {submissionMode === "EVIDENCE_EXCEPTION" && (
        <ExceptionCategorySelect
          variant="ATTENDANCE"
          value={exceptionCategory}
          onChange={(val) => {
            setExceptionCategory(val);
            setFormError(null);
          }}
          disabled={isSubmitting || isImmutable || isPeriodLocked}
        />
      )}

      {/* Reason Textarea (Controlled) */}
      <div className="space-y-1.5">
        <label className="block text-xs font-bold text-slate-800 uppercase tracking-wide">
          Lý do giải trình <span className="text-red-500">*</span>
        </label>
        <textarea
          rows={3}
          value={reason}
          disabled={isSubmitting || isImmutable || isPeriodLocked}
          onChange={(e) => {
            setReason(e.target.value);
            setFormError(null);
          }}
          placeholder={
            submissionMode === "EVIDENCE_EXCEPTION"
              ? "Mô tả chi tiết sự cố khách quan và ngữ cảnh kèm bằng chứng..."
              : "Nhập lý do giải trình rõ ràng..."
          }
          className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-900 focus:outline-none focus:border-[#558BAD] transition-all placeholder:text-slate-400 resize-none"
        />
      </div>

      {/* Evidence Uploader (only when EVIDENCE_EXCEPTION) */}
      {submissionMode === "EVIDENCE_EXCEPTION" && (
        <EvidenceUploader
          ticketId={resolvedTicketId}
          draftKey={draftKey}
          employeeId={employeeId}
          attachments={attachments}
          onChange={(next) => {
            setAttachments(next);
            setFormError(null);
          }}
          disabled={isSubmitting || isImmutable || isPeriodLocked}
          isOffline={isCurrentlyOffline}
          onEnsureTicketBeforeUpload={handleEnsureBeforeUpload}
        />
      )}

      {/* C01 + OB-08: Explicit Branch Commitment Confirmation for missing_both EVIDENCE_EXCEPTION */}
      {isMissingBothException && (
        <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl space-y-2">
          <div className="flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-[11px] text-amber-950 leading-relaxed">
              <p className="font-bold">Xác nhận cam kết hướng xử lý (Missing Both)</p>
              <p className="mt-0.5">
                Khi gửi <strong>Yêu cầu xét công ngoại lệ</strong>, phiếu này sẽ chuyển sang hướng
                chờ Quản lý xét bổ sung công và{" "}
                <strong>có thể khóa nhánh Tạo nghỉ phép đột xuất (Backdated Leave)</strong> theo
                quy tắc loại trừ lẫn nhau. Việc chỉ đính kèm tệp nháp chưa khóa nhánh cho đến khi
                bạn xác nhận và gửi thành công.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isSubmitting || isImmutable || isPeriodLocked}
            onClick={() => {
              setBranchCommitmentConfirmed((prev) => !prev);
              setFormError(null);
            }}
            className="w-full flex items-start gap-2 p-2 bg-white border border-amber-200 rounded-lg text-left hover:bg-amber-50/40 transition-colors"
          >
            {branchCommitmentConfirmed ? (
              <CheckSquare className="w-4 h-4 text-[#558BAD] shrink-0 mt-0.5" />
            ) : (
              <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
            )}
            <span className="text-[11px] font-bold text-slate-800 leading-snug">
              Tôi đã hiểu và xác nhận cam kết gửi theo hướng Yêu cầu xét công ngoại lệ (chờ Quản lý
              duyệt, chưa tự động cộng giờ công).
            </span>
          </button>
        </div>
      )}

      {/* Inline Error */}
      {formError && (
        <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700 font-semibold flex items-start gap-1.5">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{formError}</span>
        </div>
      )}

      {/* Footer Actions */}
      <div className="flex gap-2.5 pt-1">
        {onCancel && (
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onCancel}
            className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs uppercase tracking-wider transition-colors"
          >
            {cancelLabel}
          </button>
        )}
        <button
          type="submit"
          disabled={isSubmitting || !liveValidation.valid}
          className={cn(
            "flex-[2] py-3 font-bold rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-sm",
            !liveValidation.valid || isSubmitting
              ? "bg-slate-200 text-slate-400 cursor-not-allowed"
              : isCurrentlyOffline
              ? "bg-amber-600 hover:bg-amber-700 text-white"
              : "bg-[#558BAD] hover:bg-[#446E8A] text-white active:scale-[0.98]"
          )}
        >
          {isCurrentlyOffline ? <WifiOff className="w-4 h-4" /> : <Send className="w-4 h-4" />}
          <span>{isSubmitting ? "Đang gửi..." : resolvedSubmitLabel}</span>
        </button>
      </div>
    </form>
  );
}
