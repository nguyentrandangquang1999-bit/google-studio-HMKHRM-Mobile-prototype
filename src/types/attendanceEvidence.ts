/**
 * HMK HRM Mobile — Evidence-Based Attendance Exception Domain Types
 * Parent CR: HMK-HRM-ATT-EVIDENCE-001 (T02 & T06)
 * Plan Baseline: HMK-HRM-MOB-PLAN-ATT-EVIDENCE-R1.2 + R1.3 (OB-08, OB-10, G01, G02)
 *
 * GOVERNANCE INVARIANTS:
 * - D10: NEVER define TicketType = "EXCEPTION". Exception is a SubmissionMode / AttendanceTicketItem.
 * - OB-02: NO Employee manual Missing Time input fields (requestedReferenceInTime/OutTime).
 * - B05: Preserve existing 8 AttendanceTicketType values; use backendTicketTypeCode/deviationCode adapters (CONTRACT_PENDING).
 * - B06: Preserve existing 5 AttendanceTicketStatus values; active duplicate = PENDING.
 */

export type SubmissionMode = "REASON_ONLY" | "EVIDENCE_EXCEPTION";

export type ExceptionCategory =
  | "WIFI_ISSUE"
  | "POWER_OUTAGE"
  | "DEVICE_ISSUE"
  | "POLICY_ALLOWED_OTHER";

export type TravelIncidentCategory =
  | "FLAT_TIRE"
  | "TRAFFIC_ACCIDENT"
  | "POLICY_ALLOWED_TRAVEL_INCIDENT";

export type EvidenceFileCategory = "IMAGE" | "DOCUMENT" | "VIDEO";

/**
 * Only SERVER_VALIDATED qualifies for final submission (R1.1-B07).
 * UPLOADED alone is NOT sufficient.
 */
export type AttachmentUploadState =
  | "LOCAL_SELECTED"
  | "UPLOADING"
  | "UPLOAD_FAILED"
  | "UPLOADED"
  | "SERVER_VALIDATED"
  | "ATTACHED_TO_SUBMISSION";

export type EmployeeSubmissionState =
  | "NOT_SUBMITTED"
  | "DRAFT"
  | "WAITING_TO_SEND"
  | "UPLOADING"
  | "SUBMITTING"
  | "SUBMITTED"
  | "FAILED";

/**
 * Separated from AttendanceTicketStatus and AttendanceRegularizationState (R1.1-B03, R1.2-C01, OB-08).
 */
export type EmployeeResolutionIntent =
  | "UNDECIDED"
  | "EXPLANATION_REASON_ONLY"
  | "EXPLANATION_EVIDENCE_EXCEPTION"
  | "BACKDATED_LEAVE";

/**
 * Backend/Manager authoritative regularization state (D04). Read-only on Mobile.
 */
export type AttendanceRegularizationState =
  | "NOT_APPLICABLE"
  | "PENDING_MANAGER"
  | "NOT_ELIGIBLE_REASON_ONLY"
  | "REGULARIZED"
  | "REJECTED";

/**
 * Runtime discriminated outcome for Check-in commit (R1.2-B08).
 * NOT a persistent Ticket enum.
 */
export type CheckInCommitOutcome =
  | "NEW_PUNCH_COMMITTED"
  | "SAME_SHIFT_RESUMED"
  | "CHECK_IN_CONFLICT"
  | "CHECK_IN_REJECTED";

/**
 * System Closure Classification Integrity (R1.3-G02).
 * Must distinguish Employee Punch vs Auto-Checkout Threshold vs Standard Shift Overlap vs Other Transition.
 */
export type SystemClosureClassification =
  | "EMPLOYEE_PUNCH"
  | "AUTO_CHECKOUT_THRESHOLD"
  | "STANDARD_SHIFT_OVERLAP"
  | "AUTHORIZED_SHIFT_TRANSITION";

/**
 * Payable Resolution State (R1.3-OB-10).
 * Logical read-model state; Unknown/Pending is NEVER silently finalized as 0 or sess.hours.
 */
export type PayableResolutionState =
  | "RESOLVED"
  | "PENDING_REGULARIZATION"
  | "UNKNOWN";

