import React, { useEffect, useMemo, useState } from "react";
import {
  Send,
  AlertCircle,
  AlertTriangle,
  ShieldAlert,
  CheckSquare,
  Square,
  WifiOff,
  Lock,
  CopyCheck,
  CheckCircle2,
  RefreshCw,
  Info,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  AttendanceTicketItem,
  EvidenceAttachment,
  ExceptionCategory,
  OfflineDraftItemPayload,
  OfflineDraftRecord,
  OfflineStorageDurability,
  ProvisionalSecurityContext,
  RawAttendanceFacts,
  SubmissionMode,
  TicketItemViolationType,
  TimeDeviationContext,
} from "@/types/attendanceEvidence";
import {
  applyExplanationToUnsubmittedItems,
  buildBoundDraftKey,
  buildProvisionalSecurityDraftKey,
  deriveMultiItemSubmissionProgress,
  type MultiItemDraftState,
  resolveTicketCardinalityModel,
  validateExplanationSubmission,
} from "@/lib/evidenceValidation";
import {
  EMPLOYEE_COPY,
  formatEmployeeFriendlyMessage,
  getEmployeeTicketDisplayTitle,
  getExceptionCategoryEmployeeLabel,
  getSubmissionModeShortBadge,
  getTicketItemTypeLabel,
} from "@/lib/attendancePresentationLabels";
import { offlineDraftStore } from "@/services/offlineDraftStore";
import RawActualContextCard from "@/components/attendance-evidence/RawActualContextCard";
import SubmissionModeSelector from "@/components/attendance-evidence/SubmissionModeSelector";
import ExceptionCategorySelect from "@/components/attendance-evidence/ExceptionCategorySelect";
import EvidenceUploader from "@/components/attendance-evidence/EvidenceUploader";
import OfflineDraftBanner from "@/components/attendance-evidence/OfflineDraftBanner";
import AttachmentPreviewCard from "@/components/attendance-evidence/AttachmentPreviewCard";
import { EvidencePreviewModal } from "@/components/attendance-evidence/EvidencePreviewModal";
import {
  FinalSubmissionConfirmSheet,
  type ConfirmSubmissionItemSummary,
} from "@/components/attendance-evidence/FinalSubmissionConfirmSheet";

export interface TicketExplanationSubmitPayload {
  ticketId: string | null;
  /** Optional itemId when submitting a specific TicketItem in a multi-item ticket (Q03) */
  itemId?: string;
  itemType?: TicketItemViolationType;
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
  ticketTitle?: string;
  employeeId: string;
  shiftName?: string;
  scheduledTimeStr?: string;
  branchName?: string;
  workDateLabel?: string;
  rawAttendanceFacts?: RawAttendanceFacts | null;
  deviationContext?: TimeDeviationContext | null;
  /** Optional list of TicketItems for multi-item tickets (Q02/Q03) */
  ticketItems?: AttendanceTicketItem[];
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
    draftCleanupStatus?: "CLEANED" | "SKIPPED" | "FAILED";
    draftCleanupNotice?: string;
    message?: string;
  }>;
  onRetryDraft?: (draftKey: string) => Promise<{
    ok: boolean;
    partialSuccess?: boolean;
    message?: string;
  }>;
  onCancel?: () => void;
  submitLabel?: string;
  cancelLabel?: string;
}

interface InternalItemEditorState extends MultiItemDraftState {
  itemType?: TicketItemViolationType;
  itemTitle: string;
  deviationContext?: TimeDeviationContext | null;
  isEmbeddedMissingOut?: boolean;
  systemClosureNote?: string | null;
  idempotencyKey: string;
  submittedSnapshot?: AttendanceTicketItem["submittedSnapshot"];
  submitStatus: "IDLE" | "SUBMITTING" | "SUBMITTED" | "FAILED";
  lastSubmitError?: string;
}

function stripTransientBlobPreviewUrl(
  att: EvidenceAttachment
): EvidenceAttachment {
  if (
    att.localBlobKey &&
    att.previewUrl &&
    att.previewUrl.startsWith("blob:")
  ) {
    return { ...att, previewUrl: undefined };
  }
  return att;
}

/**
 * Unified controlled Attendance Explanation Form (T02 + HH-780 Q01–Q09 + R1.1 F01–F06).
 * - NO manual Missing Time inputs or claimedAdjustmentMinutes (OB-02 / Source D).
 * - Supports both single-item tickets (legacy) and multi-item tickets (Q03).
 * - submissionMode belongs to TicketItem, NOT parent Ticket.
 * - Opens shared FinalSubmissionConfirmSheet before invoking final submit (Q08).
 * - Preserves Missing Both explicit branch-commitment confirmation (C01, OB-08).
 * - Supports single-item AND multi-item Offline Draft persistence (F01) with truthful SAVE_FAILED reporting.
 * - Supports sequential multi-item partial submission recovery with derived PARTIALLY_SUBMITTED UI state (F02).
 */
