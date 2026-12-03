import React, { useEffect, useState } from "react";
import {
  MapPin,
  AlertTriangle,
  AlertCircle,
  RefreshCw,
  Send,
  ArrowRight,
  Building2,
  CheckCircle2,
  WifiOff,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  EvidenceAttachment,
  OfflineDraftRecord,
  TravelBoundaryDescriptor,
  TravelEligibilityModel,
  TravelIncidentCategory,
} from "@/types/attendanceEvidence";
import {
  buildTravelDraftKey,
  computeTravelSummaryRows,
  resolveEffectiveTravelWindow,
  validateTravelClaim,
} from "@/lib/evidenceValidation";
import {
  EMPLOYEE_COPY,
  formatEmployeeFriendlyMessage,
} from "@/lib/attendancePresentationLabels";
import { offlineDraftStore } from "@/services/offlineDraftStore";
import ExceptionCategorySelect from "@/components/attendance-evidence/ExceptionCategorySelect";
import EvidenceUploader from "@/components/attendance-evidence/EvidenceUploader";
import TravelComponentSummary from "@/components/attendance-evidence/TravelComponentSummary";
import OfflineDraftBanner from "@/components/attendance-evidence/OfflineDraftBanner";
import { FinalSubmissionConfirmSheet } from "@/components/attendance-evidence/FinalSubmissionConfirmSheet";

export interface TravelClaimSubmitPayload {
  ticketId: string | null;
  travelSegmentId: string;
  dispatchGroupId?: string;
  segmentDirection: TravelEligibilityModel["segmentDirection"];
  claimedTravelMinutes: number;
  hasIncident: boolean;
  incidentCategory?: TravelIncidentCategory;
  claimedExceptionMinutes: number;
  incidentReason?: string;
  incidentAttachments: EvidenceAttachment[];
  idempotencyKey: string;
  ensureIdempotencyKey: string;
  draftKey: string;
}

interface TravelClaimExceptionFormProps {
  ticketId: string | null;
  employeeId: string;
  eligibility: TravelEligibilityModel;
  initialClaimMinutes?: number;
  isImmutable?: boolean;
  onEnsureTicketBeforeUpload?: () => Promise<string | null>;
  onRevalidateEligibility?: () => Promise<void>;
  onSubmit: (payload: TravelClaimSubmitPayload) => Promise<{
    ok: boolean;
    savedAsOfflineDraft?: boolean;
    message?: string;
  }>;
  onRetryDraft?: (draftKey: string) => Promise<{ ok: boolean; message?: string }>;
  onCancel?: () => void;
}

function renderBoundaryValue(boundary: TravelBoundaryDescriptor) {
  const tzLabel =
    boundary.displayTimeZone === "Asia/Ho_Chi_Minh"
      ? "GMT+7"
      : boundary.displayTimeZone;
  if (boundary.provenance === "RAW_ACTUAL_BOUNDARY" && boundary.rawActualTime) {
    return (
      <div className="text-right">
        <span className="font-mono font-bold text-slate-900">
          {boundary.rawActualTime}
        </span>
        {boundary.rawActualDate && (
          <span className="ml-1 text-[10px] font-medium text-slate-600">
            ({boundary.rawActualDate})
          </span>
        )}
        <span className="block text-[9px] font-bold text-emerald-700">
          Giờ chấm công thực tế{tzLabel ? ` · ${tzLabel}` : ""}
        </span>
      </div>
    );
  }
  if (
    boundary.provenance === "REGULARIZED_BOUNDARY" &&
    boundary.regularizedTime
  ) {
    return (
      <div className="text-right">
        <span className="font-mono font-bold text-indigo-700">
          {boundary.regularizedTime}
        </span>
        {boundary.regularizedDate && (
          <span className="ml-1 text-[10px] font-medium text-indigo-600">
            ({boundary.regularizedDate})
          </span>
        )}
        <span className="block text-[9px] font-bold text-indigo-600">
          Đã duyệt bổ sung · Giờ thực tế: Chưa ghi nhận
        </span>
      </div>
    );
  }
  if (boundary.provenance === "INVALID_BOUNDARY") {
    return (
      <div className="text-right">
        <span className="text-[11px] font-bold text-red-600">
          Không hợp lệ / Đã từ chối
        </span>
      </div>
    );
  }
  return (
    <div className="text-right">
      <span className="text-[11px] font-bold text-amber-700">
        Chưa ghi nhận (Thiếu mốc)
      </span>
      {boundary.systemClosedAt && (
        <span className="block text-[9px] text-amber-700">
          Tự đóng ca: {boundary.systemClosedAt} (không phải giờ thực tế)
        </span>
      )}
    </div>
  );
}