/**
 * R1.5 Provenance Separation:
 * Distinguishes production Backend-resolved Payable decisions from
 * mock-seeded historical demo fixtures, pending regularization, and unknown state.
 */
export type PayableProvenance =
  | "BACKEND_RESOLVED"
  | "MOCK_SEEDED_HISTORICAL"
  | "PENDING_REGULARIZATION"
  | "UNKNOWN";

export type RawPunchStatus = "RECORDED" | "MISSING" | "UNAVAILABLE";

/**
 * Provenance-safe Raw Actual attendance facts (R1.1-B01, R1.2-B11, R1.3-G02).
 * NEVER populated from Employee manual input, Scheduled Time, fallback strings, or System Auto-Close.
 */
export interface RawAttendanceFacts {
  rawActualInTime: string | null;
  rawActualOutTime: string | null;
  rawInStatus: RawPunchStatus;
  rawOutStatus: RawPunchStatus;
  systemClosedAt?: string | null;
  closeSource?: SystemClosureClassification | null;
  /** Operational metadata for G02 STANDARD_SHIFT_OVERLAP (non-penalty closure) */
  overlapClosedByShiftId?: string | null;
  isOperationalNonPenaltyClosure?: boolean;
}

export type TicketItemViolationType =
  | "LATE_IN"
  | "EARLY_OUT"
  | "LATE_OUT"
  | "MISSING_IN"
  | "MISSING_OUT"
  | "MISSING_BOTH"
  | "SECURITY_VIOLATION"
  | "ADHOC_CONTEXT"
  | "EMBEDDED_MISSING_OUT";

/**
 * Server-derived time deviation / threshold read-only context (Q01 / Q02).
 * Frontend MUST NEVER fabricate threshold defaults or allow employee edits to
 * Approved In/Out, Payable Minutes, or claimedAdjustmentMinutes.
 */
export interface TimeDeviationContext {
  deviationType: "LATE_IN" | "EARLY_OUT" | "LATE_OUT";
  /** Backend-derived deviation duration in minutes (null/undefined if unavailable) */
  actualDeviationMinutes?: number | null;
  /** Backend-derived threshold in minutes (null/undefined if policy threshold is unresolved) */
  thresholdMinutes?: number | null;
  /**
   * Backend-derived Late Out OT eligible minutes:
   * EligibleOTMinutes = MAX(0, LateOutMinutes - LateOutThreshold).
   * Undefined/null when threshold or deviation is unavailable.
   */
  eligibleOtMinutes?: number | null;
  /** Indicates whether threshold/OT calculation came from resolved backend policy */
  isThresholdResolved?: boolean;
  /** Late Out OT approval policy — all-or-none Manager decision */
  otApprovalPolicy?: "ALL_OR_NONE";
}

export type MultiItemSubmissionContractStatus = "CONTRACT_PENDING";

export interface EvidenceAttachment {
  localId: string;
  /** Backend authoritative attachment ID (only populated by server / mock adapter) */
  attachmentId?: string;
  /** Bound authoritative ticketId; null only when stored in PROVISIONAL_UNBOUND Security Draft */
  ticketId: string | null;
  /** Optional TicketItem ownership binding for multi-item tickets (Q03) */
  ticketItemId?: string | null;
  employeeId: string;
  fileName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  category: EvidenceFileCategory;
  uploadState: AttachmentUploadState;
  uploadedAt?: string;
  validatedAt?: string;
  validationError?: string;
  previewUrl?: string;
  /** Authorized remote view/download URL returned by backend (never internal storage path) */
  authorizedAccessUrl?: string;
  /** Optional ISO expiry timestamp for presigned remote access URLs (F06) */
  authorizedAccessExpiresAt?: string;
  /** Flags whether a remote signed URL has expired or become inaccessible (Q05) */
  accessExpired?: boolean;
  localBlobKey?: string;
  /** Explicitly flags mock-simulated server validation (RULE 07) */
  isMockSimulated?: boolean;
}