export default function TicketExplanationForm({
  ticketId,
  ticketType,
  ticketTitle,
  employeeId,
  shiftName,
  scheduledTimeStr,
  branchName,
  workDateLabel,
  rawAttendanceFacts,
  deviationContext,
  ticketItems,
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
  // R11-F08: Unified TicketItem cardinality model (LEGACY_SINGLE | ITEMIZED_SINGLE | ITEMIZED_MULTI | ITEMIZED_EMPTY_INVALID)
  const cardinality = useMemo(
    () => resolveTicketCardinalityModel(ticketItems),
    [ticketItems]
  );
  const isMultiItemMode = cardinality.isMultiItemUi;
  const isItemizedSingleMode = cardinality.kind === "ITEMIZED_SINGLE";
  const isEmptyInvalidTicket = cardinality.isEmptyInvalid;
  const singleAuthoritativeItem = cardinality.singleItem;
  const activeSingleItemId = singleAuthoritativeItem?.itemId ?? null;

  const [resolvedTicketId, setResolvedTicketId] = useState<string | null>(ticketId);
  const [submissionMode, setSubmissionMode] = useState<SubmissionMode>(
    () =>
      singleAuthoritativeItem?.submittedSnapshot?.submissionMode ||
      singleAuthoritativeItem?.submissionMode ||
      "REASON_ONLY"
  );
  const [exceptionCategory, setExceptionCategory] = useState<
    ExceptionCategory | undefined
  >(
    () =>
      singleAuthoritativeItem?.submittedSnapshot?.exceptionCategory ||
      singleAuthoritativeItem?.exceptionCategory
  );
  const [reason, setReason] = useState(
    () =>
      singleAuthoritativeItem?.submittedSnapshot?.reason ||
      singleAuthoritativeItem?.reason ||
      ""
  );
  const [attachments, setAttachments] = useState<EvidenceAttachment[]>(
    () =>
      singleAuthoritativeItem?.submittedSnapshot?.attachments ||
      singleAuthoritativeItem?.attachments ||
      []
  );
  const [singleItemLocallyLocked, setSingleItemLocallyLocked] = useState<boolean>(
    () =>
      Boolean(
        singleAuthoritativeItem?.isImmutable ||
          singleAuthoritativeItem?.submissionState === "SUBMITTED"
      )
  );
  const [branchCommitmentConfirmed, setBranchCommitmentConfirmed] =
    useState(false);

  const effectiveSingleImmutable =
    isImmutable ||
    singleItemLocallyLocked ||
    Boolean(
      singleAuthoritativeItem?.isImmutable ||
        singleAuthoritativeItem?.submissionState === "SUBMITTED"
    );

  // Multi-item isolated state per TicketItem (Q03 + F02)
  const [itemEditors, setItemEditors] = useState<InternalItemEditorState[]>(() => {
    if (!ticketItems || ticketItems.length <= 1) return [];
    return ticketItems.map((it, index) => {
      const locked =
        Boolean(it.isImmutable) || it.submissionState === "SUBMITTED";
      return {
        itemId: it.itemId,
        itemType: it.itemType,
        itemTitle:
          it.itemTitle ||
          (it.itemType ? getTicketItemTypeLabel(it.itemType) : `Mục #${index + 1}`),
        deviationContext: it.deviationContext ?? null,
        isEmbeddedMissingOut: it.isEmbeddedMissingOut,
        systemClosureNote: it.systemClosureNote,
        submissionMode:
          it.submittedSnapshot?.submissionMode ||
          it.submissionMode ||
          "REASON_ONLY",
        exceptionCategory:
          it.submittedSnapshot?.exceptionCategory || it.exceptionCategory,
        reason: it.submittedSnapshot?.reason || it.reason || "",
        attachments: it.submittedSnapshot?.attachments || it.attachments || [],
        isImmutable: locked,
        isSubmitted: locked,
        idempotencyKey:
          it.idempotencyKey ||
          `idem-item-${it.itemId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        submittedSnapshot: it.submittedSnapshot,
        submitStatus: locked ? "SUBMITTED" : "IDLE",
        lastSubmitError: undefined,
      };
    });
  });

  const [activeItemId, setActiveItemId] = useState<string | null>(() => {
    if (!ticketItems || ticketItems.length <= 1) return null;
    const firstMutable = ticketItems.find(
      (it) => !it.isImmutable && it.submissionState !== "SUBMITTED"
    );
    return (firstMutable || ticketItems[0]).itemId;
  });

  const [applyFeedback, setApplyFeedback] = useState<string | null>(null);
  const [previewReadOnlyAtt, setPreviewReadOnlyAtt] = useState<{
    att: EvidenceAttachment;
    itemId: string | null;
  } | null>(null);

  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [draftSavedNotice, setDraftSavedNotice] = useState<string | null>(null);
  const [draftDurability, setDraftDurability] =
    useState<OfflineStorageDurability | null>(null);
  const [draftSaveError, setDraftSaveError] = useState<string | null>(null);
  const [cleanupReconciliationNotice, setCleanupReconciliationNotice] =
    useState<string | null>(null);
  const [partialSubmitAttempted, setPartialSubmitAttempted] = useState(false);
  const [draftRestoreDone, setDraftRestoreDone] = useState(false);
  const [existingDraft, setExistingDraft] = useState<OfflineDraftRecord | null>(
    null
  );
  const [idempotencyKey, setIdempotencyKey] = useState<string>(
    () =>
      singleAuthoritativeItem?.idempotencyKey ||
      `idem-exp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const [ensureIdempotencyKey, setEnsureIdempotencyKey] = useState<string>(
    () => `idem-sec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  useEffect(() => {
    setResolvedTicketId(ticketId);
  }, [ticketId]);

  // R11-F08: Sync external updates to 1-item itemized ticket monotonically
  useEffect(() => {
    if (!isItemizedSingleMode || !singleAuthoritativeItem) return;
    const propLocked =
      Boolean(singleAuthoritativeItem.isImmutable) ||
      singleAuthoritativeItem.submissionState === "SUBMITTED";
    if (propLocked) {
      setSingleItemLocallyLocked(true);
      setSubmissionMode(
        singleAuthoritativeItem.submittedSnapshot?.submissionMode ||
          singleAuthoritativeItem.submissionMode ||
          "REASON_ONLY"
      );
      setExceptionCategory(
        singleAuthoritativeItem.submittedSnapshot?.exceptionCategory ||
          singleAuthoritativeItem.exceptionCategory
      );
      setReason(
        singleAuthoritativeItem.submittedSnapshot?.reason ||
          singleAuthoritativeItem.reason ||
          ""
      );
      setAttachments(
        singleAuthoritativeItem.submittedSnapshot?.attachments ||
          singleAuthoritativeItem.attachments ||
          []
      );
    }
    if (singleAuthoritativeItem.idempotencyKey) {
      setIdempotencyKey((prev) => prev || singleAuthoritativeItem.idempotencyKey);
    }
  }, [isItemizedSingleMode, singleAuthoritativeItem]);

  // Sync external updates to multi-item submission states monotonically (F04: never downgrade locked items)
  useEffect(() => {
    if (!ticketItems || ticketItems.length <= 1) return;
    setItemEditors((prev) =>
      ticketItems.map((it, idx) => {
        const existing = prev.find((p) => p.itemId === it.itemId);
        const propLocked =
          Boolean(it.isImmutable) || it.submissionState === "SUBMITTED";
        const locallyLocked = Boolean(
          existing &&
            (existing.isImmutable ||
              existing.isSubmitted ||
              existing.submitStatus === "SUBMITTED")
        );

        // Monotonic guard: preserve already-locked local item if prop lags behind
        if (locallyLocked && !propLocked && existing) {
          return existing;
        }

        // Keep user edits & per-item failure status for mutable items
        if (existing && !propLocked) {
          return existing;
        }

        return {
          itemId: it.itemId,
          itemType: it.itemType,
          itemTitle:
            it.itemTitle ||
            (it.itemType ? getTicketItemTypeLabel(it.itemType) : `Mục #${idx + 1}`),
          deviationContext: it.deviationContext ?? null,
          isEmbeddedMissingOut: it.isEmbeddedMissingOut,
          systemClosureNote: it.systemClosureNote,
          submissionMode:
            it.submittedSnapshot?.submissionMode ||
            it.submissionMode ||
            existing?.submissionMode ||
            "REASON_ONLY",
          exceptionCategory:
            it.submittedSnapshot?.exceptionCategory ||
            it.exceptionCategory ||
            existing?.exceptionCategory,
          reason:
            it.submittedSnapshot?.reason ||
            it.reason ||
            existing?.reason ||
            "",
          attachments:
            it.submittedSnapshot?.attachments ||
            it.attachments ||
            existing?.attachments ||
            [],
          isImmutable: propLocked,
          isSubmitted: propLocked,
          idempotencyKey:
            existing?.idempotencyKey ||
            it.idempotencyKey ||
            `idem-item-${it.itemId}-${Date.now()}`,
          submittedSnapshot: it.submittedSnapshot ?? existing?.submittedSnapshot,
          submitStatus: propLocked ? "SUBMITTED" : existing?.submitStatus || "IDLE",
          lastSubmitError: propLocked ? undefined : existing?.lastSubmitError,
        };
      })
    );
  }, [ticketItems]);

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

  // Restore any existing offline draft on mount (single-item AND multi-item, F01 + F06)
  useEffect(() => {
    let active = true;
    const mintedUrls: string[] = [];
    setDraftRestoreDone(false);

    const hydrateAttachments = async (
      list: EvidenceAttachment[] | undefined
    ): Promise<EvidenceAttachment[]> => {
      if (!list || list.length === 0) return [];
      return Promise.all(
        list.map(async (att) => {
          if (att.authorizedAccessUrl) return att;
          if (att.localBlobKey) {
            const stored = await offlineDraftStore.getBlob(att.localBlobKey);
            if (stored?.blob instanceof Blob && stored.blob.size > 0) {
              const freshUrl = URL.createObjectURL(stored.blob);
              mintedUrls.push(freshUrl);
              return { ...att, previewUrl: freshUrl };
            }
            return { ...att, previewUrl: undefined };
          }
          return att;
        })
      );
    };

    const authoritativeSubmittedItemIds = (ticketItems || [])
      .filter((it) => it.isImmutable || it.submissionState === "SUBMITTED")
      .map((it) => it.itemId);
    const submittedIdSet = new Set<string>(authoritativeSubmittedItemIds);
    const allTicketItemsSubmitted = isMultiItemMode
      ? Boolean(
          ticketItems &&
            ticketItems.length > 0 &&
            authoritativeSubmittedItemIds.length === ticketItems.length
        )
      : effectiveSingleImmutable;

    const reconcileAndRestore = async () => {
      if (
        allTicketItemsSubmitted ||
        authoritativeSubmittedItemIds.length > 0 ||
        offlineDraftStore.hasPendingCleanup(draftKey)
      ) {
        const recRes =
          await offlineDraftStore.reconcileDraftAgainstAuthoritativeTicket({
            draftKey,
            employeeId,
            ticketId: resolvedTicketId || "pending",
            authoritativeSubmittedItemIds,
            allTicketItemsSubmitted,
          });
        if (active && recRes.status !== "FAILED") {
          setCleanupReconciliationNotice(null);
        }
      }
      return offlineDraftStore.getDraft(draftKey);
    };

    reconcileAndRestore()
      .then(async (draft) => {
        if (!active || !draft) {
          if (active) setExistingDraft(null);
          return;
        }
        if (draft.employeeId && draft.employeeId !== employeeId) return;

        if (isMultiItemMode) {
          const savedItems = (draft.payload.items || []).filter(
            (it) => !submittedIdSet.has(it.itemId)
          );
          if (savedItems.length === 0) {
            setExistingDraft(null);
            return;
          }

          const hydratedByItemId = new Map<
            string,
            {
              saved: OfflineDraftItemPayload;
              attachments: EvidenceAttachment[];
            }
          >();
          for (const saved of savedItems) {
            const hydratedAtts = await hydrateAttachments(saved.attachments);
            if (!active) return;
            hydratedByItemId.set(saved.itemId, {
              saved,
              attachments: hydratedAtts,
            });
          }

          let restoredMutableCount = 0;
          setItemEditors((prev) =>
            prev.map((current) => {
              // F01 + R12-F03: NEVER overwrite already-submitted immutable items when restoring draft
              if (
                current.isImmutable ||
                current.isSubmitted ||
                submittedIdSet.has(current.itemId)
              ) {
                return current;
              }
              const match = hydratedByItemId.get(current.itemId);
              if (!match) return current;
              restoredMutableCount += 1;
              return {
                ...current,
                submissionMode: match.saved.submissionMode,
                exceptionCategory:
                  match.saved.submissionMode === "EVIDENCE_EXCEPTION"
                    ? match.saved.exceptionCategory
                    : undefined,
                reason: match.saved.reason || "",
                attachments:
                  match.saved.submissionMode === "EVIDENCE_EXCEPTION"
                    ? match.attachments
                    : [],
                idempotencyKey:
                  match.saved.idempotencyKey || current.idempotencyKey,
                submitStatus:
                  match.saved.status === "FAILED" ? "FAILED" : "IDLE",
                lastSubmitError: match.saved.lastErrorMessage,
              };
            })
          );

          const hasMutableSavedTarget = Boolean(
            ticketItems?.some(
              (it) =>
                !it.isImmutable &&
                it.submissionState !== "SUBMITTED" &&
                hydratedByItemId.has(it.itemId)
            )
          );
          if (active && (hasMutableSavedTarget || restoredMutableCount > 0)) {
            setExistingDraft({
              ...draft,
              payload: {
                ...draft.payload,
                items: savedItems,
              },
            });
            if (draft.idempotencyKey) setIdempotencyKey(draft.idempotencyKey);
            if (draft.ticketId) setResolvedTicketId(draft.ticketId);
          } else if (active) {
            setExistingDraft(null);
          }
          return;
        }

        // R11-F08 + R12-F03: Single authoritative TicketItem (ticketItems.length === 1) draft restoration
        if (isItemizedSingleMode && singleAuthoritativeItem) {
          if (
            effectiveSingleImmutable ||
            submittedIdSet.has(singleAuthoritativeItem.itemId)
          ) {
            setExistingDraft(null);
            return;
          }
          const savedSingleItem = draft.payload.items?.find(
            (it) => it.itemId === singleAuthoritativeItem.itemId
          );
          if (savedSingleItem) {
            setExistingDraft(draft);
            setSubmissionMode(savedSingleItem.submissionMode);
            setExceptionCategory(
              savedSingleItem.submissionMode === "EVIDENCE_EXCEPTION"
                ? savedSingleItem.exceptionCategory
                : undefined
            );
            setReason(savedSingleItem.reason || "");
            const hydrated = await hydrateAttachments(savedSingleItem.attachments);
            if (active) {
              setAttachments(
                savedSingleItem.submissionMode === "EVIDENCE_EXCEPTION"
                  ? hydrated
                  : []
              );
            }
            if (savedSingleItem.idempotencyKey) {
              setIdempotencyKey(savedSingleItem.idempotencyKey);
            }
            if (draft.ticketId) setResolvedTicketId(draft.ticketId);
          }
          return;
        }

        // Legacy single-item draft restoration (preserved legacy contract)
        if (effectiveSingleImmutable || isEmptyInvalidTicket) {
          setExistingDraft(null);
          return;
        }
        setExistingDraft(draft);
        if (draft.payload.submissionMode)
          setSubmissionMode(draft.payload.submissionMode);
        if (draft.payload.exceptionCategory)
          setExceptionCategory(draft.payload.exceptionCategory);
        if (draft.payload.reason) setReason(draft.payload.reason);
        if (draft.payload.attachments) {
          const hydrated = await hydrateAttachments(draft.payload.attachments);
          if (active) setAttachments(hydrated);
        }
        if (draft.payload.branchCommitmentConfirmed !== undefined) {
          setBranchCommitmentConfirmed(
            Boolean(draft.payload.branchCommitmentConfirmed)
          );
        }
        if (draft.idempotencyKey) setIdempotencyKey(draft.idempotencyKey);
        if (draft.ensureIdempotencyKey)
          setEnsureIdempotencyKey(draft.ensureIdempotencyKey);
        if (draft.ticketId) setResolvedTicketId(draft.ticketId);
      })
      .finally(() => {
        if (active) setDraftRestoreDone(true);
      });

    return () => {
      active = false;
      for (const u of mintedUrls) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      }
    };
  }, [
    draftKey,
    employeeId,
    isMultiItemMode,
    isItemizedSingleMode,
    singleAuthoritativeItem?.itemId,
    effectiveSingleImmutable,
    isEmptyInvalidTicket,
  ]);

  const isMissingTicket =
    ticketType === "missing_both" ||
    ticketType === "missing_check_in" ||
    ticketType === "missing_checkout" ||
    ticketType === "forgot_in" ||
    ticketType === "forgot_out";

  const isMissingBothException =
    !isMultiItemMode &&
    ticketType === "missing_both" &&
    submissionMode === "EVIDENCE_EXCEPTION";

  const isCurrentlyOffline =
    typeof navigator !== "undefined" && navigator.onLine === false;

  const activeItem = useMemo(() => {
    if (!isMultiItemMode) return null;
    return (
      itemEditors.find((it) => it.itemId === activeItemId) ||
      itemEditors[0] ||
      null
    );
  }, [isMultiItemMode, itemEditors, activeItemId]);

  const mutableItems = useMemo(
    () => itemEditors.filter((it) => !it.isImmutable && !it.isSubmitted),
    [itemEditors]
  );

  const multiItemProgress = useMemo(
    () => deriveMultiItemSubmissionProgress(itemEditors),
    [itemEditors]
  );

  const showPartialRecoveryBanner =
    isMultiItemMode &&
    multiItemProgress.derivedUiState === "PARTIALLY_SUBMITTED" &&
    (multiItemProgress.failedCount > 0 || partialSubmitAttempted);

  const updateActiveItem = (patch: Partial<InternalItemEditorState>) => {
    if (!activeItem || activeItem.isImmutable || activeItem.isSubmitted) return;
    setItemEditors((prev) =>
      prev.map((it) =>
        it.itemId === activeItem.itemId
          ? {
              ...it,
              ...patch,
              // Keep FAILED status visible until retry, or clear inline error when edited
              lastSubmitError:
                patch.reason !== undefined ||
                patch.submissionMode !== undefined ||
                patch.exceptionCategory !== undefined ||
                patch.attachments !== undefined
                  ? undefined
                  : it.lastSubmitError,
            }
          : it
      )
    );
    setFormError(null);
    setDraftSaveError(null);
    setApplyFeedback(null);
  };

  const handleApplyToUnsubmittedItems = () => {
    if (!activeItem || activeItem.isImmutable) return;
    const res = applyExplanationToUnsubmittedItems(itemEditors, {
      submissionMode: activeItem.submissionMode,
      reason: activeItem.reason,
      applyMode: true,
      applyReason: Boolean(activeItem.reason.trim()),
    });
    setItemEditors((prev) =>
      prev.map((item) => {
        const updated = res.updatedDrafts.find((u) => u.itemId === item.itemId);
        return updated ? { ...item, ...updated } : item;
      })
    );
    setApplyFeedback(
      `Đã áp dụng chế độ${
        activeItem.reason.trim() ? " và lý do" : ""
      } cho ${res.affectedCount} mục chưa giải trình${
        res.skippedImmutableCount > 0
          ? ` (giữ nguyên ${res.skippedImmutableCount} mục đã gửi)`
          : ""
      }. Tệp bằng chứng vẫn tách riêng theo từng mục.`
    );
  };

  const buildDraftRecord = (
    status: OfflineDraftRecord["status"] = "WAITING_TO_SEND",
    lastErrorMessage?: string,
    overrideEditors?: InternalItemEditorState[]
  ): OfflineDraftRecord => {
    if (isMultiItemMode) {
      const sourceEditors = overrideEditors ?? itemEditors;
      const draftItems: OfflineDraftItemPayload[] = sourceEditors
        .filter((it) => !it.isImmutable && !it.isSubmitted)
        .map((it) => {
          const itemAttachments =
            it.submissionMode === "EVIDENCE_EXCEPTION"
              ? it.attachments.map(stripTransientBlobPreviewUrl)
              : [];
          return {
            itemId: it.itemId,
            itemType: it.itemType,
            submissionMode: it.submissionMode,
            exceptionCategory:
              it.submissionMode === "EVIDENCE_EXCEPTION"
                ? it.exceptionCategory
                : undefined,
            reason: it.reason,
            attachments: itemAttachments,
            idempotencyKey: it.idempotencyKey,
            status: it.submitStatus === "FAILED" ? "FAILED" : status,
            lastErrorMessage: it.lastSubmitError,
          };
        });

      const localBlobKeys = Array.from(
        new Set(
          draftItems.flatMap((it) =>
            it.attachments
              .map((a) => a.localBlobKey)
              .filter((k): k is string => Boolean(k))
          )
        )
      );

      return {
        draftKey,
        bindingState: resolvedTicketId ? "BOUND_TO_TICKET" : "PROVISIONAL_UNBOUND",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: resolvedTicketId,
        employeeId,
        idempotencyKey,
        status,
        retryCount: existingDraft?.retryCount ?? 0,
        lastErrorCode: existingDraft?.lastErrorCode,
        lastErrorMessage,
        localBlobKeys,
        payload: {
          attachments: [],
          items: draftItems,
        },
        updatedAt: new Date().toISOString(),
      };
    }

    const activeAttachments =
      submissionMode === "EVIDENCE_EXCEPTION"
        ? attachments.map(stripTransientBlobPreviewUrl)
        : [];

    // R11-F08: For 1-item itemized tickets (`ticketItems.length === 1`), preserve authoritative
    // itemId inside `payload.items` so offline retry & restore ALWAYS carry the exact itemId.
    if (isItemizedSingleMode && singleAuthoritativeItem) {
      const singleDraftItem: OfflineDraftItemPayload = {
        itemId: singleAuthoritativeItem.itemId,
        itemType: singleAuthoritativeItem.itemType,
        submissionMode,
        exceptionCategory:
          submissionMode === "EVIDENCE_EXCEPTION" ? exceptionCategory : undefined,
        reason: reason.trim(),
        attachments: activeAttachments,
        idempotencyKey,
        status,
        lastErrorMessage,
      };
      return {
        draftKey,
        bindingState: resolvedTicketId ? "BOUND_TO_TICKET" : "PROVISIONAL_UNBOUND",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: resolvedTicketId,
        employeeId,
        idempotencyKey,
        status,
        retryCount: existingDraft?.retryCount ?? 0,
        lastErrorCode: existingDraft?.lastErrorCode,
        lastErrorMessage,
        localBlobKeys: activeAttachments
          .map((a) => a.localBlobKey)
          .filter((k): k is string => Boolean(k)),
        payload: {
          attachments: [],
          items: [singleDraftItem],
          branchCommitmentConfirmed: isMissingBothException
            ? branchCommitmentConfirmed
            : false,
        },
        updatedAt: new Date().toISOString(),
      };
    }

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
        exceptionCategory:
          submissionMode === "EVIDENCE_EXCEPTION" ? exceptionCategory : undefined,
        reason: reason.trim(),
        branchCommitmentConfirmed: isMissingBothException
          ? branchCommitmentConfirmed
          : false,
        attachments: activeAttachments,
      },
      updatedAt: new Date().toISOString(),
    };
  };

  const skipFirstAutoSaveAfterRestoreRef = React.useRef(false);
  useEffect(() => {
    if (draftRestoreDone) {
      skipFirstAutoSaveAfterRestoreRef.current = true;
    } else {
      skipFirstAutoSaveAfterRestoreRef.current = false;
    }
  }, [draftRestoreDone]);

  // Auto-persist offline draft while composing offline or updating an existing saved draft (B06 + F01 + R11-F11)
  useEffect(() => {
    if (!draftRestoreDone || effectiveSingleImmutable || isPeriodLocked || isEmptyInvalidTicket) return;
    if (skipFirstAutoSaveAfterRestoreRef.current) {
      skipFirstAutoSaveAfterRestoreRef.current = false;
      return;
    }

    if (isMultiItemMode) {
      if (mutableItems.length === 0) return;
      const hasMeaningfulMultiContent =
        mutableItems.some(
          (it) =>
            Boolean(it.reason.trim()) ||
            it.attachments.length > 0 ||
            Boolean(it.exceptionCategory)
        ) || Boolean(existingDraft);
      if (!hasMeaningfulMultiContent) return;
      if (!isCurrentlyOffline && !existingDraft) return;

      const record = buildDraftRecord(
        "WAITING_TO_SEND",
        existingDraft?.lastErrorMessage
      );
      void offlineDraftStore.saveDraftWithDurability(record).then((saveRes) => {
        if (saveRes.outcome === "SAVE_FAILED") {
          setDraftDurability("SAVE_FAILED");
          setDraftSavedNotice(null);
          setDraftSaveError(
            saveRes.errorMessage || EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE
          );
        } else if (saveRes.outcome === "MEMORY_ONLY") {
          setDraftDurability("MEMORY_ONLY");
          setDraftSaveError(null);
          if (saveRes.record) setExistingDraft(saveRes.record);
        } else {
          setDraftDurability("DURABLE_SAVED");
          setDraftSaveError(null);
          if (saveRes.record) setExistingDraft(saveRes.record);
        }
      });
      return;
    }

    const hasMeaningfulContent =
      Boolean(reason.trim()) ||
      attachments.length > 0 ||
      Boolean(exceptionCategory) ||
      Boolean(existingDraft);
    if (!hasMeaningfulContent) return;
    if (!isCurrentlyOffline && !existingDraft) return;

    const record = buildDraftRecord(
      "WAITING_TO_SEND",
      existingDraft?.lastErrorMessage
    );
    void offlineDraftStore.saveDraftWithDurability(record).then((saveRes) => {
      if (saveRes.outcome === "SAVE_FAILED") {
        setDraftDurability("SAVE_FAILED");
        setDraftSavedNotice(null);
        setDraftSaveError(
          saveRes.errorMessage || EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE
        );
      } else if (saveRes.outcome === "MEMORY_ONLY") {
        setDraftDurability("MEMORY_ONLY");
        setDraftSaveError(null);
        if (saveRes.record) setExistingDraft(saveRes.record);
      } else {
        setDraftDurability("DURABLE_SAVED");
        setDraftSaveError(null);
        if (saveRes.record) setExistingDraft(saveRes.record);
      }
    });
  }, [
    draftRestoreDone,
    isMultiItemMode,
    isItemizedSingleMode,
    isEmptyInvalidTicket,
    itemEditors,
    mutableItems.length,
    draftKey,
    resolvedTicketId,
    submissionMode,
    exceptionCategory,
    reason,
    attachments,
    branchCommitmentConfirmed,
    isCurrentlyOffline,
    effectiveSingleImmutable,
    isPeriodLocked,
  ]);

  const multiItemValidation = useMemo(() => {
    if (!isMultiItemMode) {
      return { valid: true, errorMessage: undefined as string | undefined };
    }
    if (mutableItems.length === 0) {
      return {
        valid: false,
        errorMessage: "Tất cả các mục giải trình trong phiếu này đã được gửi.",
      };
    }
    for (const item of mutableItems) {
      const check = validateExplanationSubmission({
        ticketType: item.isEmbeddedMissingOut ? "missing_checkout" : ticketType,
        ticketId: resolvedTicketId,
        ticketItemId: item.itemId,
        employeeId,
        submissionMode: item.submissionMode,
        exceptionCategory: item.exceptionCategory,
        reason: item.reason,
        attachments:
          item.submissionMode === "EVIDENCE_EXCEPTION" ? item.attachments : [],
        isImmutable: item.isImmutable,
        isPeriodLocked,
        branchCommitmentConfirmed: true,
        isOfflineDraftSave: isCurrentlyOffline,
      });
      if (!check.valid) {
        return {
          valid: false,
          errorMessage: `${item.itemTitle}: ${formatEmployeeFriendlyMessage(
            check.errorMessage,
            check.errorCode
          )}`,
        };
      }
    }
    return { valid: true, errorMessage: undefined as string | undefined };
  }, [
    isMultiItemMode,
    mutableItems,
    ticketType,
    resolvedTicketId,
    employeeId,
    isPeriodLocked,
    isCurrentlyOffline,
  ]);

  const liveValidation = isEmptyInvalidTicket
    ? {
        valid: false,
        errorCode: "EMPTY_TICKET_ITEMS",
        errorMessage:
          "Phiếu chưa có mục giải trình hợp lệ từ hệ thống (EMPTY_TICKET_ITEMS). Không thể gửi giải trình.",
      }
    : isMultiItemMode
    ? multiItemValidation
    : validateExplanationSubmission({
        ticketType,
        ticketId: resolvedTicketId,
        ticketItemId: activeSingleItemId,
        employeeId,
        submissionMode,
        exceptionCategory,
        reason,
        attachments:
          submissionMode === "EVIDENCE_EXCEPTION" ? attachments : [],
        isImmutable: effectiveSingleImmutable,
        isPeriodLocked,
        branchCommitmentConfirmed: isMissingBothException
          ? branchCommitmentConfirmed
          : true,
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

  // Step 1: Validate and either save offline draft (single OR multi-item, F01 + R11-F11) OR open FinalSubmissionConfirmSheet (Q08)
  const handlePrepareSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || effectiveSingleImmutable || isEmptyInvalidTicket) return;
    setFormError(null);
    setDraftSaveError(null);

    if (!liveValidation.valid) {
      setFormError(
        formatEmployeeFriendlyMessage(
          liveValidation.errorMessage,
          "errorCode" in liveValidation ? liveValidation.errorCode : undefined
        )
      );
      return;
    }

    if (isCurrentlyOffline) {
      const record = buildDraftRecord(
        "WAITING_TO_SEND",
        "Đang mất kết nối mạng — bản nháp đang chờ gửi khi có mạng."
      );
      const saveRes = await offlineDraftStore.saveDraftWithDurability(record);
      setDraftDurability(saveRes.outcome);
      if (saveRes.outcome === "SAVE_FAILED" || !saveRes.record) {
        // F01 + R11-F11 + R12-F05: NEVER claim draft saved when persistence fails; use natural Vietnamese
        setDraftSavedNotice(null);
        const failMsg =
          saveRes.errorMessage || EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE;
        setDraftSaveError(failMsg);
        setFormError(failMsg);
        return;
      }

      setExistingDraft(saveRes.record);
      setDraftSaveError(null);
      if (saveRes.outcome === "MEMORY_ONLY") {
        // R11-F11 + R12-F05: Explicitly warn non-durable session memory storage in natural Vietnamese
        setDraftSavedNotice(
          `${EMPLOYEE_COPY.DRAFT_MEMORY_ONLY_NOTICE} Nội dung này chưa được gửi lên hệ thống.`
        );
      } else {
        setDraftSavedNotice(EMPLOYEE_COPY.DRAFT_DURABLE_SAVED_NOTICE);
      }
      return;
    }

    // Open Final Submission Confirmation Bottom Sheet (Q08 — opening sheet != submitting)
    setIsConfirmOpen(true);
  };

  // Focused retry trigger for failed/unsubmitted items only (F02)
  const handleRetryFailedItemsClick = () => {
    if (isSubmitting || mutableItems.length === 0) return;
    setFormError(null);
    if (!multiItemValidation.valid) {
      setFormError(
        formatEmployeeFriendlyMessage(multiItemValidation.errorMessage)
      );
      return;
    }
    setIsConfirmOpen(true);
  };

  // Step 2: Execute actual submission ONLY after user explicitly confirms (Q08 + F02)
  const handleConfirmedSubmit = async () => {
    if (isSubmitting || isImmutable) return;
    setIsSubmitting(true);
    setFormError(null);
    setDraftSaveError(null);
    setDraftSavedNotice(null);

    try {
      if (isMultiItemMode) {
        const targets = itemEditors.filter(
          (it) => !it.isImmutable && !it.isSubmitted
        );
        if (targets.length === 0) {
          setIsConfirmOpen(false);
          return;
        }

        let workingEditors = [...itemEditors];
        const succeededIds: string[] = [];
        const failedItems: Array<{
          itemId: string;
          itemTitle: string;
          message?: string;
          savedAsOfflineDraft?: boolean;
        }> = [];

        for (const item of targets) {
          setItemEditors((prev) =>
            prev.map((it) =>
              it.itemId === item.itemId
                ? { ...it, submitStatus: "SUBMITTING", lastSubmitError: undefined }
                : it
            )
          );

          const res = await onSubmit({
            ticketId: resolvedTicketId,
            itemId: item.itemId,
            itemType: item.itemType,
            submissionMode: item.submissionMode,
            exceptionCategory:
              item.submissionMode === "EVIDENCE_EXCEPTION"
                ? item.exceptionCategory
                : undefined,
            reason: item.reason.trim(),
            attachments:
              item.submissionMode === "EVIDENCE_EXCEPTION"
                ? item.attachments
                : [],
            idempotencyKey: item.idempotencyKey,
            ensureIdempotencyKey,
            branchCommitmentConfirmed: false,
            draftKey,
          });

          if (res.ok) {
            if (res.draftCleanupStatus === "FAILED") {
              setCleanupReconciliationNotice(
                res.draftCleanupNotice ||
                  EMPLOYEE_COPY.CLEANUP_DEFERRED_RECONCILIATION_NOTICE
              );
            }
            succeededIds.push(item.itemId);
            workingEditors = workingEditors.map((it) =>
              it.itemId === item.itemId
                ? {
                    ...it,
                    isImmutable: true,
                    isSubmitted: true,
                    submitStatus: "SUBMITTED",
                    lastSubmitError: undefined,
                  }
                : it
            );
            setItemEditors((prev) =>
              prev.map((it) =>
                it.itemId === item.itemId
                  ? {
                      ...it,
                      isImmutable: true,
                      isSubmitted: true,
                      submitStatus: "SUBMITTED",
                      lastSubmitError: undefined,
                    }
                  : it
              )
            );
          } else {
            const friendlyErr = formatEmployeeFriendlyMessage(res.message);
            failedItems.push({
              itemId: item.itemId,
              itemTitle: item.itemTitle,
              message: res.message,
              savedAsOfflineDraft: res.savedAsOfflineDraft,
            });
            workingEditors = workingEditors.map((it) =>
              it.itemId === item.itemId
                ? {
                    ...it,
                    submitStatus: "FAILED",
                    lastSubmitError: friendlyErr,
                  }
                : it
            );
            setItemEditors((prev) =>
              prev.map((it) =>
                it.itemId === item.itemId
                  ? {
                      ...it,
                      submitStatus: "FAILED",
                      lastSubmitError: friendlyErr,
                    }
                  : it
              )
            );
            // Stop sequential loop on failure so remaining items remain NOT_SUBMITTED & editable (F02)
            break;
          }
        }

        setIsConfirmOpen(false);

        if (failedItems.length > 0) {
          setPartialSubmitAttempted(true);
          const firstFailed = failedItems[0];
          setActiveItemId(firstFailed.itemId);
          const totalSubmittedNow = workingEditors.filter(
            (it) => it.isImmutable || it.isSubmitted
          ).length;

          if (totalSubmittedNow > 0) {
            setFormError(
              `Đã gửi thành công ${totalSubmittedNow}/${workingEditors.length} mục. ${firstFailed.itemTitle}: ${formatEmployeeFriendlyMessage(
                firstFailed.message
              )} — Các mục đã gửi đã được khóa; bạn có thể kiểm tra và thử gửi lại mục chưa thành công.`
            );
          } else {
            setFormError(
              `${firstFailed.itemTitle}: ${formatEmployeeFriendlyMessage(
                firstFailed.message
              )}`
            );
          }

          if (firstFailed.savedAsOfflineDraft) {
            const record = buildDraftRecord(
              "WAITING_TO_SEND",
              firstFailed.message,
              workingEditors
            );
            const saveRes = await offlineDraftStore.saveDraftWithDurability(record);
            setDraftDurability(saveRes.outcome);
            if (saveRes.outcome === "SAVE_FAILED" || !saveRes.record) {
              setDraftSaveError(
                saveRes.errorMessage || EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE
              );
            } else {
              setExistingDraft(saveRes.record);
            }
          }
          return;
        }

        // All mutable items succeeded
        setExistingDraft(null);
        setPartialSubmitAttempted(false);
        return;
      }

      // Single-item submission: transmits authoritative itemId for ITEMIZED_SINGLE (`ticketItems.length === 1`),
      // and omits itemId for LEGACY_SINGLE (`ticketItems == null`) — R11-F08
      const res = await onSubmit({
        ticketId: resolvedTicketId,
        itemId: singleAuthoritativeItem?.itemId,
        itemType: singleAuthoritativeItem?.itemType,
        submissionMode,
        exceptionCategory:
          submissionMode === "EVIDENCE_EXCEPTION"
            ? exceptionCategory
            : undefined,
        reason: reason.trim(),
        attachments:
          submissionMode === "EVIDENCE_EXCEPTION" ? attachments : [],
        idempotencyKey,
        ensureIdempotencyKey,
        branchCommitmentConfirmed: isMissingBothException
          ? branchCommitmentConfirmed
          : false,
        draftKey,
      });

      setIsConfirmOpen(false);
      if (!res.ok) {
        setFormError(formatEmployeeFriendlyMessage(res.message));
        if (res.savedAsOfflineDraft) {
          const record = buildDraftRecord("WAITING_TO_SEND", res.message);
          const saveRes = await offlineDraftStore.saveDraftWithDurability(record);
          setDraftDurability(saveRes.outcome);
          if (saveRes.outcome === "SAVE_FAILED" || !saveRes.record) {
            setDraftSaveError(
              saveRes.errorMessage || EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE
            );
          } else {
            setExistingDraft(saveRes.record);
          }
        }
      } else {
        setExistingDraft(null);
        if (res.draftCleanupStatus === "FAILED") {
          setCleanupReconciliationNotice(
            res.draftCleanupNotice ||
              EMPLOYEE_COPY.CLEANUP_DEFERRED_RECONCILIATION_NOTICE
          );
        } else {
          setCleanupReconciliationNotice(null);
        }
        if (isItemizedSingleMode) {
          setSingleItemLocallyLocked(true);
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
    setDraftSaveError(null);
    try {
      const res = await onRetryDraft(existingDraft.draftKey);
      if (res.partialSuccess) {
        setPartialSubmitAttempted(true);
        setFormError(
          formatEmployeeFriendlyMessage(
            res.message ||
              "Một số mục đã gửi thành công và bị khóa, vẫn còn mục chưa gửi được."
          )
        );
        const reloaded = await offlineDraftStore.getDraft(
          existingDraft.draftKey
        );
        setExistingDraft(reloaded);
      } else if (!res.ok) {
        setFormError(
          formatEmployeeFriendlyMessage(
            res.message || "Gửi lại bản nháp thất bại."
          )
        );
        const reloaded = await offlineDraftStore.getDraft(
          existingDraft.draftKey
        );
        setExistingDraft(reloaded);
      } else {
        setExistingDraft(null);
        setDraftSavedNotice(null);
      }
    } finally {
      setIsRetrying(false);
    }
  };

  const handleDiscardDraft = async () => {
    if (!existingDraft) return;
    await offlineDraftStore.deleteDraftWithBlobs(existingDraft.draftKey);
    setExistingDraft(null);
    setDraftSavedNotice(null);
    setDraftSaveError(null);
    if (isMultiItemMode) {
      // F01: Reset ONLY mutable items; NEVER overwrite already-submitted immutable items
      setItemEditors((prev) =>
        prev.map((it) =>
          it.isImmutable || it.isSubmitted
            ? it
            : {
                ...it,
                submissionMode: "REASON_ONLY",
                exceptionCategory: undefined,
                reason: "",
                attachments: [],
                submitStatus: "IDLE",
                lastSubmitError: undefined,
              }
        )
      );
    } else {
      setReason("");
      setAttachments([]);
      setBranchCommitmentConfirmed(false);
    }
  };

  const confirmItems: ConfirmSubmissionItemSummary[] = useMemo(() => {
    if (isMultiItemMode) {
      return mutableItems.map((it) => ({
        itemId: it.itemId,
        label: it.itemTitle,
        submissionMode: it.submissionMode,
        reason: it.reason.trim(),
        evidenceCount:
          it.submissionMode === "EVIDENCE_EXCEPTION"
            ? it.attachments.length
            : 0,
        categoryLabel:
          it.submissionMode === "EVIDENCE_EXCEPTION" && it.exceptionCategory
            ? getExceptionCategoryEmployeeLabel(it.exceptionCategory)
            : null,
      }));
    }
    return [
      {
        itemId: singleAuthoritativeItem?.itemId || "single",
        label:
          singleAuthoritativeItem?.itemTitle ||
          (singleAuthoritativeItem?.itemType
            ? getTicketItemTypeLabel(singleAuthoritativeItem.itemType)
            : null) ||
          ticketTitle ||
          getEmployeeTicketDisplayTitle(ticketType),
        submissionMode,
        reason: reason.trim(),
        evidenceCount:
          submissionMode === "EVIDENCE_EXCEPTION" ? attachments.length : 0,
        categoryLabel:
          submissionMode === "EVIDENCE_EXCEPTION" && exceptionCategory
            ? getExceptionCategoryEmployeeLabel(exceptionCategory)
            : null,
      },
    ];
  }, [
    isMultiItemMode,
    mutableItems,
    singleAuthoritativeItem,
    ticketTitle,
    ticketType,
    submissionMode,
    reason,
    attachments.length,
    exceptionCategory,
  ]);

  const resolvedSubmitLabel =
    submitLabel && !isMultiItemMode
      ? isCurrentlyOffline
        ? "Lưu bản nháp chờ gửi"
        : submitLabel
      : isCurrentlyOffline
      ? isMultiItemMode
        ? `Lưu bản nháp chờ gửi (${mutableItems.length} mục)`
        : "Lưu bản nháp chờ gửi"
      : isMultiItemMode
      ? showPartialRecoveryBanner
        ? `Gửi lại các mục chưa gửi (${mutableItems.length} mục)`
        : `Gửi giải trình (${mutableItems.length} mục)`
      : submissionMode === "EVIDENCE_EXCEPTION"
      ? "Gửi yêu cầu xét công ngoại lệ"
      : "Gửi giải trình";

  const activeDeviationContext =
    isMultiItemMode && activeItem
      ? activeItem.deviationContext || deviationContext
      : deviationContext;

  const activeIsMissingItem =
    isMultiItemMode && activeItem
      ? Boolean(
          activeItem.isEmbeddedMissingOut ||
            activeItem.itemType === "MISSING_IN" ||
            activeItem.itemType === "MISSING_OUT" ||
            activeItem.itemType === "MISSING_BOTH" ||
            activeItem.itemType === "EMBEDDED_MISSING_OUT"
        )
      : isMissingTicket;

  return (
    <>
      <form onSubmit={handlePrepareSubmit} className="space-y-4">
        {/* Offline Draft Recovery Banner */}
        {existingDraft && (
          <OfflineDraftBanner
            draft={existingDraft}
            isRetrying={isRetrying}
            onRetry={handleRetryExistingDraft}
            onDiscard={handleDiscardDraft}
          />
        )}

        {/* F02 Partial Submission Recovery Banner (derived presentation state PARTIALLY_SUBMITTED) */}
        {showPartialRecoveryBanner && (
          <div
            data-testid="partial-submission-banner"
            data-derived-ui-state={multiItemProgress.derivedUiState}
            className="p-3 rounded-xl border bg-amber-50 border-amber-300 text-amber-950 text-xs space-y-2"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <p className="font-bold leading-snug">
                  Gửi một phần · Đã gửi {multiItemProgress.submittedCount}/
                  {multiItemProgress.totalCount} mục
                </p>
                <p className="text-[11px] opacity-90 mt-0.5 leading-relaxed">
                  Các mục gửi thành công đã được khóa chỉnh sửa trên hệ thống. Bạn có thể kiểm tra và gửi lại riêng{" "}
                  <strong>{multiItemProgress.remainingCount} mục chưa gửi</strong>{" "}
                  mà không gửi trùng mục đã hoàn tất.
                </p>
              </div>
            </div>
            <button
              type="button"
              data-testid="retry-failed-items-btn"
              disabled={isSubmitting || !multiItemValidation.valid}
              onClick={handleRetryFailedItemsClick}
              className="w-full py-2 px-3 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-lg text-[11px] flex items-center justify-center gap-1.5 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Gửi lại {multiItemProgress.remainingCount} mục chưa gửi
            </button>
          </div>
        )}

        {/* Read-only Provenance-Safe Actual Attendance Context (NO manual time inputs per OB-02) */}
        <RawActualContextCard
          shiftName={shiftName}
          scheduledTimeStr={scheduledTimeStr}
          branchName={branchName}
          workDateLabel={workDateLabel}
          rawAttendanceFacts={rawAttendanceFacts}
          deviationContext={activeDeviationContext}
          missingDirection={missingDirection}
          legacyActualTimeNote={legacyActualTimeNote}
        />

        {/* Q03 Multi-Item TicketItems Selector & Progress Strip */}
        {isMultiItemMode && (
          <div
            className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2.5"
            data-derived-ui-state={multiItemProgress.derivedUiState}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-slate-800 uppercase tracking-wide">
                Các mục cần giải trình ({multiItemProgress.submittedCount}/
                {itemEditors.length} đã gửi)
              </span>
              <span className="text-[10px] font-semibold text-[#446E8A]">
                Chế độ chọn riêng từng mục
              </span>
            </div>

            <div className="space-y-1.5">
              {itemEditors.map((item) => {
                const isSelected = activeItem?.itemId === item.itemId;
                const modeBadge = getSubmissionModeShortBadge(
                  item.submissionMode
                );
                const isFailed =
                  !item.isImmutable &&
                  !item.isSubmitted &&
                  item.submitStatus === "FAILED";
                const itemValid =
                  item.isImmutable ||
                  item.isSubmitted ||
                  validateExplanationSubmission({
                    ticketType: item.isEmbeddedMissingOut
                      ? "missing_checkout"
                      : ticketType,
                    ticketId: resolvedTicketId,
                    ticketItemId: item.itemId,
                    employeeId,
                    submissionMode: item.submissionMode,
                    exceptionCategory: item.exceptionCategory,
                    reason: item.reason,
                    attachments:
                      item.submissionMode === "EVIDENCE_EXCEPTION"
                        ? item.attachments
                        : [],
                    isImmutable: item.isImmutable,
                    isPeriodLocked,
                    branchCommitmentConfirmed: true,
                    isOfflineDraftSave: isCurrentlyOffline,
                  }).valid;

                return (
                  <button
                    key={item.itemId}
                    type="button"
                    data-testid={`ticket-item-tab-${item.itemId}`}
                    data-item-locked={item.isImmutable || item.isSubmitted ? "true" : "false"}
                    data-item-status={item.submitStatus}
                    onClick={() => {
                      setActiveItemId(item.itemId);
                      setFormError(null);
                    }}
                    className={cn(
                      "w-full p-2.5 rounded-xl border text-left transition-all flex items-center justify-between gap-2",
                      isSelected
                        ? "bg-white border-[#558BAD] ring-2 ring-[#558BAD]/15 shadow-xs"
                        : isFailed
                        ? "bg-red-50/70 border-red-200 hover:border-red-300"
                        : "bg-white/75 border-slate-200 hover:border-slate-300"
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {item.isImmutable || item.isSubmitted ? (
                          <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        ) : isFailed ? (
                          <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                        ) : itemValid ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
                        )}
                        <span className="text-xs font-bold text-slate-900 truncate">
                          {item.itemTitle}
                        </span>
                      </div>
                      <p
                        className={cn(
                          "text-[10px] mt-0.5 truncate",
                          isFailed ? "text-red-700 font-semibold" : "text-slate-500"
                        )}
                      >
                        {item.isImmutable || item.isSubmitted
                          ? "Đã gửi · Khóa chỉnh sửa"
                          : item.submitStatus === "SUBMITTING"
                          ? "Đang gửi lên hệ thống..."
                          : isFailed
                          ? `Gửi thất bại · ${item.lastSubmitError || "Vui lòng thử lại"}`
                          : item.reason.trim()
                          ? item.reason.trim()
                          : "Chưa nhập nội dung giải trình"}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "text-[10px] font-bold px-2 py-0.5 rounded-full border shrink-0",
                        modeBadge.badgeClass
                      )}
                    >
                      {modeBadge.label}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Optional Explicit Convenience Action (Q03 — never silently copies, never overwrites submitted items) */}
            {activeItem &&
              !activeItem.isImmutable &&
              !activeItem.isSubmitted &&
              mutableItems.length >= 2 && (
                <div className="pt-1.5 border-t border-slate-200/80 space-y-1.5">
                  <button
                    type="button"
                    disabled={isSubmitting || isPeriodLocked}
                    onClick={handleApplyToUnsubmittedItems}
                    className="w-full py-2 px-3 rounded-xl bg-white border border-[#558BAD]/40 text-[#446E8A] hover:bg-[#F0F6FA] text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <CopyCheck className="w-3.5 h-3.5" />
                    Áp dụng chế độ/lý do cho các mục chưa giải trình
                  </button>
                  {applyFeedback && (
                    <p className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 leading-snug">
                      {applyFeedback}
                    </p>
                  )}
                </div>
              )}
          </div>
        )}

        {/* Active Item Editor (Multi-Item Mode) OR Single Item Editor */}
        {isMultiItemMode && activeItem ? (
          activeItem.isImmutable || activeItem.isSubmitted ? (
            <div
              data-testid={`locked-item-panel-${activeItem.itemId}`}
              className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-900">
                  {activeItem.itemTitle}
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200/80 text-slate-700 text-[10px] font-bold">
                  <Lock className="w-3 h-3" />
                  Đã gửi · Chỉ xem
                </span>
              </div>
              {activeItem.exceptionCategory && (
                <div className="text-[11px] text-slate-600">
                  Danh mục ngoại lệ:{" "}
                  <strong className="text-slate-900">
                    {getExceptionCategoryEmployeeLabel(
                      activeItem.exceptionCategory
                    )}
                  </strong>
                </div>
              )}
              <div className="bg-white border border-slate-200 rounded-xl p-2.5 text-slate-800 leading-relaxed">
                {activeItem.reason || "Không có nội dung."}
              </div>
              {activeItem.attachments.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold text-slate-500 uppercase">
                    Bằng chứng đã nộp ({activeItem.attachments.length})
                  </span>
                  {activeItem.attachments.map((att) => (
                    <AttachmentPreviewCard
                      key={att.localId}
                      attachment={att}
                      readOnly
                      onPreview={(selected) =>
                        setPreviewReadOnlyAtt({
                          att: selected,
                          itemId: activeItem.itemId,
                        })
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div
              data-testid={`editable-item-panel-${activeItem.itemId}`}
              className="space-y-3.5 p-3.5 rounded-2xl border border-slate-200 bg-white"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <span className="text-xs font-bold text-slate-900">
                  Đang giải trình: {activeItem.itemTitle}
                </span>
                {activeItem.submitStatus === "FAILED" && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-red-50 text-red-700 border border-red-200">
                    Cần thử gửi lại
                  </span>
                )}
              </div>

              {activeItem.lastSubmitError && (
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-[11px] text-red-700 font-semibold flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                  <span>{activeItem.lastSubmitError}</span>
                </div>
              )}

              {activeItem.systemClosureNote && (
                <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-[11px] text-sky-900 flex items-start gap-1.5">
                  <Info className="w-3.5 h-3.5 text-sky-600 shrink-0 mt-0.5" />
                  <span>{activeItem.systemClosureNote}</span>
                </div>
              )}

              <SubmissionModeSelector
                value={activeItem.submissionMode}
                onChange={(nextMode) =>
                  updateActiveItem({ submissionMode: nextMode })
                }
                isMissingTicket={activeIsMissingItem}
                disabled={isSubmitting || isPeriodLocked}
              />

              {activeItem.submissionMode === "EVIDENCE_EXCEPTION" && (
                <ExceptionCategorySelect
                  variant="ATTENDANCE"
                  value={activeItem.exceptionCategory}
                  onChange={(val) =>
                    updateActiveItem({ exceptionCategory: val })
                  }
                  disabled={isSubmitting || isPeriodLocked}
                />
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-slate-800 uppercase tracking-wide">
                  Lý do giải trình <span className="text-red-500">*</span>
                </label>
                <textarea
                  data-testid={`item-reason-input-${activeItem.itemId}`}
                  rows={3}
                  value={activeItem.reason}
                  disabled={isSubmitting || isPeriodLocked}
                  onChange={(e) =>
                    updateActiveItem({ reason: e.target.value })
                  }
                  placeholder={
                    activeItem.submissionMode === "EVIDENCE_EXCEPTION"
                      ? "Mô tả chi tiết sự cố khách quan kèm bằng chứng cho mục này..."
                      : "Nhập lý do giải trình rõ ràng cho mục này..."
                  }
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-900 focus:outline-none focus:border-[#558BAD] transition-all placeholder:text-slate-400 resize-none"
                />
              </div>

              {activeItem.submissionMode === "EVIDENCE_EXCEPTION" && (
                <EvidenceUploader
                  ticketId={resolvedTicketId}
                  ticketItemId={activeItem.itemId}
                  draftKey={`${draftKey}::${activeItem.itemId}`}
                  employeeId={employeeId}
                  attachments={activeItem.attachments}
                  onChange={(next) => updateActiveItem({ attachments: next })}
                  disabled={isSubmitting || isPeriodLocked}
                  isOffline={isCurrentlyOffline}
                  onEnsureTicketBeforeUpload={handleEnsureBeforeUpload}
                  label={`Bằng chứng cho mục: ${activeItem.itemTitle}`}
                />
              )}
            </div>
          )
        ) : isEmptyInvalidTicket ? (
          <div
            data-testid="empty-ticket-items-error"
            className="p-3.5 rounded-2xl border border-red-200 bg-red-50 text-red-800 text-xs space-y-1.5"
          >
            <div className="flex items-center gap-1.5 font-bold">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>Phiếu chưa có mục giải trình hợp lệ (EMPTY_TICKET_ITEMS)</span>
            </div>
            <p className="text-[11px] leading-relaxed">
              Hệ thống trả về danh sách mục giải trình trống cho phiếu này. Ứng dụng không tự tạo mục giả; vui lòng tải lại phiếu hoặc liên hệ quản trị viên.
            </p>
          </div>
        ) : effectiveSingleImmutable && isItemizedSingleMode && singleAuthoritativeItem ? (
          <div
            data-testid={`locked-item-panel-${singleAuthoritativeItem.itemId}`}
            className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-slate-900">
                {singleAuthoritativeItem.itemTitle ||
                  (singleAuthoritativeItem.itemType
                    ? getTicketItemTypeLabel(singleAuthoritativeItem.itemType)
                    : ticketTitle || getEmployeeTicketDisplayTitle(ticketType))}
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-200/80 text-slate-700 text-[10px] font-bold">
                <Lock className="w-3 h-3" />
                Đã gửi · Chỉ xem
              </span>
            </div>
            {exceptionCategory && (
              <div className="text-[11px] text-slate-600">
                Danh mục ngoại lệ:{" "}
                <strong className="text-slate-900">
                  {getExceptionCategoryEmployeeLabel(exceptionCategory)}
                </strong>
              </div>
            )}
            <div className="bg-white border border-slate-200 rounded-xl p-2.5 text-slate-800 leading-relaxed">
              {reason || "Không có nội dung."}
            </div>
            {attachments.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-[10px] font-bold text-slate-500 uppercase">
                  Bằng chứng đã nộp ({attachments.length})
                </span>
                {attachments.map((att) => (
                  <AttachmentPreviewCard
                    key={att.localId}
                    attachment={att}
                    readOnly
                    onPreview={(selected) =>
                      setPreviewReadOnlyAtt({
                        att: selected,
                        itemId: singleAuthoritativeItem.itemId,
                      })
                    }
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Single-Item Mode (serves LEGACY_SINGLE and ITEMIZED_SINGLE cleanly while preserving authoritative itemId) */}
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
              disabled={isSubmitting || effectiveSingleImmutable || isPeriodLocked}
            />

            {submissionMode === "EVIDENCE_EXCEPTION" && (
              <ExceptionCategorySelect
                variant="ATTENDANCE"
                value={exceptionCategory}
                onChange={(val) => {
                  setExceptionCategory(val);
                  setFormError(null);
                }}
                disabled={isSubmitting || effectiveSingleImmutable || isPeriodLocked}
              />
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-800 uppercase tracking-wide">
                Lý do giải trình <span className="text-red-500">*</span>
              </label>
              <textarea
                data-testid="single-reason-input"
                rows={3}
                value={reason}
                disabled={isSubmitting || effectiveSingleImmutable || isPeriodLocked}
                onChange={(e) => {
                  setReason(e.target.value);
                  setFormError(null);
                  setDraftSaveError(null);
                }}
                placeholder={
                  submissionMode === "EVIDENCE_EXCEPTION"
                    ? "Mô tả chi tiết sự cố khách quan và ngữ cảnh kèm bằng chứng..."
                    : "Nhập lý do giải trình rõ ràng..."
                }
                className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-900 focus:outline-none focus:border-[#558BAD] transition-all placeholder:text-slate-400 resize-none"
              />
            </div>

            {submissionMode === "EVIDENCE_EXCEPTION" && (
              <EvidenceUploader
                ticketId={resolvedTicketId}
                ticketItemId={activeSingleItemId}
                draftKey={activeSingleItemId ? `${draftKey}::${activeSingleItemId}` : draftKey}
                employeeId={employeeId}
                attachments={attachments}
                onChange={(next) => {
                  setAttachments(next);
                  setFormError(null);
                  setDraftSaveError(null);
                }}
                disabled={isSubmitting || effectiveSingleImmutable || isPeriodLocked}
                isOffline={isCurrentlyOffline}
                onEnsureTicketBeforeUpload={handleEnsureBeforeUpload}
              />
            )}

            {/* C01 + OB-08: Distinct Branch Commitment Confirmation for missing_both EVIDENCE_EXCEPTION */}
            {isMissingBothException && (
              <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl space-y-2">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div className="text-[11px] text-amber-950 leading-relaxed">
                    <p className="font-bold">
                      Xác nhận cam kết hướng xử lý (Thiếu cả giờ vào và giờ ra)
                    </p>
                    <p className="mt-0.5">
                      Khi gửi <strong>Yêu cầu xét công ngoại lệ</strong>, phiếu này sẽ chuyển sang hướng chờ Quản lý xét bổ sung công và{" "}
                      <strong>
                        có thể khóa nhánh Tạo nghỉ phép bổ sung
                      </strong>{" "}
                      theo quy tắc loại trừ lẫn nhau. Việc chỉ đính kèm tệp nháp chưa khóa nhánh cho đến khi bạn xác nhận và gửi thành công.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="missing-both-branch-confirm"
                  disabled={isSubmitting || effectiveSingleImmutable || isPeriodLocked}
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
                    Tôi đã hiểu và xác nhận cam kết gửi theo hướng Yêu cầu xét công ngoại lệ (chờ Quản lý duyệt, chưa tự động cộng giờ công).
                  </span>
                </button>
              </div>
            )}
          </>
        )}

        {/* Backend-derived minutes transparency note (Q01 / Source D) */}
        <p className="text-[10px] text-slate-500 leading-relaxed flex items-start gap-1.5 px-0.5">
          <Info className="w-3.5 h-3.5 text-[#558BAD] shrink-0 mt-0.5" />
          <span>{EMPLOYEE_COPY.BACKEND_DERIVED_MINUTES_NOTE}</span>
        </p>

        {/* Truthful Offline Draft Saved / Memory-Only Notice (amber — NEVER shown when SAVE_FAILED, R11-F11) */}
        {draftSavedNotice && !draftSaveError && (
          <div
            data-testid="offline-draft-saved-notice"
            data-storage-durability={draftDurability || "DURABLE_SAVED"}
            className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 font-semibold flex items-start gap-1.5"
          >
            {draftDurability === "MEMORY_ONLY" ? (
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            ) : (
              <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            )}
            <span>{draftSavedNotice}</span>
          </div>
        )}

        {/* R12-F03: Deferred local draft cleanup notice when server commit succeeded but local storage cleanup failed */}
        {cleanupReconciliationNotice && (
          <div
            data-testid="draft-cleanup-reconciliation-notice"
            data-cleanup-status="FAILED"
            className="p-2.5 bg-[#F0F6FA] border border-[#558BAD]/30 rounded-xl text-[11px] text-[#335770] font-semibold flex items-start gap-1.5"
          >
            <Info className="w-4 h-4 text-[#558BAD] shrink-0 mt-0.5" />
            <span>{cleanupReconciliationNotice}</span>
          </div>
        )}

        {/* Inline Error (including SAVE_FAILED and partial submit errors) */}
        {(formError || draftSaveError) && (
          <div
            data-testid="form-error-banner"
            data-storage-outcome={draftDurability || undefined}
            className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-[11px] text-red-700 font-semibold flex items-start gap-1.5"
          >
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{formError || draftSaveError}</span>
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
            data-testid="ticket-explanation-submit-btn"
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
            {isCurrentlyOffline ? (
              <WifiOff className="w-4 h-4" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>{isSubmitting ? "Đang gửi..." : resolvedSubmitLabel}</span>
          </button>
        </div>
      </form>

      {/* Shared Final Submission Confirmation Bottom Sheet (Q08) */}
      <FinalSubmissionConfirmSheet
        isOpen={isConfirmOpen}
        onClose={() => setIsConfirmOpen(false)}
        onConfirm={handleConfirmedSubmit}
        isSubmitting={isSubmitting}
        ticketTitle={ticketTitle || getEmployeeTicketDisplayTitle(ticketType)}
        shiftSummary={`${shiftName || "Ca làm việc"}${
          scheduledTimeStr ? ` · ${scheduledTimeStr}` : ""
        }${branchName ? ` · ${branchName}` : ""}`}
        workDateLabel={workDateLabel}
        items={confirmItems}
        extraSummaryNote={
          isMissingBothException
            ? "Bạn đã xác nhận cam kết gửi theo hướng Yêu cầu xét công ngoại lệ cho ca thiếu cả giờ vào và giờ ra."
            : null
        }
      />

      {/* Read-only preview modal for locked items inside multi-item form */}
      <EvidencePreviewModal
        attachment={previewReadOnlyAtt?.att || null}
        isOpen={Boolean(previewReadOnlyAtt)}
        onClose={() => setPreviewReadOnlyAtt(null)}
        readOnly
        expectedEmployeeId={employeeId}
        expectedTicketId={resolvedTicketId}
        expectedTicketItemId={previewReadOnlyAtt?.itemId ?? null}
      />
    </>
  );
}