/**
 * Travel Normal + Incident Exception Claim Form (T06, B04, B09, G01, HH-780 Q04/Q05/Q08/Q09).
 * - Supports both Mid-shift (A -> B) and Sandwich Return (B -> A).
 * - Displays Cost Center = Destination Branch.
 * - No hardcoded max={60}, no fabricated "15:03" or 39 fallbacks.
 * - Integrates shared FinalSubmissionConfirmSheet before final submission (Q08).
 */
export default function TravelClaimExceptionForm({
  ticketId,
  employeeId,
  eligibility,
  initialClaimMinutes,
  isImmutable = false,
  onEnsureTicketBeforeUpload,
  onRevalidateEligibility,
  onSubmit,
  onRetryDraft,
  onCancel,
}: TravelClaimExceptionFormProps) {
  const { windowAuthority, effectiveWindowMinutes } =
    resolveEffectiveTravelWindow(eligibility);

  const [resolvedTicketId, setResolvedTicketId] = useState<string | null>(
    ticketId
  );
  const [claimedTravelMinutes, setClaimedTravelMinutes] = useState<number>(
    () => {
      if (typeof initialClaimMinutes === "number" && initialClaimMinutes >= 0) {
        return initialClaimMinutes;
      }
      return effectiveWindowMinutes ?? 0;
    }
  );
  const [hasIncident, setHasIncident] = useState(false);
  const [incidentCategory, setIncidentCategory] = useState<
    TravelIncidentCategory | undefined
  >(undefined);
  const [claimedExceptionMinutes, setClaimedExceptionMinutes] =
    useState<number>(0);
  const [incidentReason, setIncidentReason] = useState("");
  const [incidentAttachments, setIncidentAttachments] = useState<
    EvidenceAttachment[]
  >([]);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [isRevalidating, setIsRevalidating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [existingDraft, setExistingDraft] = useState<OfflineDraftRecord | null>(
    null
  );
  const [idempotencyKey, setIdempotencyKey] = useState(
    () => `idem-trv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const [ensureIdempotencyKey, setEnsureIdempotencyKey] = useState(
    () =>
      `idem-ensure-trv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  useEffect(() => {
    setResolvedTicketId(ticketId);
  }, [ticketId]);

  const draftKey = buildTravelDraftKey(
    employeeId,
    eligibility.segmentId,
    resolvedTicketId
  );

  useEffect(() => {
    if (
      initialClaimMinutes === undefined &&
      effectiveWindowMinutes !== null &&
      claimedTravelMinutes === 0 &&
      !existingDraft
    ) {
      setClaimedTravelMinutes(effectiveWindowMinutes);
    }
  }, [effectiveWindowMinutes, initialClaimMinutes]);

  // Restore any existing offline travel draft on mount
  useEffect(() => {
    let active = true;
    offlineDraftStore.getDraft(draftKey).then(async (draft) => {
      if (!active || !draft) return;
      setExistingDraft(draft);
      if (typeof draft.payload.claimedTravelMinutes === "number") {
        setClaimedTravelMinutes(draft.payload.claimedTravelMinutes);
      }
      if (draft.payload.hasIncident !== undefined) {
        setHasIncident(Boolean(draft.payload.hasIncident));
      }
      if (draft.payload.incidentCategory) {
        setIncidentCategory(draft.payload.incidentCategory);
      }
      if (typeof draft.payload.claimedExceptionMinutes === "number") {
        setClaimedExceptionMinutes(draft.payload.claimedExceptionMinutes);
      }
      if (draft.payload.incidentReason) {
        setIncidentReason(draft.payload.incidentReason);
      }
      if (draft.payload.attachments) {
        const hydrated = await Promise.all(
          draft.payload.attachments.map(async (att) => {
            if (att.localBlobKey && !att.previewUrl) {
              const stored = await offlineDraftStore.getBlob(att.localBlobKey);
              if (stored?.blob instanceof Blob && stored.blob.size > 0) {
                return { ...att, previewUrl: URL.createObjectURL(stored.blob) };
              }
            }
            return att;
          })
        );
        if (active) setIncidentAttachments(hydrated);
      }
      if (draft.idempotencyKey) setIdempotencyKey(draft.idempotencyKey);
      if (draft.ensureIdempotencyKey)
        setEnsureIdempotencyKey(draft.ensureIdempotencyKey);
      if (draft.ticketId) setResolvedTicketId(draft.ticketId);
    });
    return () => {
      active = false;
    };
  }, [draftKey]);

  const summary = computeTravelSummaryRows(
    effectiveWindowMinutes,
    claimedTravelMinutes,
    hasIncident,
    claimedExceptionMinutes
  );

  const isCurrentlyOffline =
    typeof navigator !== "undefined" && navigator.onLine === false;

  const buildTravelDraftRecord = (
    status: OfflineDraftRecord["status"] = "WAITING_TO_SEND",
    lastErrorMessage?: string
  ): OfflineDraftRecord => {
    const activeAttachments = hasIncident ? incidentAttachments : [];
    return {
      draftKey,
      bindingState: resolvedTicketId ? "BOUND_TO_TICKET" : "PROVISIONAL_UNBOUND",
      draftType: "TRAVEL_CLAIM",
      ticketId: resolvedTicketId,
      employeeId,
      idempotencyKey,
      ensureIdempotencyKey: !resolvedTicketId ? ensureIdempotencyKey : undefined,
      travelContext: !resolvedTicketId
        ? {
            employeeId,
            travelSegmentId: eligibility.segmentId,
            dispatchGroupId: eligibility.dispatchGroupId,
            segmentDirection: eligibility.segmentDirection,
            sourceBranchId: eligibility.sourceBranchId,
            sourceBranchName: eligibility.sourceBranchName,
            destinationBranchId: eligibility.destinationBranchId,
            destinationBranchName: eligibility.destinationBranchName,
            destinationShift: eligibility.destinationShift ?? null,
            eligibilitySnapshot: eligibility,
          }
        : undefined,
      status,
      retryCount: existingDraft?.retryCount ?? 0,
      lastErrorCode: existingDraft?.lastErrorCode,
      lastErrorMessage,
      localBlobKeys: activeAttachments
        .map((a) => a.localBlobKey)
        .filter((k): k is string => Boolean(k)),
      payload: {
        attachments: activeAttachments,
        travelSegmentId: eligibility.segmentId,
        dispatchGroupId: eligibility.dispatchGroupId,
        segmentDirection: eligibility.segmentDirection,
        claimedTravelMinutes,
        hasIncident,
        incidentCategory: hasIncident ? incidentCategory : undefined,
        claimedExceptionMinutes: hasIncident ? claimedExceptionMinutes : 0,
        incidentReason: hasIncident ? incidentReason.trim() : undefined,
      },
      updatedAt: new Date().toISOString(),
    };
  };

  // Auto-persist offline travel draft while offline or editing an existing draft (B06)
  useEffect(() => {
    if (isImmutable) return;
    if (!isCurrentlyOffline && !existingDraft) return;
    const record = buildTravelDraftRecord(
      "WAITING_TO_SEND",
      existingDraft?.lastErrorMessage
    );
    void offlineDraftStore.saveDraftWithDurability(record).then((res) => {
      if (res.outcome === "SAVE_FAILED") {
        setFormError(
          res.errorMessage || EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE
        );
      } else if (res.record) {
        setExistingDraft(res.record);
      }
    });
  }, [
    draftKey,
    resolvedTicketId,
    claimedTravelMinutes,
    hasIncident,
    incidentCategory,
    claimedExceptionMinutes,
    incidentReason,
    incidentAttachments,
    isCurrentlyOffline,
    isImmutable,
  ]);

  const validation = validateTravelClaim({
    eligibility,
    ticketId: resolvedTicketId,
    employeeId,
    claimedTravelMinutes,
    hasIncident,
    incidentCategory,
    claimedExceptionMinutes,
    incidentReason,
    incidentAttachments,
    isImmutable,
    isOfflineDraftSave: isCurrentlyOffline,
  });

  const isReady =
    eligibility.eligibilityState === "READY_FOR_TRAVEL_RECONCILIATION";
  const directionLabel =
    eligibility.segmentDirection === "A_TO_B"
      ? "Chiều đi điều động (A → B)"
      : "Chiều quay lại kẹp ca (B → A)";

  const handleEnsureBeforeUpload = async (): Promise<string | null> => {
    if (resolvedTicketId) return resolvedTicketId;
    if (!onEnsureTicketBeforeUpload) return null;
    const ensuredId = await onEnsureTicketBeforeUpload();
    if (ensuredId) {
      setResolvedTicketId(ensuredId);
    }
    return ensuredId;
  };

  const handleRefreshEligibility = async () => {
    if (!onRevalidateEligibility) return;
    setIsRevalidating(true);
    setFormError(null);
    try {
      await onRevalidateEligibility();
    } finally {
      setIsRevalidating(false);
    }
  };

  const handleRetryExistingDraft = async () => {
    if (!existingDraft || !onRetryDraft) return;
    setIsRetrying(true);
    setFormError(null);
    try {
      const res = await onRetryDraft(existingDraft.draftKey);
      if (!res.ok) {
        setFormError(
          formatEmployeeFriendlyMessage(
            res.message || "Gửi lại bản nháp di chuyển thất bại."
          )
        );
        const reloaded = await offlineDraftStore.getDraft(
          existingDraft.draftKey
        );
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
    setHasIncident(false);
    setClaimedExceptionMinutes(0);
    setIncidentReason("");
    setIncidentAttachments([]);
  };

  const handlePrepareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !isReady) return;
    setFormError(null);

    if (!validation.valid) {
      setFormError(
        formatEmployeeFriendlyMessage(
          validation.errorMessage,
          validation.errorCode
        )
      );
      return;
    }

    if (isCurrentlyOffline) {
      const record = buildTravelDraftRecord(
        "WAITING_TO_SEND",
        "Đang mất kết nối mạng — bản nháp di chuyển đang chờ gửi khi có mạng."
      );
      const saveRes = await offlineDraftStore.saveDraftWithDurability(record);
      if (saveRes.outcome === "SAVE_FAILED" || !saveRes.record) {
        setFormError(
          saveRes.errorMessage || EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE
        );
        return;
      }
      setExistingDraft(saveRes.record);
      setFormError(
        saveRes.outcome === "MEMORY_ONLY"
          ? `${EMPLOYEE_COPY.DRAFT_MEMORY_ONLY_NOTICE} Nội dung này chưa được gửi lên hệ thống.`
          : EMPLOYEE_COPY.DRAFT_DURABLE_SAVED_NOTICE
      );
      return;
    }

    setIsConfirmOpen(true);
  };

  const handleConfirmedSubmit = async () => {
    if (isSubmitting || !isReady) return;
    setIsSubmitting(true);
    setFormError(null);

    try {
      const res = await onSubmit({
        ticketId: resolvedTicketId,
        travelSegmentId: eligibility.segmentId,
        dispatchGroupId: eligibility.dispatchGroupId,
        segmentDirection: eligibility.segmentDirection,
        claimedTravelMinutes,
        hasIncident,
        incidentCategory: hasIncident ? incidentCategory : undefined,
        claimedExceptionMinutes: hasIncident ? claimedExceptionMinutes : 0,
        incidentReason: hasIncident ? incidentReason.trim() : undefined,
        incidentAttachments: hasIncident ? incidentAttachments : [],
        idempotencyKey,
        ensureIdempotencyKey,
        draftKey,
      });
      setIsConfirmOpen(false);
      if (!res.ok) {
        setFormError(
          formatEmployeeFriendlyMessage(
            res.message || "Không thể gửi khai báo di chuyển."
          )
        );
        if (res.savedAsOfflineDraft) {
          const record = buildTravelDraftRecord("WAITING_TO_SEND", res.message);
          const saveRes = await offlineDraftStore.saveDraftWithDurability(record);
          if (saveRes.outcome === "SAVE_FAILED" || !saveRes.record) {
            setFormError(
              saveRes.errorMessage || EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE
            );
          } else {
            setExistingDraft(saveRes.record);
          }
        }
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <form onSubmit={handlePrepareSubmit} className="space-y-4 text-xs">
        {existingDraft && (
          <OfflineDraftBanner
            draft={existingDraft}
            isRetrying={isRetrying}
            onRetry={handleRetryExistingDraft}
            onDiscard={handleDiscardDraft}
          />
        )}
        {/* Route & Cost Center Card */}
        <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#558BAD] bg-[#F0F6FA] px-2 py-0.5 rounded border border-[#558BAD]/20">
              {directionLabel}
            </span>
            {onRevalidateEligibility && (
              <button
                type="button"
                disabled={isRevalidating}
                onClick={handleRefreshEligibility}
                className="inline-flex items-center gap-1 text-[10px] font-bold text-[#558BAD] hover:underline"
              >
                <RefreshCw
                  className={`w-3 h-3 ${isRevalidating ? "animate-spin" : ""}`}
                />
                Kiểm tra lại điều kiện
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="truncate">{eligibility.sourceBranchName}</span>
            <ArrowRight className="w-3.5 h-3.5 text-[#558BAD] shrink-0" />
            <span className="truncate text-[#558BAD]">
              {eligibility.destinationBranchName}
            </span>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-200/70">
            <span className="text-slate-500 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-[#558BAD]" />
              {EMPLOYEE_COPY.COST_CENTER_LABEL}:
            </span>
            <span className="font-bold text-slate-900">
              {eligibility.costCenterBranchName}
            </span>
          </div>

          {/* Boundary Provenance Display (B04 + B09) */}
          <div className="pt-2 border-t border-slate-200/70 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <span className="text-slate-500 font-medium">
                Giờ ra chi nhánh đi ({eligibility.sourceBranchName}):
              </span>
              {renderBoundaryValue(eligibility.sourceBoundary)}
            </div>
            <div className="flex items-start justify-between gap-2">
              <span className="text-slate-500 font-medium">
                Giờ vào chi nhánh đến ({eligibility.destinationBranchName}):
              </span>
              {renderBoundaryValue(eligibility.destinationBoundary)}
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-200/70">
              <span className="font-bold text-slate-700">
                {windowAuthority === "BACKEND_AUTHORIZED_REGULARIZED"
                  ? "Khung di chuyển được hệ thống cấp (đã duyệt bổ sung):"
                  : "Thời gian di chuyển tối đa giữa 2 ca:"}
              </span>
              <span className="font-mono font-extrabold text-sm text-[#558BAD]">
                {effectiveWindowMinutes !== null
                  ? `${effectiveWindowMinutes} phút`
                  : "Chưa xác định"}
              </span>
            </div>
          </div>
        </div>

        {/* G01 Revalidation Notice when recovered after Controlled Correction */}
        {eligibility.revalidatedFromControlledCorrection && isReady && (
          <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-900 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              Điều kiện di chuyển đã được hệ thống cập nhật sau khi mốc chấm công được điều chỉnh hợp lệ (lần cập nhật #{eligibility.evaluationRevision}). Dữ liệu giờ chấm công thực tế gốc vẫn được lưu nguyên vẹn.
            </span>
          </div>
        )}

        {/* B09: AWAITING_BOUNDARY_REGULARIZATION */}
        {eligibility.eligibilityState ===
          "AWAITING_BOUNDARY_REGULARIZATION" && (
          <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 space-y-1.5">
            <div className="flex items-start gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>Đang chờ bổ sung mốc chấm công bị thiếu</span>
            </div>
            <p className="text-[11px] leading-relaxed">
              Khai báo di chuyển tạm khóa cho đến khi phiếu thiếu giờ vào/giờ ra liên quan được Quản lý duyệt bổ sung hợp lệ. Hệ thống không tự tạo mốc giờ thay thế.
            </p>
          </div>
        )}

        {/* G01: NOT_ELIGIBLE (Reversible via Backend Revalidation) */}
        {eligibility.eligibilityState === "NOT_ELIGIBLE" && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-red-900 space-y-1.5">
            <div className="flex items-start gap-2 font-bold">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>Chặng di chuyển hiện chưa đủ điều kiện xét</span>
            </div>
            <p className="text-[11px] leading-relaxed">
              {eligibility.blockingMessage
                ? formatEmployeeFriendlyMessage(eligibility.blockingMessage)
                : "Mốc chấm công bị thiếu hiện chưa được duyệt bổ sung. Nếu sau này có quyết định điều chỉnh lại, bạn hãy bấm Kiểm tra lại điều kiện để đồng bộ trạng thái mới."}
            </p>
          </div>
        )}

        {/* Normal Travel Input (Only active when READY_FOR_TRAVEL_RECONCILIATION) */}
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-800 uppercase tracking-wide">
            {EMPLOYEE_COPY.NORMAL_TRAVEL_LABEL} (phút){" "}
            <span className="text-red-500">*</span>
          </label>
          <div className="relative">
            <input
              type="number"
              min={0}
              max={effectiveWindowMinutes ?? undefined}
              disabled={!isReady || isSubmitting || isImmutable}
              value={claimedTravelMinutes}
              onChange={(e) => {
                const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                setClaimedTravelMinutes(val);
                setFormError(null);
              }}
              className={cn(
                "w-full bg-slate-50 border rounded-xl py-3 px-4 text-base font-bold font-mono focus:outline-none transition-all",
                summary.isOverclaimed
                  ? "border-red-500 text-red-700 bg-red-50/40"
                  : "border-slate-200 text-slate-900 focus:border-[#558BAD]",
                (!isReady || isImmutable) && "opacity-60 cursor-not-allowed"
              )}
            />
            <span className="absolute right-4 top-3.5 text-xs font-bold text-slate-400">
              phút
            </span>
          </div>
        </div>

        {/* Incident Exception Toggle YES/NO (D07) */}
        <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-slate-900">
                Có phát sinh sự cố trong quá trình di chuyển?
              </p>
              <p className="text-[10px] text-slate-500">
                Chọn Có để khai báo thêm phần ngoại lệ sự cố (bắt buộc bằng chứng)
              </p>
            </div>
            <div className="flex rounded-lg border border-slate-200 overflow-hidden shrink-0">
              <button
                type="button"
                disabled={!isReady || isSubmitting || isImmutable}
                onClick={() => {
                  setHasIncident(false);
                  setClaimedExceptionMinutes(0);
                  setFormError(null);
                }}
                className={cn(
                  "px-3 py-1.5 text-[11px] font-bold transition-colors",
                  !hasIncident
                    ? "bg-[#558BAD] text-white"
                    : "bg-white text-slate-600"
                )}
              >
                Không
              </button>
              <button
                type="button"
                disabled={!isReady || isSubmitting || isImmutable}
                onClick={() => {
                  setHasIncident(true);
                  setFormError(null);
                }}
                className={cn(
                  "px-3 py-1.5 text-[11px] font-bold transition-colors",
                  hasIncident
                    ? "bg-amber-600 text-white"
                    : "bg-white text-slate-600"
                )}
              >
                Có
              </button>
            </div>
          </div>

          {hasIncident && (
            <div className="pt-2.5 border-t border-slate-100 space-y-3">
              <ExceptionCategorySelect
                variant="TRAVEL_INCIDENT"
                value={incidentCategory}
                onChange={(val) => {
                  setIncidentCategory(val);
                  setFormError(null);
                }}
                disabled={!isReady || isSubmitting || isImmutable}
              />

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-800 uppercase tracking-wide">
                  {EMPLOYEE_COPY.INCIDENT_EXCEPTION_LABEL} (phút){" "}
                  <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="number"
                    min={0}
                    max={effectiveWindowMinutes ?? undefined}
                    disabled={!isReady || isSubmitting || isImmutable}
                    value={claimedExceptionMinutes}
                    onChange={(e) => {
                      const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                      setClaimedExceptionMinutes(val);
                      setFormError(null);
                    }}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl py-2.5 px-3.5 text-sm font-bold font-mono focus:outline-none focus:border-[#558BAD]"
                  />
                  <span className="absolute right-3.5 top-2.5 text-xs font-bold text-slate-400">
                    phút
                  </span>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-bold text-slate-800 uppercase tracking-wide">
                  Mô tả sự cố di chuyển <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={2}
                  disabled={!isReady || isSubmitting || isImmutable}
                  value={incidentReason}
                  onChange={(e) => {
                    setIncidentReason(e.target.value);
                    setFormError(null);
                  }}
                  placeholder="VD: Xe bị thủng lốp trên đường Nguyễn Trãi, phải dắt bộ vào tiệm vá..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs focus:outline-none focus:border-[#558BAD] resize-none"
                />
              </div>

              <EvidenceUploader
                ticketId={resolvedTicketId}
                draftKey={draftKey}
                employeeId={employeeId}
                attachments={incidentAttachments}
                onChange={(next) => {
                  setIncidentAttachments(next);
                  setFormError(null);
                }}
                disabled={!isReady || isSubmitting || isImmutable}
                isOffline={isCurrentlyOffline}
                onEnsureTicketBeforeUpload={handleEnsureBeforeUpload}
                label="Bằng chứng sự cố di chuyển"
              />
            </div>
          )}
        </div>

        {/* 4-Row Travel Component Summary */}
        <TravelComponentSummary
          summary={summary}
          effectiveWindowMinutes={effectiveWindowMinutes}
          costCenterBranchName={eligibility.costCenterBranchName}
        />

        {/* Validation / Submission Error */}
        {(formError ||
          (!validation.valid && isReady && summary.isOverclaimed)) && (
          <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700 font-semibold flex items-start gap-1.5">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>
              {formError ||
                formatEmployeeFriendlyMessage(
                  validation.errorMessage,
                  validation.errorCode
                )}
            </span>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex gap-2.5 pt-1">
          {onCancel && (
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onCancel}
              className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs uppercase tracking-wider"
            >
              Đóng
            </button>
          )}
          <button
            type="submit"
            disabled={!isReady || isSubmitting || !validation.valid}
            className={cn(
              "flex-[2] py-3 font-bold rounded-xl text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shadow-sm",
              !isReady || isSubmitting || !validation.valid
                ? "bg-slate-200 text-slate-400 cursor-not-allowed"
                : isCurrentlyOffline
                ? "bg-amber-600 hover:bg-amber-700 text-white"
                : "bg-[#558BAD] hover:bg-[#446E8A] text-white active:scale-[0.98]"
            )}
          >
            {isCurrentlyOffline ? (
              <WifiOff className="w-4 h-4" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>
              {isSubmitting
                ? "Đang gửi..."
                : isCurrentlyOffline
                ? "Lưu bản nháp chờ gửi"
                : "Gửi xác nhận di chuyển"}
            </span>
          </button>
        </div>
      </form>

      {/* Shared Final Submission Confirmation Bottom Sheet (Q08) */}
      <FinalSubmissionConfirmSheet
        isOpen={isConfirmOpen}
        onClose={() => setIsConfirmOpen(false)}
        onConfirm={handleConfirmedSubmit}
        isSubmitting={isSubmitting}
        ticketTitle="Khai báo thời gian di chuyển"
        shiftSummary={`${eligibility.sourceBranchName} → ${eligibility.destinationBranchName} · ${directionLabel}`}
        items={[
          {
            itemId: eligibility.segmentId,
            label: `${EMPLOYEE_COPY.NORMAL_TRAVEL_LABEL}: ${claimedTravelMinutes} phút${
              hasIncident
                ? ` · ${EMPLOYEE_COPY.INCIDENT_EXCEPTION_LABEL}: ${claimedExceptionMinutes} phút`
                : ""
            }`,
            submissionMode: hasIncident ? "EVIDENCE_EXCEPTION" : "REASON_ONLY",
            reason: hasIncident
              ? incidentReason.trim() || "Khai báo sự cố di chuyển"
              : `Đề nghị xét ${claimedTravelMinutes} phút di chuyển thông thường.`,
            evidenceCount: hasIncident ? incidentAttachments.length : 0,
          },
        ]}
        extraSummaryNote={`${EMPLOYEE_COPY.COST_CENTER_LABEL}: ${eligibility.costCenterBranchName}. Tổng đề nghị xét: ${summary.totalRequestedMinutes} phút.`}
      />
    </>
  );
}