export interface SubmissionSnapshot {
  submissionMode: SubmissionMode;
  exceptionCategory?: ExceptionCategory;
  reason: string;
  attachments: EvidenceAttachment[];
  submittedAt: string;
  resolutionBranchCommitted?: "ATTENDANCE_EXCEPTION_CONFIRMED" | null;
  /** Snapshot for Travel claims */
  travelSnapshot?: {
    segmentDirection: TravelSegmentDirection;
    sourceBranchName: string;
    destinationBranchName: string;
    costCenterBranchName: string;
    windowAuthority: TravelWindowAuthority;
    effectiveWindowMinutes: number;
    claimedTravelMinutes: number;
    hasIncident: boolean;
    incidentCategory?: TravelIncidentCategory;
    claimedExceptionMinutes: number;
    incidentReason?: string;
    unclaimedMinutes: number;
    totalRequestedMinutes: number;
  };
}

export interface AttendanceTicketItem {
  itemId: string;
  ticketId: string;
  idempotencyKey: string;
  /** Specific violation / item classification for multi-item & time-violation tickets (Q01/Q02/Q03) */
  itemType?: TicketItemViolationType;
  /** Optional business-friendly item display label */
  itemTitle?: string;
  /** Optional server-derived deviation/threshold read-only context (Q01/Q02) */
  deviationContext?: TimeDeviationContext | null;
  /** True when this item represents an embedded Missing Out inside an Ad-hoc ticket (Q02) */
  isEmbeddedMissingOut?: boolean;
  /** Optional non-penalty operational closure explanation (e.g. STANDARD_SHIFT_OVERLAP) */
  systemClosureNote?: string | null;
  submissionMode: SubmissionMode;
  submissionState: EmployeeSubmissionState;
  exceptionCategory?: ExceptionCategory;
  reason: string;
  attachments: EvidenceAttachment[];
  isImmutable: boolean;
  submittedAt?: string;
  submittedSnapshot?: SubmissionSnapshot;
  /** Explicit branch commitment timestamp for missing_both EVIDENCE_EXCEPTION (C01) */
  branchCommitmentConfirmedAt?: string | null;
}

export type TravelSegmentDirection = "A_TO_B" | "B_TO_A";

/**
 * 4 Travel Boundary Provenances (R1.2-B09).
 * REGULARIZED_BOUNDARY NEVER overwrites rawActualTime (which remains null).
 */
export type TravelBoundaryProvenance =
  | "RAW_ACTUAL_BOUNDARY"
  | "REGULARIZED_BOUNDARY"
  | "UNRESOLVED_BOUNDARY"
  | "INVALID_BOUNDARY";

/**
 * Logical Travel Eligibility States (R1.2-B09, R1.3-G01).
 * NOT_ELIGIBLE is evaluation-scoped and supports revalidation after Controlled Correction (G01).
 */
export type TravelEligibilityState =
  | "AWAITING_BOUNDARY_REGULARIZATION"
  | "READY_FOR_TRAVEL_RECONCILIATION"
  | "SUBMITTED_PENDING_MANAGER"
  | "NOT_ELIGIBLE"
  | "RESOLVED";

export type TravelWindowAuthority =
  | "RAW_ACTUAL_PAIR"
  | "BACKEND_AUTHORIZED_REGULARIZED"
  | "UNAVAILABLE";

export type AssignmentTrustOrigin =
  | "TRUSTED_REGISTRY"
  | "COMMITTED_ASSIGNMENT"
  | "CALLER_HINT";

export interface TravelBoundaryDescriptor {
  provenance: TravelBoundaryProvenance;
  /** Authoritative employee raw punch ("HH:mm" formatted in businessTimezone) or null. NEVER populated from Approved/Regularized time. */
  rawActualTime: string | null;
  /** Business-timezone calendar date ("dd/MM/yyyy") of raw punch for cross-midnight clarity (R1.7 V5-B03). */
  rawActualDate?: string | null;
  /** Full timezone-aware ISO datetime instant of raw punch for cross-midnight calculation (R1.5 V3-B06). */
  rawActualTimestamp?: string | null;
  /** Manager-approved regularized time ("HH:mm"), separate from Raw Actual. */
  regularizedTime?: string | null;
  /** Business-timezone calendar date ("dd/MM/yyyy") of regularized boundary. */
  regularizedDate?: string | null;
  /** Full timezone-aware ISO datetime instant of manager-regularized boundary (never overwrites Raw Actual). */
  regularizedTimestamp?: string | null;
  /** Business display timezone used to format local time/date (defaults to Asia/Ho_Chi_Minh). */
  displayTimeZone?: string;
  sourceTicketId?: string | null;
  systemClosedAt?: string | null;
  branchId?: string;
  branchName?: string;
}

export interface TravelDestinationShiftMeta {
  id: string;
  shiftName: string;
  timeStr: string;
  storeName: string;
  hours: number;
  branchId?: string;
}

export interface TravelEligibilityModel {
  segmentId: string;
  employeeId?: string;
  dispatchGroupId?: string;
  sourceShiftId?: string | null;
  destinationShiftId?: string | null;
  sourceAttendanceRecordId?: string | null;
  destinationAttendanceRecordId?: string | null;
  destinationShift?: TravelDestinationShiftMeta | null;
  segmentDirection: TravelSegmentDirection;
  sourceBranchId: string;
  sourceBranchName: string;
  destinationBranchId: string;
  destinationBranchName: string;
  /** Always equals Destination Branch (D10 / Section 13) */
  costCenterBranchId: string;
  costCenterBranchName: string;
  eligibilityState: TravelEligibilityState;
  sourceBoundary: TravelBoundaryDescriptor;
  destinationBoundary: TravelBoundaryDescriptor;
  windowAuthority: TravelWindowAuthority;
  /** Populated ONLY when windowAuthority === "RAW_ACTUAL_PAIR" */
  derivedActualAbsenceMinutes: number | null;
  /** Backend authoritative window (populated for RAW_ACTUAL_PAIR or BACKEND_AUTHORIZED_REGULARIZED) */
  authorizedTravelWindowMinutes: number | null;
  blockingReasonCode?: string | null;
  blockingMessage?: string | null;
  /** Revalidation sequence / revision for G01 Controlled Correction tracking */
  evaluationRevision: number;
  lastEvaluatedAt: string;
  revalidatedFromControlledCorrection?: boolean;
}

export interface TravelComponentClaim {
  travelSegmentId: string;
  dispatchGroupId?: string;
  segmentDirection: TravelSegmentDirection;
  sourceBranchId: string;
  sourceBranchName: string;
  destinationBranchId: string;
  destinationBranchName: string;
  /** Cost Center is always Destination Branch */
  costCenterBranchId: string;
  costCenterBranchName: string;
  eligibilityState: TravelEligibilityState;
  sourceBoundary: TravelBoundaryDescriptor;
  destinationBoundary: TravelBoundaryDescriptor;
  windowAuthority: TravelWindowAuthority;
  derivedActualAbsenceMinutes: number | null;
  authorizedTravelWindowMinutes: number | null;
  claimedTravelMinutes: number;
  hasIncident: boolean;
  incidentCategory?: TravelIncidentCategory;
  claimedExceptionMinutes: number;
  incidentReason?: string;
  incidentAttachments: EvidenceAttachment[];
  evaluationRevision?: number;
}

export type ManagerDecisionCode =
  | "APPROVE"
  | "REJECT_DEVIATION_ONLY"
  | "REJECT_FULL_TICKET";

export type TravelComponentDecision = "APPROVED_CLAIMED" | "REJECTED_ZERO" | "PENDING";

export interface TravelResolutionReadback {
  costCenterBranchId: string;
  costCenterBranchName: string;
  windowAuthority: TravelWindowAuthority;
  authorizedTravelWindowMinutes: number | null;
  claimedTravelMinutes: number;
  claimedExceptionMinutes: number;
  normalTravelDecision: TravelComponentDecision;
  approvedTravelMinutes: number;
  incidentDecision?: TravelComponentDecision;
  approvedIncidentMinutes?: number;
  totalApprovedTravelPayableMinutes: number;
  decidedBy?: string;
  decidedAt?: string;
  managerNote?: string;
  isMockSimulated?: boolean;
}

/**
 * Manager Three-Level Decision Readback (D08, D10). Read-only on Mobile.
 */
export interface TicketDecisionReadback {
  decisionCode: ManagerDecisionCode;
  regularizationState: AttendanceRegularizationState;
  /** Manager-approved missing boundaries (separate from Raw Actual) */
  approvedInTime?: string | null;
  approvedOutTime?: string | null;
  /** Authoritative backend payable adjustment (if disclosed) */
  payableAdjustmentMinutes?: number | null;
  /** True when REJECT_FULL_TICKET sets shift payable hours to 0 while preserving Raw Actual */
  nonPayableShiftOverride?: boolean;
  /** Confirms Raw Actual was preserved and Attendance Fact was NOT converted to ABSENT (D10) */
  attendanceFactPreserved?: boolean;
  travelEvaluatedIndependently?: boolean;
  decidedBy?: string;
  decidedAt?: string;
  managerNote?: string;
  travelResolution?: TravelResolutionReadback;
  /** Audit note if changed by Controlled Correction (D09 / G01) */
  controlledCorrectionNote?: string;
  isMockSimulated?: boolean;
}

export interface TicketPermissions {
  canUploadEvidence: boolean;
  canSubmitExplanation: boolean;
  canSubmitTravelClaim: boolean;
  /** OB-08: Authoritative flag for Backdated Leave eligibility (including after REASON_ONLY) */
  canRouteToBackdatedLeave: boolean;
  canCancelTicket: boolean;
}

export type OfflineDraftBindingState = "BOUND_TO_TICKET" | "PROVISIONAL_UNBOUND";
export type OfflineDraftType = "ATTENDANCE_EXPLANATION" | "TRAVEL_CLAIM";
export type OfflineDraftStatus = "DRAFT" | "WAITING_TO_SEND" | "FAILED";

export interface ProvisionalSecurityContext {
  employeeId: string;
  shiftId: string;
  shiftName: string;
  shiftTimeStr: string;
  storeName: string;
  hours: number;
  actionType: "CHECK_IN" | "CHECK_OUT";
  violationType: "GPS" | "WIFI" | "DEVICE";
  workDate: string;
}

export interface ProvisionalTravelContext {
  employeeId: string;
  travelSegmentId: string;
  dispatchGroupId?: string;
  segmentDirection: TravelSegmentDirection;
  sourceBranchId: string;
  sourceBranchName: string;
  destinationBranchId: string;
  destinationBranchName: string;
  destinationShift?: TravelDestinationShiftMeta | null;
  eligibilitySnapshot?: TravelEligibilityModel;
}

/**
 * Derived UI-only presentation state for multi-item sequential submission (F02).
 * NEVER persisted as a Backend Ticket status enum.
 */
export type DerivedMultiItemUiState =
  | "NOT_SUBMITTED"
  | "PARTIALLY_SUBMITTED"
  | "ALL_SUBMITTED";

/**
 * R11-F08 — Unified client/adapter TicketItem cardinality classification.
 * Ensures 1-item itemized tickets (`ticketItems.length === 1`) NEVER fall back to
 * legacy itemId-less submission and 0-item arrays (`ticketItems = []`) never fabricate an item.
 */
export type TicketItemCardinalityKind =
  | "LEGACY_SINGLE"
  | "ITEMIZED_SINGLE"
  | "ITEMIZED_MULTI"
  | "ITEMIZED_EMPTY_INVALID";

/**
 * R11-F11 — Client-side offline draft storage durability classification.
 * Logical presentation/persistence metadata ONLY — NEVER a persisted backend Ticket enum.
 */
export type OfflineStorageDurability =
  | "DURABLE_SAVED"
  | "MEMORY_ONLY"
  | "SAVE_FAILED";

export interface OfflineStorageSaveResult<T = void> {
  outcome: OfflineStorageDurability;
  record?: T;
  errorMessage?: string;
}

/**
 * R12-F02 / R12-F03 — Client-side post-commit draft cleanup lifecycle classification.
 * Preserves strict separation between authoritative server commit and local persistence cleanup.
 */
export type DraftCleanupLifecycleState =
  | "SERVER_COMMITTED"
  | "LOCAL_CLEANUP_COMPLETED"
  | "LOCAL_CLEANUP_FAILED";

export interface DraftCleanupResult {
  status: "CLEANED" | "SKIPPED" | "FAILED";
  lifecycleState: DraftCleanupLifecycleState;
  draftKey: string;
  cleanedDraft: boolean;
  cleanedBlobKeys: string[];
  remainingItemIds: string[];
  errorMessage?: string;
}

/**
 * Per-item offline draft entry inside a multi-item OfflineDraftRecord (F01).
 * Preserves item identity, mode, reason, category, isolated attachments, and stable idempotencyKey.
 */
export interface OfflineDraftItemPayload {
  itemId: string;
  itemType?: TicketItemViolationType;
  submissionMode: SubmissionMode;
  exceptionCategory?: ExceptionCategory;
  reason: string;
  attachments: EvidenceAttachment[];
  idempotencyKey: string;
  status: OfflineDraftStatus;
  lastErrorCode?: string;
  lastErrorMessage?: string;
}

export interface OfflineDraftRecord {
  draftKey: string;
  bindingState: OfflineDraftBindingState;
  /** Null ONLY when bindingState === "PROVISIONAL_UNBOUND" (B10). NEVER a fake backend ticketId. */
  ticketId: string | null;
  provisionalContextKey?: string;
  securityContext?: ProvisionalSecurityContext;
  travelContext?: ProvisionalTravelContext;
  employeeId: string;
  draftType: OfflineDraftType;
  idempotencyKey: string;
  /** Stable idempotency key for Stage-1 ensureSecurityTicket / ensureTravelTicket (B04/B10) */
  ensureIdempotencyKey?: string;
  payload: {
    submissionMode?: SubmissionMode;
    exceptionCategory?: ExceptionCategory;
    reason?: string;
    branchCommitmentConfirmed?: boolean;
    attachments: EvidenceAttachment[];
    /** F01: Multi-item offline draft entries (additive; single-item and Travel drafts remain untouched) */
    items?: OfflineDraftItemPayload[];
    // Travel claim fields
    travelSegmentId?: string;
    dispatchGroupId?: string;
    segmentDirection?: TravelSegmentDirection;
    claimedTravelMinutes?: number;
    hasIncident?: boolean;
    incidentCategory?: TravelIncidentCategory;
    claimedExceptionMinutes?: number;
    incidentReason?: string;
  };
  localBlobKeys: string[];
  status: OfflineDraftStatus;
  /** R11-F11: Client-side persistence durability outcome for truthful UI reporting */
  storageDurability?: Exclude<OfflineStorageDurability, "SAVE_FAILED">;
  /** R12-F01: Strictly monotonic in-session logical revision counter for deterministic conflict resolution */
  sessionRevision?: number;
  updatedAt: string;
  retryCount: number;
  lastErrorCode?: string;
  lastErrorMessage?: string;
}

/**
 * Backend deviation adapter code (B05 — CONTRACT_PENDING).
 * Allows displaying Late In / Early Out / Late Out / Ad-hoc / Outbound Travel
 * without inventing unapproved persistent AttendanceTicketType values.
 */
export type BackendDeviationCode =
  | "LATE_IN"
  | "EARLY_OUT"
  | "LATE_OUT"
  | "ADHOC_ATTENDANCE"
  | "TRAVEL_DISPATCH_OUTBOUND";

export const EXCEPTION_CATEGORY_OPTIONS: {
  value: ExceptionCategory;
  label: string;
  description: string;
}[] = [
  {
    value: "WIFI_ISSUE",
    label: "Sự cố Wi-Fi / Mạng cửa hàng",
    description: "Wi-Fi cửa hàng mất kết nối, đổi mật khẩu hoặc sai BSSID",
  },
  {
    value: "POWER_OUTAGE",
    label: "Mất điện tại cửa hàng",
    description: "Cúp điện làm gián đoạn thiết bị hoặc router mạng",
  },
  {
    value: "DEVICE_ISSUE",
    label: "Sự cố thiết bị chấm công",
    description: "Lỗi ứng dụng, lỗi phần cứng hoặc đổi thiết bị chưa kịp duyệt",
  },
  {
    value: "POLICY_ALLOWED_OTHER",
    label: "Ngoại lệ khác theo quy định",
    description: "Các trường hợp ngoại lệ hợp lệ khác được quy định trong chính sách HMK",
  },
];

export const TRAVEL_INCIDENT_CATEGORY_OPTIONS: {
  value: TravelIncidentCategory;
  label: string;
  description: string;
}[] = [
  {
    value: "FLAT_TIRE",
    label: "Hư hỏng xe / Thủng lốp",
    description: "Xe gặp sự cố kỹ thuật trên đường di chuyển giữa 2 chi nhánh",
  },
  {
    value: "TRAFFIC_ACCIDENT",
    label: "Sự cố / Tai nạn giao thông",
    description: "Va chạm giao thông hoặc ùn tắc nghiêm trọng do tai nạn",
  },
  {
    value: "POLICY_ALLOWED_TRAVEL_INCIDENT",
    label: "Sự cố di chuyển khác theo quy định",
    description: "Sự cố khách quan hợp lệ khác trong quá trình điều động",
  },
];

export const TICKET_TYPE_DISPLAY_LABELS: Record<string, string> = {
  missing_both: "Thiếu dữ liệu chấm công (Missing Both)",
  missing_check_in: "Thiếu Check-in (Missing Check-In)",
  missing_checkout: "Thiếu Check-out (Missing Check-Out)",
  forgot_in: "Thiếu Check-in",
  forgot_out: "Thiếu Check-out",
  device_error: "Báo lỗi thiết bị chấm công",
  security_violation: "Phiếu giải trình bảo mật chấm công",
  travel_return: "Khai báo thời gian di chuyển",
  // Adapter-level deviation labels (NOT persistent AttendanceTicketType)
  LATE_IN: "Giải trình đi trễ (Late In)",
  EARLY_OUT: "Giải trình về sớm (Early Out)",
  LATE_OUT: "Giải trình ra trễ (Late Out)",
  ADHOC_ATTENDANCE: "Giải trình chấm công ca đột xuất",
  TRAVEL_DISPATCH_OUTBOUND: "Khai báo di chuyển điều động (A → B)",
};

export const MANAGER_DECISION_META: Record<
  ManagerDecisionCode,
  { label: string; badgeClass: string; summary: string }
> = {
  APPROVE: {
    label: "Quản lý đã duyệt (APPROVE)",
    badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    summary: "Yêu cầu giải trình / xét công ngoại lệ đã được Quản lý phê duyệt theo quyết định hệ thống.",
  },
  REJECT_DEVIATION_ONLY: {
    label: "Từ chối phần ngoại lệ (REJECT_DEVIATION_ONLY)",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    summary: "Quản lý từ chối phần miễn trừ/ngoại lệ; công ca vẫn được tính theo dữ liệu chấm công thực tế (Raw Actual).",
  },
  REJECT_FULL_TICKET: {
    label: "Từ chối toàn bộ công ca (REJECT_FULL_TICKET)",
    badgeClass: "bg-red-50 text-red-700 border-red-200",
    summary: "Giờ công tính lương của bản ghi ca này = 0. Dữ liệu chấm công thực tế (Raw Actual) vẫn được bảo toàn, không tự chuyển thành Vắng mặt (ABSENT), và thời gian di chuyển (Travel) được xét độc lập.",
  },
};

export function getTicketDisplayTitle(
  type: string,
  deviationCode?: BackendDeviationCode | string,
  violationType?: string
): string {
  if (deviationCode && TICKET_TYPE_DISPLAY_LABELS[deviationCode]) {
    return TICKET_TYPE_DISPLAY_LABELS[deviationCode];
  }
  if (type === "security_violation" && violationType) {
    const vLabel =
      violationType === "GPS"
        ? "GPS / Vị trí"
        : violationType === "WIFI"
        ? "Wi-Fi / BSSID"
        : "Thiết bị";
    return `Giải trình bảo mật (${vLabel})`;
  }
  return TICKET_TYPE_DISPLAY_LABELS[type] || "Giải trình chấm công";
}
