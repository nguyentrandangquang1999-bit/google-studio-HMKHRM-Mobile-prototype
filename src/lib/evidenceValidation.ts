/**
 * Pure Domain Validators & Travel/Payable Math for CR HMK-HRM-ATT-EVIDENCE-001
 * Covers: D01–D10, R1.1-B01..B07, R1.2-B08..B11, R1.2-C01, R1.3 OB-08/OB-10/G01/G02
 */

import type {
  AssignmentTrustOrigin,
  AttendanceTicketItem,
  DerivedMultiItemUiState,
  EvidenceAttachment,
  EvidenceFileCategory,
  ExceptionCategory,
  PayableProvenance,
  PayableResolutionState,
  SubmissionMode,
  SystemClosureClassification,
  TicketItemCardinalityKind,
  TimeDeviationContext,
  TravelBoundaryDescriptor,
  TravelEligibilityModel,
  TravelIncidentCategory,
  TravelSegmentDirection,
  TravelWindowAuthority,
} from "@/types/attendanceEvidence";

/** Strictly < 5 MB (5,242,880 bytes). A file of exactly 5,242,880 bytes is REJECTED. */
export const MAX_EVIDENCE_SIZE_BYTES = 5 * 1024 * 1024;

export const EVIDENCE_ALLOWLIST: Record<
  EvidenceFileCategory,
  { extensions: string[]; mimeTypes: string[] }
> = {
  IMAGE: {
    extensions: [".jpg", ".jpeg", ".png", ".webp", ".heic"],
    mimeTypes: ["image/jpeg", "image/png", "image/webp", "image/heic"],
  },
  DOCUMENT: {
    extensions: [".pdf", ".doc", ".docx"],
    mimeTypes: [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ],
  },
  VIDEO: {
    extensions: [".mp4", ".mov", ".webm"],
    mimeTypes: ["video/mp4", "video/quicktime", "video/webm"],
  },
};

export const EVIDENCE_ACCEPT_STRING = [
  ...EVIDENCE_ALLOWLIST.IMAGE.extensions,
  ...EVIDENCE_ALLOWLIST.DOCUMENT.extensions,
  ...EVIDENCE_ALLOWLIST.VIDEO.extensions,
].join(",");

export interface FileValidationResult {
  valid: boolean;
  category?: EvidenceFileCategory;
  extension?: string;
  errorCode?: "FILE_TOO_LARGE" | "UNSUPPORTED_EXTENSION" | "UNSUPPORTED_MIME" | "MIME_EXTENSION_MISMATCH" | "EMPTY_FILE";
  errorMessage?: string;
}

export function extractFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf(".");
  if (idx < 0) return "";
  return fileName.slice(idx).toLowerCase();
}

export function detectCategoryByExtension(ext: string): EvidenceFileCategory | null {
  for (const cat of Object.keys(EVIDENCE_ALLOWLIST) as EvidenceFileCategory[]) {
    if (EVIDENCE_ALLOWLIST[cat].extensions.includes(ext)) {
      return cat;
    }
  }
  return null;
}

export function detectCategoryByMime(mime: string): EvidenceFileCategory | null {
  const normalized = mime.trim().toLowerCase();
  for (const cat of Object.keys(EVIDENCE_ALLOWLIST) as EvidenceFileCategory[]) {
    if (EVIDENCE_ALLOWLIST[cat].mimeTypes.includes(normalized)) {
      return cat;
    }
  }
  return null;
}

export function validateEvidenceFile(file: {
  name: string;
  type: string;
  size: number;
}): FileValidationResult {
  if (file.size <= 0) {
    return {
      valid: false,
      errorCode: "EMPTY_FILE",
      errorMessage: "Tệp đính kèm trống (0 bytes). Vui lòng chọn tệp hợp lệ.",
    };
  }

  // Strict < 5 MB rule: >= 5,242,880 bytes is rejected
  if (file.size >= MAX_EVIDENCE_SIZE_BYTES) {
    return {
      valid: false,
      errorCode: "FILE_TOO_LARGE",
      errorMessage: "Dung lượng mỗi tệp phải nhỏ hơn 5 MB (tối đa < 5 MB).",
    };
  }

  const ext = extractFileExtension(file.name);
  const extCategory = detectCategoryByExtension(ext);
  if (!extCategory) {
    return {
      valid: false,
      extension: ext,
      errorCode: "UNSUPPORTED_EXTENSION",
      errorMessage: `Định dạng tệp (${ext || "không rõ"}) không được hỗ trợ. Chỉ chấp nhận Ảnh, PDF/DOC/DOCX, hoặc Video (MP4/MOV/WEBM).`,
    };
  }

  const mime = (file.type || "").trim().toLowerCase();
  if (!mime) {
    return {
      valid: false,
      extension: ext,
      errorCode: "UNSUPPORTED_MIME",
      errorMessage: "Không xác định được loại MIME của tệp. Vui lòng chọn tệp hợp lệ.",
    };
  }

  const mimeCategory = detectCategoryByMime(mime);
  if (!mimeCategory) {
    return {
      valid: false,
      extension: ext,
      errorCode: "UNSUPPORTED_MIME",
      errorMessage: `Loại tệp (${mime}) không thuộc danh mục cho phép.`,
    };
  }

  if (mimeCategory !== extCategory) {
    return {
      valid: false,
      extension: ext,
      errorCode: "MIME_EXTENSION_MISMATCH",
      errorMessage: "Đuôi tệp không khớp với định dạng nội dung thực tế (MIME mismatch).",
    };
  }

  return {
    valid: true,
    category: extCategory,
    extension: ext,
  };
}

/**
 * R1.1-B07 + HH-780 R1.1 F05:
 * ONLY SERVER_VALIDATED attachments are eligible for submission.
 * Enforces employee, ticket, and (when applicable) TicketItem ownership binding.
 */
export function isAttachmentSubmissionEligible(
  attachment: EvidenceAttachment,
  expectedTicketId?: string | null,
  expectedEmployeeId?: string,
  expectedTicketItemId?: string | null
): boolean {
  if (attachment.uploadState !== "SERVER_VALIDATED") {
    return false;
  }
  if (!attachment.attachmentId) {
    return false;
  }
  if (attachment.sizeBytes >= MAX_EVIDENCE_SIZE_BYTES || attachment.sizeBytes <= 0) {
    return false;
  }
  if (expectedTicketId && attachment.ticketId !== expectedTicketId) {
    return false;
  }
  if (expectedEmployeeId && attachment.employeeId !== expectedEmployeeId) {
    return false;
  }
  if (expectedTicketItemId) {
    if (attachment.ticketItemId !== expectedTicketItemId) {
      return false;
    }
  } else if (expectedTicketItemId === null && attachment.ticketItemId) {
    return false;
  }
  return true;
}

export interface ExplanationValidationInput {
  ticketType: string;
  ticketId: string | null;
  /** Optional TicketItem ID for multi-item attachment ownership enforcement (F05) */
  ticketItemId?: string | null;
  employeeId: string;
  submissionMode: SubmissionMode;
  exceptionCategory?: ExceptionCategory;
  reason: string;
  attachments: EvidenceAttachment[];
  isImmutable?: boolean;
  isPeriodLocked?: boolean;
  /** C01: Explicit branch confirmation required for missing_both + EVIDENCE_EXCEPTION */
  branchCommitmentConfirmed?: boolean;
  /** When saving offline provisional/local draft, allow unvalidated local blobs */
  isOfflineDraftSave?: boolean;
}

export interface ValidationOutcome {
  valid: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export function validateExplanationSubmission(
  input: ExplanationValidationInput
): ValidationOutcome {
  if (input.isImmutable) {
    return {
      valid: false,
      errorCode: "ALREADY_SUBMITTED",
      errorMessage: "Giải trình đã được gửi và khóa bất biến, không thể chỉnh sửa hoặc gửi lại.",
    };
  }

  if (input.isPeriodLocked) {
    return {
      valid: false,
      errorCode: "PERIOD_LOCKED",
      errorMessage: "Kỳ công đã khóa. Không thể gửi giải trình cho phiếu này.",
    };
  }

  if (!input.reason || !input.reason.trim()) {
    return {
      valid: false,
      errorCode: "REASON_REQUIRED",
      errorMessage: "Vui lòng nhập lý do giải trình.",
    };
  }

  if (input.submissionMode === "EVIDENCE_EXCEPTION") {
    const ALLOWED_EXCEPTION_CATEGORIES: ReadonlySet<string> = new Set([
      "WIFI_ISSUE",
      "POWER_OUTAGE",
      "DEVICE_ISSUE",
      "POLICY_ALLOWED_OTHER",
    ]);
    if (
      !input.exceptionCategory ||
      !ALLOWED_EXCEPTION_CATEGORIES.has(input.exceptionCategory)
    ) {
      return {
        valid: false,
        errorCode: "CATEGORY_REQUIRED",
        errorMessage: "Vui lòng chọn danh mục ngoại lệ hợp lệ.",
      };
    }

    // C01: Explicit branch commitment confirmation for missing_both EVIDENCE_EXCEPTION
    if (input.ticketType === "missing_both" && !input.branchCommitmentConfirmed) {
      return {
        valid: false,
        errorCode: "BRANCH_CONFIRMATION_REQUIRED",
        errorMessage:
          "Vui lòng xác nhận cam kết chọn hướng Yêu cầu xét công ngoại lệ (có thể khóa nhánh Tạo nghỉ phép đột xuất) trước khi gửi.",
      };
    }

    if (input.attachments.length === 0) {
      return {
        valid: false,
        errorCode: "EVIDENCE_REQUIRED",
        errorMessage: "Yêu cầu xét công ngoại lệ bắt buộc tối thiểu 1 bằng chứng hợp lệ (< 5 MB).",
      };
    }

    if (!input.isOfflineDraftSave) {
      const hasUploading = input.attachments.some((a) => a.uploadState === "UPLOADING");
      if (hasUploading) {
        return {
          valid: false,
          errorCode: "EVIDENCE_UPLOADING",
          errorMessage: "Đang tải lên bằng chứng. Vui lòng đợi hoàn tất trước khi gửi.",
        };
      }

      const hasFailed = input.attachments.some((a) => a.uploadState === "UPLOAD_FAILED");
      if (hasFailed) {
        return {
          valid: false,
          errorCode: "EVIDENCE_UPLOAD_FAILED",
          errorMessage: "Có tệp tải lên thất bại. Vui lòng thử lại hoặc xóa tệp lỗi trước khi gửi.",
        };
      }

      const hasUnvalidated = input.attachments.some(
        (a) => a.uploadState === "UPLOADED" || a.uploadState === "LOCAL_SELECTED"
      );
      if (hasUnvalidated) {
        return {
          valid: false,
          errorCode: "ATTACHMENT_NOT_VALIDATED",
          errorMessage:
            "Bằng chứng chưa đạt trạng thái xác thực máy chủ (SERVER_VALIDATED). Chưa thể gửi yêu cầu.",
        };
      }

      const allEligible = input.attachments.every((a) =>
        isAttachmentSubmissionEligible(
          a,
          input.ticketId,
          input.employeeId,
          input.ticketItemId
        )
      );
      if (!allEligible) {
        return {
          valid: false,
          errorCode: "ATTACHMENT_BINDING_INVALID",
          errorMessage:
            "Bằng chứng chưa khớp đúng mã phiếu, mục giải trình hoặc chủ sở hữu. Vui lòng kiểm tra lại tệp đính kèm.",
        };
      }
    }
  }

  return { valid: true };
}

/**
 * Parse "HH:mm" safely into minutes from midnight. Returns null if invalid.
 */
export function parseHHmmToMinutes(timeStr?: string | null): number | null {
  if (!timeStr) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
}

/** Policy ceiling (24h = 1440m) for cross-midnight raw travel window calculation */
export const MAX_RAW_TRAVEL_WINDOW_MINUTES = 24 * 60;

/**
 * V4-B05: Requires explicit timezone indicator (trailing `Z` or `+/-HH:mm`).
 * Rejects offset-less local datetime strings like "2026-11-27T23:45:00".
 */
const TZ_AWARE_ISO_DATETIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

export function isTimezoneAwareIsoTimestamp(value?: string | null): boolean {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || !TZ_AWARE_ISO_DATETIME_REGEX.test(trimmed)) {
    return false;
  }
  return !Number.isNaN(Date.parse(trimmed));
}

/**
 * B04, B09, V3-B06 & V4-B05: Computes derivedActualAbsenceMinutes ONLY when BOTH boundaries
 * are valid RAW_ACTUAL_BOUNDARY points.
 * - `rawActualTimestamp` strings MUST carry an explicit timezone (`Z` or `+/-HH:mm`).
 *   Ambiguous offset-less datetime strings are rejected (`null`).
 * - NEVER blindly add 24h when only `HH:mm` without date/timezone is provided.
 * - Returns null on invalid chronology (dst <= src) or exceeding policy window (> 24h).
 */
export function computeDerivedActualAbsenceMinutes(
  sourceBoundary: TravelBoundaryDescriptor,
  destinationBoundary: TravelBoundaryDescriptor
): number | null {
  if (
    sourceBoundary.provenance !== "RAW_ACTUAL_BOUNDARY" ||
    destinationBoundary.provenance !== "RAW_ACTUAL_BOUNDARY"
  ) {
    return null;
  }

  const hasSrcTs = Boolean(sourceBoundary.rawActualTimestamp && sourceBoundary.rawActualTimestamp.trim());
  const hasDstTs = Boolean(destinationBoundary.rawActualTimestamp && destinationBoundary.rawActualTimestamp.trim());

  if (hasSrcTs && hasDstTs) {
    const srcRaw = sourceBoundary.rawActualTimestamp!.trim();
    const dstRaw = destinationBoundary.rawActualTimestamp!.trim();
    if (!isTimezoneAwareIsoTimestamp(srcRaw) || !isTimezoneAwareIsoTimestamp(dstRaw)) {
      return null;
    }
    const srcMs = Date.parse(srcRaw);
    const dstMs = Date.parse(dstRaw);
    if (Number.isNaN(srcMs) || Number.isNaN(dstMs) || dstMs <= srcMs) {
      return null;
    }
    const diffMinutes = Math.round((dstMs - srcMs) / 60000);
    if (diffMinutes <= 0 || diffMinutes > MAX_RAW_TRAVEL_WINDOW_MINUTES) {
      return null;
    }
    return diffMinutes;
  }

  // Reject mixed instant + date-less HH:mm pairs to avoid ambiguous cross-day math
  if (hasSrcTs !== hasDstTs) {
    return null;
  }

  // Same-day HH:mm-only fallback (never adds 24h for cross-midnight without full instants)
  const srcMins = parseHHmmToMinutes(sourceBoundary.rawActualTime);
  const dstMins = parseHHmmToMinutes(destinationBoundary.rawActualTime);
  if (srcMins === null || dstMins === null || dstMins < srcMins) {
    return null;
  }
  return dstMins - srcMins;
}

/**
 * B09: Resolves the effective travel ceiling without assuming raw subtraction applies
 * identically to regularized boundaries.
 */
export function resolveEffectiveTravelWindow(eligibility: TravelEligibilityModel): {
  windowAuthority: TravelWindowAuthority;
  effectiveWindowMinutes: number | null;
} {
  if (eligibility.eligibilityState !== "READY_FOR_TRAVEL_RECONCILIATION") {
    return { windowAuthority: "UNAVAILABLE", effectiveWindowMinutes: null };
  }

  if (eligibility.windowAuthority === "RAW_ACTUAL_PAIR") {
    const derived =
      eligibility.derivedActualAbsenceMinutes ??
      computeDerivedActualAbsenceMinutes(
        eligibility.sourceBoundary,
        eligibility.destinationBoundary
      );
    if (derived === null || derived <= 0) {
      return { windowAuthority: "UNAVAILABLE", effectiveWindowMinutes: null };
    }
    return { windowAuthority: "RAW_ACTUAL_PAIR", effectiveWindowMinutes: derived };
  }

  if (eligibility.windowAuthority === "BACKEND_AUTHORIZED_REGULARIZED") {
    const authorized = eligibility.authorizedTravelWindowMinutes;
    if (authorized === null || authorized === undefined || authorized <= 0) {
      return { windowAuthority: "UNAVAILABLE", effectiveWindowMinutes: null };
    }
    return {
      windowAuthority: "BACKEND_AUTHORIZED_REGULARIZED",
      effectiveWindowMinutes: authorized,
    };
  }

  return { windowAuthority: "UNAVAILABLE", effectiveWindowMinutes: null };
}

export interface TravelSummaryRows {
  normalTravelMinutes: number;
  incidentExceptionMinutes: number;
  unclaimedMinutes: number;
  totalRequestedMinutes: number;
  isOverclaimed: boolean;
}

export function computeTravelSummaryRows(
  effectiveWindowMinutes: number | null,
  claimedTravelMinutes: number,
  hasIncident: boolean,
  claimedExceptionMinutes: number
): TravelSummaryRows {
  const safeNormal = Math.max(0, Math.floor(Number.isFinite(claimedTravelMinutes) ? claimedTravelMinutes : 0));
  const safeIncident = hasIncident
    ? Math.max(0, Math.floor(Number.isFinite(claimedExceptionMinutes) ? claimedExceptionMinutes : 0))
    : 0;
  const totalRequestedMinutes = safeNormal + safeIncident;
  const windowCap = effectiveWindowMinutes ?? 0;
  const isOverclaimed = effectiveWindowMinutes !== null && totalRequestedMinutes > windowCap;
  const unclaimedMinutes =
    effectiveWindowMinutes !== null ? Math.max(0, windowCap - totalRequestedMinutes) : 0;

  return {
    normalTravelMinutes: safeNormal,
    incidentExceptionMinutes: safeIncident,
    unclaimedMinutes,
    totalRequestedMinutes,
    isOverclaimed,
  };
}

export interface TravelClaimValidationInput {
  eligibility: TravelEligibilityModel;
  ticketId: string | null;
  employeeId: string;
  claimedTravelMinutes: number;
  hasIncident: boolean;
  incidentCategory?: TravelIncidentCategory;
  claimedExceptionMinutes: number;
  incidentReason?: string;
  incidentAttachments: EvidenceAttachment[];
  isImmutable?: boolean;
  isOfflineDraftSave?: boolean;
}

export function validateTravelClaim(input: TravelClaimValidationInput): ValidationOutcome {
  if (input.isImmutable) {
    return {
      valid: false,
      errorCode: "ALREADY_SUBMITTED",
      errorMessage: "Khai báo di chuyển đã được gửi và khóa bất biến.",
    };
  }

  if (input.eligibility.eligibilityState === "AWAITING_BOUNDARY_REGULARIZATION") {
    return {
      valid: false,
      errorCode: "AWAITING_BOUNDARY_REGULARIZATION",
      errorMessage:
        "Thiếu mốc chấm công hợp lệ cho chặng di chuyển. Vui lòng hoàn tất giải trình/bổ sung mốc chấm công thiếu trước khi xét di chuyển.",
    };
  }

  if (input.eligibility.eligibilityState === "NOT_ELIGIBLE") {
    return {
      valid: false,
      errorCode: "TRAVEL_NOT_ELIGIBLE",
      errorMessage:
        input.eligibility.blockingMessage ||
        "Chặng di chuyển hiện chưa đủ điều kiện xét theo quyết định mới nhất từ hệ thống.",
    };
  }

  if (
    input.eligibility.eligibilityState === "RESOLVED" ||
    input.eligibility.eligibilityState === "SUBMITTED_PENDING_MANAGER"
  ) {
    return {
      valid: false,
      errorCode: "ALREADY_SUBMITTED",
      errorMessage: "Khai báo di chuyển này đã được gửi và khóa bất biến.",
    };
  }

  const { effectiveWindowMinutes } = resolveEffectiveTravelWindow(input.eligibility);
  if (effectiveWindowMinutes === null || effectiveWindowMinutes <= 0) {
    return {
      valid: false,
      errorCode: "MISSING_BOUNDARY_WINDOW",
      errorMessage: "Chưa có khung thời gian di chuyển hợp lệ từ hệ thống.",
    };
  }

  if (!Number.isFinite(input.claimedTravelMinutes) || input.claimedTravelMinutes < 0) {
    return {
      valid: false,
      errorCode: "NEGATIVE_TRAVEL_MINUTES",
      errorMessage: "Thời gian di chuyển thông thường không được âm.",
    };
  }

  const effectiveIncidentMinutes = input.hasIncident ? input.claimedExceptionMinutes : 0;
  if (!Number.isFinite(effectiveIncidentMinutes) || effectiveIncidentMinutes < 0) {
    return {
      valid: false,
      errorCode: "NEGATIVE_INCIDENT_MINUTES",
      errorMessage: "Thời gian ngoại lệ sự cố không được âm.",
    };
  }

  if (!input.hasIncident && input.claimedTravelMinutes <= 0) {
    return {
      valid: false,
      errorCode: "ZERO_TRAVEL_CLAIM",
      errorMessage: "Vui lòng nhập thời gian di chuyển đề nghị lớn hơn 0 phút.",
    };
  }

  if (input.claimedTravelMinutes + effectiveIncidentMinutes > effectiveWindowMinutes) {
    return {
      valid: false,
      errorCode: "OVERCLAIM_EXCEEDS_WINDOW",
      errorMessage: `Tổng thời gian đề nghị (${input.claimedTravelMinutes + effectiveIncidentMinutes} phút) không được vượt quá khung thời gian hợp lệ (${effectiveWindowMinutes} phút).`,
    };
  }

  if (input.hasIncident) {
    if (!input.incidentCategory) {
      return {
        valid: false,
        errorCode: "INCIDENT_CATEGORY_REQUIRED",
        errorMessage: "Vui lòng chọn danh mục sự cố di chuyển.",
      };
    }

    if (input.claimedExceptionMinutes <= 0) {
      return {
        valid: false,
        errorCode: "INCIDENT_MINUTES_REQUIRED",
        errorMessage: "Khi có sự cố di chuyển, thời gian ngoại lệ sự cố phải lớn hơn 0 phút.",
      };
    }

    if (!input.incidentReason || !input.incidentReason.trim()) {
      return {
        valid: false,
        errorCode: "INCIDENT_REASON_REQUIRED",
        errorMessage: "Vui lòng nhập mô tả lý do sự cố di chuyển.",
      };
    }

    if (input.incidentAttachments.length === 0) {
      return {
        valid: false,
        errorCode: "MISSING_INCIDENT_EVIDENCE",
        errorMessage: "Sự cố di chuyển bắt buộc tối thiểu 1 bằng chứng hợp lệ (< 5 MB).",
      };
    }

    if (!input.isOfflineDraftSave) {
      const hasPendingOrFailed = input.incidentAttachments.some(
        (a) => a.uploadState !== "SERVER_VALIDATED"
      );
      if (hasPendingOrFailed) {
        return {
          valid: false,
          errorCode: "ATTACHMENT_NOT_VALIDATED",
          errorMessage:
            "Bằng chứng sự cố di chuyển phải đạt trạng thái SERVER_VALIDATED trước khi gửi.",
        };
      }

      const allEligible = input.incidentAttachments.every((a) =>
        isAttachmentSubmissionEligible(a, input.ticketId, input.employeeId)
      );
      if (!allEligible) {
        return {
          valid: false,
          errorCode: "ATTACHMENT_BINDING_INVALID",
          errorMessage: "Bằng chứng sự cố không khớp mã phiếu hoặc nhân viên.",
        };
      }
    }
  }

  return { valid: true };
}

export function buildBoundDraftKey(employeeId: string, ticketId: string): string {
  return `${employeeId}::${ticketId}`;
}

export function buildProvisionalSecurityDraftKey(params: {
  employeeId: string;
  shiftId: string;
  actionType: "CHECK_IN" | "CHECK_OUT";
  violationType: "GPS" | "WIFI" | "DEVICE";
  workDate: string;
}): string {
  return `provisional::${params.employeeId}::${params.shiftId}::${params.actionType}::${params.violationType}::${params.workDate}`;
}

export function buildProvisionalTravelDraftKey(employeeId: string, segmentId: string): string {
  return `provisional-travel::${employeeId}::${segmentId}`;
}

export function buildTravelDraftKey(
  employeeId: string,
  segmentId: string,
  ticketId?: string | null
): string {
  return ticketId
    ? buildBoundDraftKey(employeeId, ticketId)
    : buildProvisionalTravelDraftKey(employeeId, segmentId);
}

export function isSystemGeneratedAttendanceTicket(type: string): boolean {
  return (
    type === "missing_both" ||
    type === "missing_check_in" ||
    type === "missing_checkout" ||
    type === "forgot_in" ||
    type === "forgot_out" ||
    type === "security_violation" ||
    type === "travel_return"
  );
}

/**
 * G02: Determines whether a session closure should be treated as a true Employee Raw Actual Out
 * or a System Closure without fabricated Raw Actual Out.
 */
export function classifySystemClosure(closeSource?: SystemClosureClassification | null): {
  isEmployeeRawActualOut: boolean;
  triggersMissingCheckout: boolean;
  isOperationalOverlapNonPenalty: boolean;
} {
  switch (closeSource) {
    case "EMPLOYEE_PUNCH":
      return {
        isEmployeeRawActualOut: true,
        triggersMissingCheckout: false,
        isOperationalOverlapNonPenalty: false,
      };
    case "AUTO_CHECKOUT_THRESHOLD":
      return {
        isEmployeeRawActualOut: false,
        triggersMissingCheckout: true,
        isOperationalOverlapNonPenalty: false,
      };
    case "STANDARD_SHIFT_OVERLAP":
      return {
        isEmployeeRawActualOut: false,
        triggersMissingCheckout: false,
        isOperationalOverlapNonPenalty: true,
      };
    case "AUTHORIZED_SHIFT_TRANSITION":
      return {
        isEmployeeRawActualOut: false,
        triggersMissingCheckout: false,
        isOperationalOverlapNonPenalty: false,
      };
    default:
      return {
        isEmployeeRawActualOut: true,
        triggersMissingCheckout: false,
        isOperationalOverlapNonPenalty: false,
      };
  }
}

export interface LinkedShiftEntityLike {
  id: string;
  employeeId?: string;
  shiftName: string;
  timeStr: string;
  storeName: string;
  hours: number;
  branchId?: string;
  dispatchGroupId?: string;
  linkedSourceShiftId?: string;
  sourceAttendanceRecordId?: string;
  isSupportShift?: boolean;
  isReturnShift?: boolean;
}

export interface LinkedAttendanceSessionLike {
  id: string;
  shiftId: string;
  employeeId?: string;
  storeName: string;
  branchId?: string;
  dispatchGroupId?: string;
  checkInTime: Date | string;
  checkOutTime?: Date | string;
  systemClosedAt?: Date | string;
  closeSource?: SystemClosureClassification;
  status: string;
  isSupportShift?: boolean;
  isReturnShift?: boolean;
}

export interface AuthoritativeTargetAssignment {
  id?: string;
  shiftId: string;
  employeeId: string;
  branchId?: string;
  dispatchGroupId?: string;
  /**
   * V5-B04 Trust Boundary:
   * Only "TRUSTED_REGISTRY" or "COMMITTED_ASSIGNMENT" qualify as authoritative ownership proof.
   * Caller-supplied hints lacking verified provenance (undefined or "CALLER_HINT") are NEVER trusted.
   */
  trustOrigin?: AssignmentTrustOrigin;
}

export const DEFAULT_BUSINESS_TIMEZONE = "Asia/Ho_Chi_Minh";

export const VALID_COMMITTED_ATTENDANCE_STATUSES = new Set([
  "working",
  "in_progress",
  "pending_qc",
  "completed",
]);

export function isValidCommittedAttendanceStatus(status?: string | null): boolean {
  if (!status || typeof status !== "string" || !status.trim()) return false;
  return VALID_COMMITTED_ATTENDANCE_STATUSES.has(status.trim().toLowerCase());
}

export function isTrustedAssignmentProof(
  assignment?: AuthoritativeTargetAssignment | null
): assignment is AuthoritativeTargetAssignment {
  if (!assignment || !assignment.shiftId?.trim() || !assignment.employeeId?.trim()) {
    return false;
  }
  return (
    assignment.trustOrigin === "TRUSTED_REGISTRY" ||
    assignment.trustOrigin === "COMMITTED_ASSIGNMENT"
  );
}

/**
 * V4-B06: Canonical Travel Segment Identity based on exact Dispatch & Attendance leg pair.
 * Guarantees two distinct valid legs (even sharing targetShiftId) never collide,
 * while reevaluating/retrying the exact same leg reuses the exact same segmentId.
 */
export function buildCanonicalTravelSegmentId(params: {
  direction: TravelSegmentDirection;
  destinationShiftId: string;
  destinationAttendanceRecordId?: string | null;
  sourceShiftId?: string | null;
  sourceAttendanceRecordId?: string | null;
  dispatchGroupId?: string | null;
}): string {
  const dsp = (params.dispatchGroupId || "nodsp").trim() || "nodsp";
  const srcSh = (params.sourceShiftId || "nosrc").trim() || "nosrc";
  const srcAtt = (params.sourceAttendanceRecordId || "nosrcatt").trim() || "nosrcatt";
  const dstSh = (params.destinationShiftId || "nodst").trim() || "nodst";
  const dstAtt = (params.destinationAttendanceRecordId || "nodstatt").trim() || "nodstatt";
  return `seg-${params.direction}::${dsp}::${srcSh}::${srcAtt}::${dstSh}::${dstAtt}`;
}

export function formatInstantHHmmInTimeZone(
  val?: Date | string | null,
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE
): string | null {
  if (!val) return null;
  let d: Date;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!isTimezoneAwareIsoTimestamp(trimmed)) {
      return null;
    }
    d = new Date(trimmed);
  } else {
    d = val;
  }
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const hh = parts.find((p) => p.type === "hour")?.value;
  const mm = parts.find((p) => p.type === "minute")?.value;
  if (!hh || !mm) return null;
  return `${hh.padStart(2, "0")}:${mm.padStart(2, "0")}`;
}

export function formatInstantDateInTimeZone(
  val?: Date | string | null,
  timeZone: string = DEFAULT_BUSINESS_TIMEZONE
): string | null {
  if (!val) return null;
  let d: Date;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!isTimezoneAwareIsoTimestamp(trimmed)) {
      return null;
    }
    d = new Date(trimmed);
  } else {
    d = val;
  }
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const day = parts.find((p) => p.type === "day")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const year = parts.find((p) => p.type === "year")?.value;
  if (!day || !month || !year) return null;
  return `${day}/${month}/${year}`;
}

function toIsoTimestamp(val?: Date | string | null): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString();
  }
  const trimmed = String(val).trim();
  if (!isTimezoneAwareIsoTimestamp(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * R1.4-B05/B09, R1.5-V3-B06/B07, R1.6-V4-B01..B06 & R1.7-V5-B01..B06:
 * Exact Travel Segment Identity, Source/Destination Consistency, Timezone Display & Trust Boundary Resolver.
 * - V4-B01 / V5-B06: Strictly verifies targetSession.id, shiftId, Dispatch & Branch consistency, and valid Attendance status.
 * - V4-B02 / V5-B01 / V5-B02: Enforces linkedSourceShiftId, sourceAttendanceRecordId, source owner & branch consistency.
 * - V4-B03 / V5-B04: Requires authoritative ownership proof (caller-hint assignments NEVER trusted).
 * - V4-B05 / V5-B03: Requires timezone-aware ISO instants and formats display HH:mm / date in businessTimezone (Asia/Ho_Chi_Minh).
 * - V4-B06: Canonical collision-free segmentId tied to exact Dispatch + Attendance leg pair.
 * - ONLY treats closeSource === "EMPLOYEE_PUNCH" (with valid checkOutTime) as RAW_ACTUAL_BOUNDARY.
 */
export function resolveTravelEligibilityFromEntities(params: {
  employeeId: string;
  targetShift: LinkedShiftEntityLike;
  targetSession: LinkedAttendanceSessionLike;
  availableShifts: LinkedShiftEntityLike[];
  attendanceSessions: LinkedAttendanceSessionLike[];
  sourceAttendanceRecordId?: string;
  targetAssignment?: AuthoritativeTargetAssignment;
  authoritativeAssignments?: AuthoritativeTargetAssignment[];
  businessTimezone?: string;
}): TravelEligibilityModel {
  const { employeeId, targetShift, targetSession, availableShifts, attendanceSessions } = params;
  const businessTz = params.businessTimezone || DEFAULT_BUSINESS_TIMEZONE;
  const isOutbound = Boolean(targetShift.isSupportShift) && !targetShift.isReturnShift;
  const direction = isOutbound ? "A_TO_B" : "B_TO_A";
  const nowIso = new Date().toISOString();

  const destinationBranchId = targetSession.branchId || targetShift.branchId || "";
  const destinationBranchName = targetShift.storeName || targetSession.storeName || "";
  const hasDestRawInput = Boolean(targetSession.checkInTime);
  const destRawTimestamp = toIsoTimestamp(targetSession.checkInTime);
  const destRawHHmm = destRawTimestamp
    ? formatInstantHHmmInTimeZone(targetSession.checkInTime, businessTz)
    : null;
  const destRawDate = destRawTimestamp
    ? formatInstantDateInTimeZone(targetSession.checkInTime, businessTz)
    : null;
  const destHasInvalidOffsetlessTs =
    hasDestRawInput && typeof targetSession.checkInTime === "string" && destRawTimestamp === null;

  const dispatchGroupId = targetShift.dispatchGroupId || targetSession.dispatchGroupId;
  const explicitSourceRecordId =
    params.sourceAttendanceRecordId || targetShift.sourceAttendanceRecordId;

  const destinationBoundary: TravelBoundaryDescriptor =
    destRawHHmm && destRawTimestamp
      ? {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: destRawHHmm,
          rawActualDate: destRawDate,
          rawActualTimestamp: destRawTimestamp,
          displayTimeZone: businessTz,
          branchId: destinationBranchId,
          branchName: destinationBranchName,
        }
      : {
          provenance: destHasInvalidOffsetlessTs ? "INVALID_BOUNDARY" : "UNRESOLVED_BOUNDARY",
          rawActualTime: null,
          rawActualDate: null,
          rawActualTimestamp: null,
          displayTimeZone: businessTz,
          branchId: destinationBranchId,
          branchName: destinationBranchName,
        };

  const destShiftMeta = {
    id: targetShift.id,
    shiftName: targetShift.shiftName,
    timeStr: targetShift.timeStr,
    storeName: targetShift.storeName,
    hours: targetShift.hours,
    branchId: destinationBranchId || undefined,
  };

  const makeBlockedResult = (opts: {
    sourceShiftId?: string | null;
    sourceAttendanceRecordId?: string | null;
    sourceBranchId?: string;
    sourceBranchName?: string;
    sourceBoundaryOverride?: TravelBoundaryDescriptor;
    blockingReasonCode: string;
    blockingMessage: string;
  }): TravelEligibilityModel => ({
    segmentId: buildCanonicalTravelSegmentId({
      direction,
      destinationShiftId: targetShift.id,
      destinationAttendanceRecordId: targetSession.id,
      sourceShiftId: opts.sourceShiftId ?? targetShift.linkedSourceShiftId ?? null,
      sourceAttendanceRecordId: opts.sourceAttendanceRecordId ?? explicitSourceRecordId ?? null,
      dispatchGroupId,
    }),
    employeeId,
    dispatchGroupId,
    sourceShiftId: opts.sourceShiftId ?? null,
    destinationShiftId: targetShift.id,
    sourceAttendanceRecordId: opts.sourceAttendanceRecordId ?? null,
    destinationAttendanceRecordId: targetSession.id || null,
    destinationShift: destShiftMeta,
    segmentDirection: direction,
    sourceBranchId: opts.sourceBranchId || "",
    sourceBranchName: opts.sourceBranchName || "Chưa xác định chi nhánh đi",
    destinationBranchId,
    destinationBranchName: destinationBranchName || "Chưa xác định chi nhánh đến",
    costCenterBranchId: destinationBranchId,
    costCenterBranchName: destinationBranchName || "Chưa xác định Cost Center",
    eligibilityState: "NOT_ELIGIBLE",
    sourceBoundary: opts.sourceBoundaryOverride ?? {
      provenance: "UNRESOLVED_BOUNDARY",
      rawActualTime: null,
      rawActualTimestamp: null,
      branchId: opts.sourceBranchId || "",
      branchName: opts.sourceBranchName || "",
    },
    destinationBoundary,
    windowAuthority: "UNAVAILABLE",
    derivedActualAbsenceMinutes: null,
    authorizedTravelWindowMinutes: null,
    blockingReasonCode: opts.blockingReasonCode,
    blockingMessage: opts.blockingMessage,
    evaluationRevision: 1,
    lastEvaluatedAt: nowIso,
  });

  // V4-B01: Strict Destination Attendance & Shift Identity before ANY eligibility calculation
  if (!targetShift.id || !targetShift.id.trim() || !targetSession.id || !targetSession.id.trim()) {
    return makeBlockedResult({
      blockingReasonCode: "MISSING_DESTINATION_IDENTITY",
      blockingMessage: "Thiếu định danh ca đích hoặc bản ghi chấm công đích hợp lệ.",
    });
  }

  if (targetSession.shiftId !== targetShift.id) {
    return makeBlockedResult({
      blockingReasonCode: "DESTINATION_ATTENDANCE_SHIFT_MISMATCH",
      blockingMessage:
        "Bản ghi chấm công đích không khớp với ca làm việc đích được gán.",
    });
  }

  if (
    targetSession.dispatchGroupId &&
    targetShift.dispatchGroupId &&
    targetSession.dispatchGroupId !== targetShift.dispatchGroupId
  ) {
    return makeBlockedResult({
      blockingReasonCode: "DISPATCH_GROUP_MISMATCH",
      blockingMessage: "Mã nhóm điều động giữa ca đích và bản ghi chấm công đích không khớp.",
    });
  }

  if (
    targetSession.branchId &&
    targetShift.branchId &&
    targetSession.branchId !== targetShift.branchId
  ) {
    return makeBlockedResult({
      blockingReasonCode: "DESTINATION_BRANCH_MISMATCH",
      blockingMessage: "Chi nhánh bản ghi chấm công đích không khớp với chi nhánh ca đích.",
    });
  }

  if (
    typeof targetSession.isSupportShift === "boolean" &&
    typeof targetShift.isSupportShift === "boolean" &&
    targetSession.isSupportShift !== targetShift.isSupportShift
  ) {
    return makeBlockedResult({
      blockingReasonCode: "DESTINATION_IDENTITY_MISMATCH",
      blockingMessage: "Loại ca hỗ trợ giữa ca đích và bản ghi chấm công đích không khớp.",
    });
  }

  // V4-B03: Target Employee Ownership Proof (never infer ownership merely from caller employeeId)
  if (!employeeId || !employeeId.trim()) {
    return makeBlockedResult({
      blockingReasonCode: "OWNERSHIP_UNVERIFIED",
      blockingMessage: "Thiếu định danh nhân viên xác thực để kiểm tra quyền sở hữu ca đích.",
    });
  }

  if (targetSession.employeeId && targetSession.employeeId !== employeeId) {
    return makeBlockedResult({
      blockingReasonCode: "OWNERSHIP_MISMATCH",
      blockingMessage: "Bản ghi ca đích không thuộc quyền sở hữu của nhân viên hiện tại.",
    });
  }
  if (targetShift.employeeId && targetShift.employeeId !== employeeId) {
    return makeBlockedResult({
      blockingReasonCode: "OWNERSHIP_MISMATCH",
      blockingMessage: "Ca làm việc đích không thuộc nhân viên hiện tại.",
    });
  }
  if (
    isTrustedAssignmentProof(params.targetAssignment) &&
    (params.targetAssignment.employeeId !== employeeId ||
      params.targetAssignment.shiftId !== targetShift.id)
  ) {
    return makeBlockedResult({
      blockingReasonCode: "OWNERSHIP_MISMATCH",
      blockingMessage: "Phân công ca đích không khớp với nhân viên hoặc ca làm việc hiện tại.",
    });
  }

  const matchingAvailableTargetShift = availableShifts.find((s) => s.id === targetShift.id);
  if (
    matchingAvailableTargetShift?.employeeId &&
    matchingAvailableTargetShift.employeeId !== employeeId
  ) {
    return makeBlockedResult({
      blockingReasonCode: "OWNERSHIP_MISMATCH",
      blockingMessage: "Ca làm việc đích trong lịch sử phân ca thuộc về nhân viên khác.",
    });
  }

  const trustedAssignments = (params.authoritativeAssignments || []).filter(isTrustedAssignmentProof);
  const trustedTargetAssignment = isTrustedAssignmentProof(params.targetAssignment)
    ? params.targetAssignment
    : undefined;

  const conflictingTrustedTargetAssignment = trustedAssignments.some(
    (a) => a.shiftId === targetShift.id && a.employeeId !== employeeId
  );
  if (conflictingTrustedTargetAssignment) {
    return makeBlockedResult({
      blockingReasonCode: "OWNERSHIP_MISMATCH",
      blockingMessage: "Phân công ca đích tin cậy thuộc về nhân viên khác.",
    });
  }

  // V5-B04: Only TRUSTED_REGISTRY / COMMITTED_ASSIGNMENT prove target ownership when session/shift lack employeeId
  const targetAssignmentProvesOwner = Boolean(
    trustedTargetAssignment &&
      trustedTargetAssignment.shiftId === targetShift.id &&
      trustedTargetAssignment.employeeId === employeeId
  );
  const assignmentsListProvesOwner = trustedAssignments.some(
    (a) => a.shiftId === targetShift.id && a.employeeId === employeeId
  );
  const shiftProvesOwner = Boolean(
    (targetShift.employeeId && targetShift.employeeId === employeeId) ||
      (matchingAvailableTargetShift?.employeeId &&
        matchingAvailableTargetShift.employeeId === employeeId)
  );
  const targetHasProvenOwner =
    targetSession.employeeId === employeeId ||
    (!targetSession.employeeId &&
      (shiftProvesOwner || targetAssignmentProvesOwner || assignmentsListProvesOwner));

  if (!targetHasProvenOwner) {
    return makeBlockedResult({
      blockingReasonCode: "OWNERSHIP_UNVERIFIED",
      blockingMessage:
        "Không có bằng chứng sở hữu tin cậy cho bản ghi chấm công/ca đích. Từ chối cấp quyền Travel.",
    });
  }

  // V5-B06: Defensive Attendance State Validation for destination targetSession
  if (!isValidCommittedAttendanceStatus(targetSession.status)) {
    return makeBlockedResult({
      blockingReasonCode: "INVALID_ATTENDANCE_STATE",
      blockingMessage:
        "Trạng thái bản ghi chấm công đích không hợp lệ hoặc đã bị hủy/xóa. Từ chối xét chặng di chuyển.",
    });
  }

  // V4-B05: Destination raw timestamp lacking explicit timezone must not proceed as authoritative
  if (destHasInvalidOffsetlessTs) {
    return makeBlockedResult({
      blockingReasonCode: "AMBIGUOUS_OR_OFFSETLESS_TIMESTAMP",
      blockingMessage:
        "Mốc thời gian Check-in đích thiếu múi giờ (offset/UTC Z), không đủ điều kiện tính chặng di chuyển.",
    });
  }

  // V4-B02: Strict Linked Source Shift & Source Attendance Resolution (NO global fallback bypass)
  let sourceShift: LinkedShiftEntityLike | undefined;
  let linkedPool: LinkedAttendanceSessionLike[] = [];

  if (targetShift.linkedSourceShiftId) {
    sourceShift = availableShifts.find((s) => s.id === targetShift.linkedSourceShiftId);
    // V5-B01: Reject immediately if linked sourceShift itself belongs to another employee
    if (sourceShift?.employeeId && sourceShift.employeeId !== employeeId) {
      return makeBlockedResult({
        sourceShiftId: sourceShift.id,
        blockingReasonCode: "SOURCE_SHIFT_OWNER_MISMATCH",
        blockingMessage:
          "Ca làm việc nguồn được liên kết thuộc quyền sở hữu của nhân viên khác.",
      });
    }
    if (
      sourceShift &&
      dispatchGroupId &&
      sourceShift.dispatchGroupId &&
      sourceShift.dispatchGroupId !== dispatchGroupId
    ) {
      return makeBlockedResult({
        sourceShiftId: sourceShift.id,
        blockingReasonCode: "DISPATCH_GROUP_MISMATCH",
        blockingMessage: "Ca nguồn liên kết không thuộc cùng nhóm điều động với ca đích.",
      });
    }

    // Check explicitSourceRecordId conflict against linkedSourceShiftId BEFORE narrowing
    if (explicitSourceRecordId) {
      const explicitCandidate = attendanceSessions.find(
        (s) => s.id === explicitSourceRecordId && s.id !== targetSession.id
      );
      if (explicitCandidate) {
        if (explicitCandidate.shiftId !== targetShift.linkedSourceShiftId) {
          return makeBlockedResult({
            sourceShiftId: targetShift.linkedSourceShiftId,
            sourceAttendanceRecordId: explicitCandidate.id,
            blockingReasonCode: "SOURCE_ATTENDANCE_SHIFT_MISMATCH",
            blockingMessage:
              "Bản ghi chấm công nguồn chỉ định không thuộc về ca nguồn được liên kết (linkedSourceShiftId).",
          });
        }
        if (
          dispatchGroupId &&
          explicitCandidate.dispatchGroupId &&
          explicitCandidate.dispatchGroupId !== dispatchGroupId
        ) {
          return makeBlockedResult({
            sourceShiftId: explicitCandidate.shiftId,
            sourceAttendanceRecordId: explicitCandidate.id,
            blockingReasonCode: "DISPATCH_GROUP_MISMATCH",
            blockingMessage: "Bản ghi chấm công nguồn chỉ định thuộc nhóm điều động khác.",
          });
        }
      }
    }

    linkedPool = attendanceSessions.filter(
      (s) =>
        s.id !== targetSession.id &&
        s.shiftId === targetShift.linkedSourceShiftId &&
        s.status?.trim().toLowerCase() === "completed" &&
        (!dispatchGroupId || !s.dispatchGroupId || s.dispatchGroupId === dispatchGroupId)
    );
  } else if (dispatchGroupId) {
    const groupSourceShifts = availableShifts.filter(
      (s) =>
        s.dispatchGroupId === dispatchGroupId &&
        s.id !== targetShift.id &&
        (isOutbound ? !s.isSupportShift && !s.isReturnShift : Boolean(s.isSupportShift))
    );
    if (groupSourceShifts.length > 1 && !explicitSourceRecordId) {
      return makeBlockedResult({
        blockingReasonCode: "AMBIGUOUS_SOURCE_SHIFT",
        blockingMessage:
          "Phát hiện nhiều ca nguồn cùng nhóm điều động. Cần định danh chính xác từ hệ thống.",
      });
    }
    sourceShift = groupSourceShifts[0];
    if (sourceShift?.employeeId && sourceShift.employeeId !== employeeId) {
      return makeBlockedResult({
        sourceShiftId: sourceShift.id,
        blockingReasonCode: "SOURCE_SHIFT_OWNER_MISMATCH",
        blockingMessage: "Ca nguồn trong nhóm điều động thuộc quyền sở hữu của nhân viên khác.",
      });
    }
    if (sourceShift) {
      if (explicitSourceRecordId) {
        const explicitCandidate = attendanceSessions.find(
          (s) => s.id === explicitSourceRecordId && s.id !== targetSession.id
        );
        if (
          explicitCandidate &&
          (explicitCandidate.shiftId !== sourceShift.id ||
            (explicitCandidate.dispatchGroupId &&
              explicitCandidate.dispatchGroupId !== dispatchGroupId))
        ) {
          return makeBlockedResult({
            sourceShiftId: sourceShift.id,
            sourceAttendanceRecordId: explicitCandidate.id,
            blockingReasonCode: "SOURCE_ATTENDANCE_SHIFT_MISMATCH",
            blockingMessage:
              "Bản ghi chấm công nguồn chỉ định không khớp ca nguồn trong nhóm điều động.",
          });
        }
      }
      linkedPool = attendanceSessions.filter(
        (s) =>
          s.id !== targetSession.id &&
          s.shiftId === sourceShift!.id &&
          s.status?.trim().toLowerCase() === "completed" &&
          (!s.dispatchGroupId || s.dispatchGroupId === dispatchGroupId)
      );
    } else {
      linkedPool = attendanceSessions.filter(
        (s) =>
          s.id !== targetSession.id &&
          s.shiftId !== targetShift.id &&
          s.status?.trim().toLowerCase() === "completed" &&
          s.dispatchGroupId === dispatchGroupId &&
          (isOutbound ? !s.isSupportShift && !s.isReturnShift : Boolean(s.isSupportShift))
      );
      if (explicitSourceRecordId) {
        const explicitCandidate = attendanceSessions.find(
          (s) => s.id === explicitSourceRecordId && s.id !== targetSession.id
        );
        if (
          explicitCandidate &&
          (explicitCandidate.dispatchGroupId !== dispatchGroupId ||
            explicitCandidate.shiftId === targetShift.id)
        ) {
          return makeBlockedResult({
            sourceAttendanceRecordId: explicitCandidate.id,
            blockingReasonCode: "SOURCE_ATTENDANCE_SHIFT_MISMATCH",
            blockingMessage:
              "Bản ghi chấm công nguồn chỉ định không khớp ngữ cảnh điều động hợp lệ.",
          });
        }
      }
    }
  }

  // Narrow strictly within the validated linkedPool (NEVER perform an unconstrained global search!)
  if (explicitSourceRecordId) {
    linkedPool = linkedPool.filter((s) => s.id === explicitSourceRecordId);
  }

  // V5-B01: Enforce strict Source Shift & Source Session owner consistency
  let sawSourceShiftOwnerMismatch = false;
  const hasProvenOwner = (s: LinkedAttendanceSessionLike): boolean => {
    const matchedShift =
      sourceShift?.id === s.shiftId
        ? sourceShift
        : availableShifts.find((sh) => sh.id === s.shiftId);
    const matchingTrustedAssignments = trustedAssignments.filter((a) => a.shiftId === s.shiftId);
    const assignmentOwner = matchingTrustedAssignments.some((a) => a.employeeId === employeeId);
    const assignmentMismatch = matchingTrustedAssignments.some(
      (a) => a.employeeId !== employeeId || (Boolean(s.employeeId) && a.employeeId !== s.employeeId)
    );

    if (matchedShift?.employeeId && matchedShift.employeeId !== employeeId) {
      sawSourceShiftOwnerMismatch = true;
      return false;
    }
    if (s.employeeId && matchedShift?.employeeId && s.employeeId !== matchedShift.employeeId) {
      sawSourceShiftOwnerMismatch = true;
      return false;
    }
    if (assignmentMismatch) {
      sawSourceShiftOwnerMismatch = true;
      return false;
    }

    if (s.employeeId) {
      return s.employeeId === employeeId;
    }
    // Missing employeeId on session is ONLY accepted if an authoritative shift or trusted assignment proves ownership
    return Boolean(
      (matchedShift?.employeeId && matchedShift.employeeId === employeeId) || assignmentOwner
    );
  };

  const ownedCandidates = linkedPool.filter(hasProvenOwner);
  const hadUnprovenOrMismatchedOwner = linkedPool.length > 0 && ownedCandidates.length === 0;

  if (hadUnprovenOrMismatchedOwner) {
    return makeBlockedResult({
      sourceShiftId: sourceShift?.id ?? targetShift.linkedSourceShiftId ?? null,
      blockingReasonCode: sawSourceShiftOwnerMismatch
        ? "SOURCE_SHIFT_OWNER_MISMATCH"
        : "UNPROVEN_OR_MISMATCHED_SOURCE_OWNER",
      blockingMessage: sawSourceShiftOwnerMismatch
        ? "Chủ sở hữu ca nguồn không khớp với nhân viên hoặc bản ghi chấm công nguồn."
        : "Không xác minh được chủ sở hữu bản ghi chấm công nguồn. Từ chối tự nhận diện dữ liệu chặng di chuyển.",
    });
  }

  // Block ambiguous multiple completed candidate sessions instead of picking [0]
  if (ownedCandidates.length > 1) {
    return makeBlockedResult({
      sourceShiftId: sourceShift?.id ?? targetShift.linkedSourceShiftId ?? null,
      blockingReasonCode: "AMBIGUOUS_SOURCE_ATTENDANCE",
      blockingMessage:
        "Phát hiện nhiều bản ghi chấm công nguồn hoàn tất khớp cùng ca/điều động. Cần đối soát chính xác từ hệ thống.",
    });
  }

  const sourceSession = ownedCandidates[0];
  if (sourceSession && !sourceShift) {
    sourceShift = availableShifts.find((s) => s.id === sourceSession.shiftId);
  }

  // Post-selection V5-B01 defense-in-depth check
  if (
    sourceSession &&
    sourceShift?.employeeId &&
    (sourceShift.employeeId !== employeeId ||
      (sourceSession.employeeId && sourceSession.employeeId !== sourceShift.employeeId))
  ) {
    return makeBlockedResult({
      sourceShiftId: sourceShift.id,
      sourceAttendanceRecordId: sourceSession.id,
      blockingReasonCode: "SOURCE_SHIFT_OWNER_MISMATCH",
      blockingMessage: "Chủ sở hữu ca nguồn không khớp với nhân viên hoặc bản ghi chấm công nguồn.",
    });
  }

  // Defensive post-selection invariant checks (V4-B02)
  if (
    sourceSession &&
    targetShift.linkedSourceShiftId &&
    sourceSession.shiftId !== targetShift.linkedSourceShiftId
  ) {
    return makeBlockedResult({
      sourceShiftId: targetShift.linkedSourceShiftId,
      sourceAttendanceRecordId: sourceSession.id,
      blockingReasonCode: "SOURCE_ATTENDANCE_SHIFT_MISMATCH",
      blockingMessage: "Bản ghi chấm công nguồn không thuộc ca nguồn liên kết.",
    });
  }
  if (sourceSession && explicitSourceRecordId && sourceSession.id !== explicitSourceRecordId) {
    return makeBlockedResult({
      sourceShiftId: sourceSession.shiftId,
      sourceAttendanceRecordId: sourceSession.id,
      blockingReasonCode: "SOURCE_ATTENDANCE_MISMATCH",
      blockingMessage: "Bản ghi chấm công nguồn không khớp mã bản ghi đã chỉ định.",
    });
  }

  // V5-B02: Strict Source Branch Identity Consistency (NEVER silently prefer one contradicting branchId over another)
  const sessionSourceBranch = sourceSession?.branchId?.trim() || "";
  const shiftSourceBranch = sourceShift?.branchId?.trim() || "";
  if (
    sourceSession &&
    sessionSourceBranch &&
    shiftSourceBranch &&
    sessionSourceBranch !== shiftSourceBranch
  ) {
    return makeBlockedResult({
      sourceShiftId: sourceSession.shiftId,
      sourceAttendanceRecordId: sourceSession.id,
      sourceBranchId: shiftSourceBranch,
      sourceBranchName: sourceShift?.storeName || sourceSession.storeName || "",
      blockingReasonCode: "SOURCE_BRANCH_MISMATCH",
      blockingMessage:
        "Mã chi nhánh giữa ca nguồn và bản ghi chấm công nguồn không khớp. Từ chối tính chặng di chuyển.",
    });
  }

  const effectiveSourceBranch = sessionSourceBranch || shiftSourceBranch;
  if (sourceSession && effectiveSourceBranch) {
    const conflictingAssignmentBranch = trustedAssignments.find(
      (a) =>
        a.shiftId === sourceSession.shiftId &&
        Boolean(a.branchId?.trim()) &&
        a.branchId!.trim() !== effectiveSourceBranch
    );
    if (conflictingAssignmentBranch) {
      return makeBlockedResult({
        sourceShiftId: sourceSession.shiftId,
        sourceAttendanceRecordId: sourceSession.id,
        sourceBranchId: conflictingAssignmentBranch.branchId!.trim(),
        sourceBranchName: sourceShift?.storeName || sourceSession.storeName || "",
        blockingReasonCode: "SOURCE_BRANCH_MISMATCH",
        blockingMessage:
          "Mã chi nhánh phân công ca nguồn không khớp dữ liệu chấm công nguồn.",
      });
    }
  }

  const sourceBranchId = effectiveSourceBranch;
  const sourceBranchName = sourceSession?.storeName || sourceShift?.storeName || "";

  // Verify dispatch consistency if both carry dispatchGroupId
  if (
    sourceSession?.dispatchGroupId &&
    dispatchGroupId &&
    sourceSession.dispatchGroupId !== dispatchGroupId
  ) {
    return makeBlockedResult({
      sourceShiftId: sourceSession.shiftId,
      sourceAttendanceRecordId: sourceSession.id,
      sourceBranchId,
      sourceBranchName,
      blockingReasonCode: "DISPATCH_GROUP_MISMATCH",
      blockingMessage: "Mã nhóm điều động giữa ca đi và ca đến không khớp.",
    });
  }

  // Block immediately if exact dispatch/shift linkage or branch identity is missing
  if (!sourceSession || !sourceBranchId || !destinationBranchId) {
    return makeBlockedResult({
      sourceShiftId: sourceShift?.id ?? sourceSession?.shiftId ?? targetShift.linkedSourceShiftId ?? null,
      sourceAttendanceRecordId: sourceSession?.id ?? explicitSourceRecordId ?? null,
      sourceBranchId,
      sourceBranchName,
      blockingReasonCode: "MISSING_LINKED_DISPATCH_CONTEXT",
      blockingMessage:
        "Thiếu liên kết ca/điều động hoặc mã chi nhánh gốc-đích hợp lệ từ hệ thống (CONTRACT_PENDING). Không thể tự suy đoán chặng di chuyển.",
    });
  }

  // Strictly verify true Employee Raw Actual Out (never AUTHORIZED_SHIFT_TRANSITION / AUTO_CHECKOUT_THRESHOLD / STANDARD_SHIFT_OVERLAP)
  const closureInfo = classifySystemClosure(sourceSession.closeSource);
  const hasRealEmployeeCheckOut = Boolean(
    sourceSession.checkOutTime &&
      sourceSession.closeSource === "EMPLOYEE_PUNCH" &&
      closureInfo.isEmployeeRawActualOut
  );

  const hasSourceRawOffsetlessTs = Boolean(
    hasRealEmployeeCheckOut &&
      typeof sourceSession.checkOutTime === "string" &&
      toIsoTimestamp(sourceSession.checkOutTime) === null
  );

  if (hasSourceRawOffsetlessTs) {
    return makeBlockedResult({
      sourceShiftId: sourceSession.shiftId,
      sourceAttendanceRecordId: sourceSession.id,
      sourceBranchId,
      sourceBranchName,
      sourceBoundaryOverride: {
        provenance: "INVALID_BOUNDARY",
        rawActualTime: null,
        rawActualDate: null,
        rawActualTimestamp: null,
        displayTimeZone: businessTz,
        branchId: sourceBranchId,
        branchName: sourceBranchName,
      },
      blockingReasonCode: "AMBIGUOUS_OR_OFFSETLESS_TIMESTAMP",
      blockingMessage:
        "Mốc thời gian Check-out nguồn thiếu múi giờ (offset/UTC Z), không đủ điều kiện tính chặng di chuyển.",
    });
  }

  const sourceRawTimestamp = hasRealEmployeeCheckOut
    ? toIsoTimestamp(sourceSession.checkOutTime)
    : null;
  const sourceRawHHmm =
    hasRealEmployeeCheckOut && sourceRawTimestamp
      ? formatInstantHHmmInTimeZone(sourceSession.checkOutTime, businessTz)
      : null;
  const sourceRawDate =
    hasRealEmployeeCheckOut && sourceRawTimestamp
      ? formatInstantDateInTimeZone(sourceSession.checkOutTime, businessTz)
      : null;
  const sourceSystemClosedHHmm = sourceSession.systemClosedAt
    ? formatInstantHHmmInTimeZone(
        sourceSession.systemClosedAt instanceof Date
          ? sourceSession.systemClosedAt
          : isTimezoneAwareIsoTimestamp(String(sourceSession.systemClosedAt))
          ? sourceSession.systemClosedAt
          : null,
        businessTz
      )
    : null;

  const sourceBoundary: TravelBoundaryDescriptor =
    sourceRawHHmm && sourceRawTimestamp
      ? {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: sourceRawHHmm,
          rawActualDate: sourceRawDate,
          rawActualTimestamp: sourceRawTimestamp,
          displayTimeZone: businessTz,
          branchId: sourceBranchId,
          branchName: sourceBranchName,
        }
      : {
          provenance: "UNRESOLVED_BOUNDARY",
          rawActualTime: null,
          rawActualDate: null,
          rawActualTimestamp: null,
          displayTimeZone: businessTz,
          systemClosedAt: sourceSystemClosedHHmm,
          branchId: sourceBranchId,
          branchName: sourceBranchName,
        };

  const hasBothRawBoundaries =
    sourceBoundary.provenance === "RAW_ACTUAL_BOUNDARY" &&
    destinationBoundary.provenance === "RAW_ACTUAL_BOUNDARY";

  const derivedMinutes = computeDerivedActualAbsenceMinutes(sourceBoundary, destinationBoundary);
  const canonicalSegmentId = buildCanonicalTravelSegmentId({
    direction,
    destinationShiftId: targetShift.id,
    destinationAttendanceRecordId: targetSession.id,
    sourceShiftId: sourceSession.shiftId,
    sourceAttendanceRecordId: sourceSession.id,
    dispatchGroupId,
  });

  // If both raw punches exist but timestamp order/window is invalid (e.g., dst <= src or > 24h), mark NOT_ELIGIBLE
  if (hasBothRawBoundaries && (derivedMinutes === null || derivedMinutes <= 0)) {
    return {
      segmentId: canonicalSegmentId,
      employeeId,
      dispatchGroupId,
      sourceShiftId: sourceSession.shiftId,
      destinationShiftId: targetShift.id,
      sourceAttendanceRecordId: sourceSession.id,
      destinationAttendanceRecordId: targetSession.id,
      destinationShift: destShiftMeta,
      segmentDirection: direction,
      sourceBranchId,
      sourceBranchName,
      destinationBranchId,
      destinationBranchName,
      costCenterBranchId: destinationBranchId,
      costCenterBranchName: destinationBranchName,
      eligibilityState: "NOT_ELIGIBLE",
      sourceBoundary,
      destinationBoundary,
      windowAuthority: "UNAVAILABLE",
      derivedActualAbsenceMinutes: null,
      authorizedTravelWindowMinutes: null,
      blockingReasonCode: "INVALID_BOUNDARY_CHRONOLOGY",
      blockingMessage:
        "Mốc thời gian Check-out nguồn và Check-in đích không hợp lệ hoặc vượt quá giới hạn chặng di chuyển.",
      evaluationRevision: 1,
      lastEvaluatedAt: nowIso,
    };
  }

  const isReady = hasBothRawBoundaries && derivedMinutes !== null && derivedMinutes > 0;

  return {
    segmentId: canonicalSegmentId,
    employeeId,
    dispatchGroupId,
    sourceShiftId: sourceSession.shiftId,
    destinationShiftId: targetShift.id,
    sourceAttendanceRecordId: sourceSession.id,
    destinationAttendanceRecordId: targetSession.id,
    destinationShift: destShiftMeta,
    segmentDirection: direction,
    sourceBranchId,
    sourceBranchName,
    destinationBranchId,
    destinationBranchName,
    costCenterBranchId: destinationBranchId,
    costCenterBranchName: destinationBranchName,
    eligibilityState: isReady
      ? "READY_FOR_TRAVEL_RECONCILIATION"
      : "AWAITING_BOUNDARY_REGULARIZATION",
    sourceBoundary,
    destinationBoundary,
    windowAuthority: isReady ? "RAW_ACTUAL_PAIR" : "UNAVAILABLE",
    derivedActualAbsenceMinutes: isReady ? derivedMinutes : null,
    authorizedTravelWindowMinutes: isReady ? derivedMinutes : null,
    blockingReasonCode: isReady ? null : "MISSING_SOURCE_CHECKOUT_BOUNDARY",
    blockingMessage: isReady
      ? null
      : "Chưa có mốc Check-out thực tế hợp lệ tại chi nhánh xuất phát. Vui lòng hoàn tất giải trình/bổ sung mốc thiếu trước khi khai báo di chuyển.",
    evaluationRevision: 1,
    lastEvaluatedAt: nowIso,
  };
}

export interface PayableProjectionRecord {
  payableResolutionState?: PayableResolutionState;
  payableProvenance?: PayableProvenance;
  finalPayableMinutes?: number | null;
  actualWorkHours?: number | null;
  payableIsAuthoritative?: boolean;
}

export interface ProjectedPayableTotals {
  /** Authoritative production Backend-resolved payable minutes ONLY (never mixed with Mock/Pending/Unknown) */
  knownPayableMinutes: number;
  knownPayableHours: number;
  /** Separate bucket for MOCK_SEEDED_HISTORICAL demo fixtures */
  mockSeededHistoricalMinutes: number;
  mockSeededHistoricalHours: number;
  mockSeededRecordCount: number;
  nonAuthoritativeEstimatedMinutes: number;
  unresolvedRecordCount: number;
  resolvedRecordCount: number;
}

/**
 * OB-10, R1.4-B07 & R1.5 Provenance Separation:
 * - Strictly separates BACKEND_RESOLVED authoritative totals from MOCK_SEEDED_HISTORICAL fixtures,
 *   PENDING_REGULARIZATION, UNKNOWN, and non-authoritative client estimates.
 * - NEVER converts PENDING_REGULARIZATION / UNKNOWN to Final Zero.
 * - NEVER counts MOCK_SEEDED_HISTORICAL or payableIsAuthoritative === false into knownPayableMinutes.
 */
export function projectPayableTotals(
  records: PayableProjectionRecord[]
): ProjectedPayableTotals {
  let knownPayableMinutes = 0;
  let mockSeededHistoricalMinutes = 0;
  let mockSeededRecordCount = 0;
  let nonAuthoritativeEstimatedMinutes = 0;
  let unresolvedRecordCount = 0;
  let resolvedRecordCount = 0;

  for (const r of records) {
    const state = r.payableResolutionState ?? "UNKNOWN";
    const isAuth = r.payableIsAuthoritative === true;
    const provenance: PayableProvenance =
      r.payableProvenance ??
      (isAuth
        ? "BACKEND_RESOLVED"
        : state === "PENDING_REGULARIZATION"
        ? "PENDING_REGULARIZATION"
        : "UNKNOWN");

    if (provenance === "MOCK_SEEDED_HISTORICAL") {
      mockSeededRecordCount += 1;
      if (typeof r.finalPayableMinutes === "number" && Number.isFinite(r.finalPayableMinutes)) {
        mockSeededHistoricalMinutes += Math.max(0, r.finalPayableMinutes);
      } else if (typeof r.actualWorkHours === "number" && Number.isFinite(r.actualWorkHours)) {
        mockSeededHistoricalMinutes += Math.round(Math.max(0, r.actualWorkHours) * 60);
      }
      continue;
    }

    if (state === "RESOLVED" && isAuth && provenance === "BACKEND_RESOLVED") {
      if (typeof r.finalPayableMinutes === "number" && Number.isFinite(r.finalPayableMinutes)) {
        knownPayableMinutes += Math.max(0, r.finalPayableMinutes);
        resolvedRecordCount += 1;
        continue;
      }
      if (typeof r.actualWorkHours === "number" && Number.isFinite(r.actualWorkHours)) {
        knownPayableMinutes += Math.round(Math.max(0, r.actualWorkHours) * 60);
        resolvedRecordCount += 1;
        continue;
      }
    }

    // Either PENDING_REGULARIZATION, UNKNOWN, or non-authoritative (payableIsAuthoritative === false)
    unresolvedRecordCount += 1;
    if (typeof r.finalPayableMinutes === "number" && Number.isFinite(r.finalPayableMinutes)) {
      nonAuthoritativeEstimatedMinutes += Math.max(0, r.finalPayableMinutes);
    }
  }

  return {
    knownPayableMinutes,
    knownPayableHours: Number((knownPayableMinutes / 60).toFixed(2)),
    mockSeededHistoricalMinutes,
    mockSeededHistoricalHours: Number((mockSeededHistoricalMinutes / 60).toFixed(2)),
    mockSeededRecordCount,
    nonAuthoritativeEstimatedMinutes,
    unresolvedRecordCount,
    resolvedRecordCount,
  };
}

// ============================================================================
// HH-780 MOBILE UX ENHANCEMENT PURE HELPERS (Q01, Q02, Q03, Q05)
// ============================================================================

/**
 * Q01 — Late Out OT Rule:
 * EligibleOTMinutes = MAX(0, LateOutMinutes - LateOutThreshold)
 * Strictly returns null when backend threshold or deviation is unavailable
 * (Frontend MUST NEVER fabricate a default threshold).
 */
export function computeEligibleLateOutOtMinutes(
  lateOutMinutes?: number | null,
  thresholdMinutes?: number | null
): number | null {
  if (
    typeof lateOutMinutes !== "number" ||
    !Number.isFinite(lateOutMinutes) ||
    typeof thresholdMinutes !== "number" ||
    !Number.isFinite(thresholdMinutes) ||
    lateOutMinutes < 0 ||
    thresholdMinutes < 0
  ) {
    return null;
  }
  return Math.max(0, Math.floor(lateOutMinutes - thresholdMinutes));
}

export function resolveTimeDeviationSummary(
  context?: TimeDeviationContext | null
): {
  hasActualDeviation: boolean;
  hasThreshold: boolean;
  eligibleOtMinutes: number | null;
} {
  if (!context) {
    return { hasActualDeviation: false, hasThreshold: false, eligibleOtMinutes: null };
  }
  const hasActualDeviation =
    typeof context.actualDeviationMinutes === "number" &&
    Number.isFinite(context.actualDeviationMinutes);
  const hasThreshold =
    Boolean(context.isThresholdResolved !== false) &&
    typeof context.thresholdMinutes === "number" &&
    Number.isFinite(context.thresholdMinutes);

  const eligibleOtMinutes =
    context.deviationType === "LATE_OUT"
      ? typeof context.eligibleOtMinutes === "number" &&
        Number.isFinite(context.eligibleOtMinutes)
        ? Math.max(0, Math.floor(context.eligibleOtMinutes))
        : hasActualDeviation && hasThreshold
        ? computeEligibleLateOutOtMinutes(
            context.actualDeviationMinutes,
            context.thresholdMinutes
          )
        : null
      : null;

  return {
    hasActualDeviation,
    hasThreshold,
    eligibleOtMinutes,
  };
}

/**
 * Q03 — Explicit Employee Convenience Action:
 * Applies selected submissionMode and/or reason ONLY to unsubmitted/mutable TicketItems.
 * NEVER overwrites already-submitted or immutable items, and NEVER copies attachments
 * across items (attachment ownership remains isolated per item).
 */
export interface MultiItemDraftState {
  itemId: string;
  submissionMode: SubmissionMode;
  exceptionCategory?: ExceptionCategory;
  reason: string;
  attachments: EvidenceAttachment[];
  isImmutable: boolean;
  isSubmitted: boolean;
}

export function applyExplanationToUnsubmittedItems(
  drafts: MultiItemDraftState[],
  source: {
    submissionMode?: SubmissionMode;
    reason?: string;
    applyMode: boolean;
    applyReason: boolean;
  }
): {
  updatedDrafts: MultiItemDraftState[];
  affectedCount: number;
  skippedImmutableCount: number;
} {
  let affectedCount = 0;
  let skippedImmutableCount = 0;

  const updatedDrafts = drafts.map((draft) => {
    if (draft.isImmutable || draft.isSubmitted) {
      skippedImmutableCount += 1;
      return draft;
    }
    affectedCount += 1;
    return {
      ...draft,
      submissionMode:
        source.applyMode && source.submissionMode
          ? source.submissionMode
          : draft.submissionMode,
      reason:
        source.applyReason && typeof source.reason === "string"
          ? source.reason
          : draft.reason,
      // Attachments remain strictly isolated to each item
      attachments: draft.attachments,
    };
  });

  return { updatedDrafts, affectedCount, skippedImmutableCount };
}

/**
 * R11-F08 — Unified authoritative TicketItem cardinality resolver shared across
 * TicketExplanationForm, Requests, AppContext, MockAttendanceEvidenceApiAdapter,
 * offline draft persistence/retry, and readback.
 *
 * - LEGACY_SINGLE: `ticketItems` is null or undefined (uses legacy `explanationItem`, omits `itemId`).
 * - ITEMIZED_SINGLE: `ticketItems.length === 1` (single-item visual layout allowed, MUST preserve & transmit authoritative `itemId`).
 * - ITEMIZED_MULTI: `ticketItems.length >= 2` (multi-item UX, MUST preserve & transmit authoritative `itemId`).
 * - ITEMIZED_EMPTY_INVALID: `ticketItems = []` (explicit invalid/empty contract, NEVER silently fabricates an item).
 */
export interface TicketCardinalityModel {
  kind: TicketItemCardinalityKind;
  isItemized: boolean;
  requiresItemId: boolean;
  isMultiItemUi: boolean;
  isEmptyInvalid: boolean;
  items: AttendanceTicketItem[];
  singleItem: AttendanceTicketItem | null;
}

export function resolveTicketCardinalityModel(
  ticketItems?: AttendanceTicketItem[] | null
): TicketCardinalityModel {
  if (ticketItems === undefined || ticketItems === null) {
    return {
      kind: "LEGACY_SINGLE",
      isItemized: false,
      requiresItemId: false,
      isMultiItemUi: false,
      isEmptyInvalid: false,
      items: [],
      singleItem: null,
    };
  }
  if (ticketItems.length === 0) {
    return {
      kind: "ITEMIZED_EMPTY_INVALID",
      isItemized: true,
      requiresItemId: true,
      isMultiItemUi: false,
      isEmptyInvalid: true,
      items: [],
      singleItem: null,
    };
  }
  if (ticketItems.length === 1) {
    return {
      kind: "ITEMIZED_SINGLE",
      isItemized: true,
      requiresItemId: true,
      isMultiItemUi: false,
      isEmptyInvalid: false,
      items: ticketItems,
      singleItem: ticketItems[0],
    };
  }
  return {
    kind: "ITEMIZED_MULTI",
    isItemized: true,
    requiresItemId: true,
    isMultiItemUi: true,
    isEmptyInvalid: false,
    items: ticketItems,
    singleItem: null,
  };
}

/**
 * R11-F08 — Unified progress calculation across legacy, 1-item, multi-item, and 0-item tickets.
 */
export function computeTicketItemProgressSummary(
  ticketItems?: AttendanceTicketItem[] | null,
  legacyExplanationItem?: AttendanceTicketItem | null
): {
  cardinality: TicketCardinalityModel;
  totalCount: number;
  submittedCount: number;
  remainingCount: number;
  allSubmitted: boolean;
  hasUnsubmitted: boolean;
} {
  const cardinality = resolveTicketCardinalityModel(ticketItems);
  if (cardinality.kind === "ITEMIZED_EMPTY_INVALID") {
    return {
      cardinality,
      totalCount: 0,
      submittedCount: 0,
      remainingCount: 0,
      allSubmitted: false,
      hasUnsubmitted: false,
    };
  }
  if (cardinality.isItemized) {
    const totalCount = cardinality.items.length;
    const submittedCount = cardinality.items.filter(
      (it) => Boolean(it.isImmutable) || it.submissionState === "SUBMITTED"
    ).length;
    const remainingCount = Math.max(0, totalCount - submittedCount);
    return {
      cardinality,
      totalCount,
      submittedCount,
      remainingCount,
      allSubmitted: totalCount > 0 && submittedCount === totalCount,
      hasUnsubmitted: remainingCount > 0,
    };
  }
  const legacySubmitted = Boolean(
    legacyExplanationItem?.isImmutable ||
      legacyExplanationItem?.submissionState === "SUBMITTED"
  );
  return {
    cardinality,
    totalCount: 1,
    submittedCount: legacySubmitted ? 1 : 0,
    remainingCount: legacySubmitted ? 0 : 1,
    allSubmitted: legacySubmitted,
    hasUnsubmitted: !legacySubmitted,
  };
}

/**
 * Q03 + R11-F08 — Normalizes itemized ticketItems or legacy single explanationItem into a
 * uniform readback list without fabricating items for an explicit empty `[]`.
 */
export function resolveTicketItemsForDisplay(
  ticketItems?: AttendanceTicketItem[] | null,
  legacyExplanationItem?: AttendanceTicketItem | null
): AttendanceTicketItem[] {
  const cardinality = resolveTicketCardinalityModel(ticketItems);
  if (cardinality.kind === "ITEMIZED_EMPTY_INVALID") {
    return [];
  }
  if (cardinality.isItemized) {
    return cardinality.items;
  }
  if (legacyExplanationItem) {
    return [legacyExplanationItem];
  }
  return [];
}

/**
 * Q05 — Classifies attachment preview capability across IMAGE, VIDEO, PDF, DOC/DOCX.
 */
export type AttachmentPreviewKind =
  | "IMAGE"
  | "VIDEO"
  | "PDF"
  | "DOC_DOCX"
  | "UNSUPPORTED";

export function getAttachmentPreviewKind(
  att: Pick<EvidenceAttachment, "category" | "extension" | "mimeType" | "fileName">
): AttachmentPreviewKind {
  const ext = (att.extension || "").toLowerCase();
  const mime = (att.mimeType || "").toLowerCase();
  const lowerName = (att.fileName || "").toLowerCase();

  if (
    att.category === "IMAGE" ||
    mime.startsWith("image/") ||
    [".jpg", ".jpeg", ".png", ".webp", ".heic"].includes(ext)
  ) {
    return "IMAGE";
  }
  if (
    att.category === "VIDEO" ||
    mime.startsWith("video/") ||
    [".mp4", ".mov"].includes(ext)
  ) {
    return "VIDEO";
  }
  if (
    ext === ".pdf" ||
    mime === "application/pdf" ||
    lowerName.endsWith(".pdf")
  ) {
    return "PDF";
  }
  if (
    ext === ".doc" ||
    ext === ".docx" ||
    mime === "application/msword" ||
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    lowerName.endsWith(".doc") ||
    lowerName.endsWith(".docx")
  ) {
    return "DOC_DOCX";
  }
  return "UNSUPPORTED";
}

const INTERNAL_STORAGE_PATH_PATTERN =
  /^(s3:\/\/|gs:\/\/|file:\/\/|\/var\/|\/tmp\/|\/etc\/|\/home\/|C:\\)/i;

export function isUnsafeInternalStorageReference(url?: string | null): boolean {
  if (!url) return false;
  return INTERNAL_STORAGE_PATH_PATTERN.test(url.trim());
}

/**
 * Q05 + R1.1 F06 + R1.2 F10 — Checks attachment preview authorization & source lifecycle without
 * exposing internal storage paths or trusting stale revoked blob: URLs over persisted/authoritative sources.
 * NOTE: Client-side metadata checks are UI guardrails only, NOT proof of server authorization.
 */
export function evaluateAttachmentPreviewAccess(
  att: EvidenceAttachment,
  context: {
    expectedEmployeeId?: string;
    expectedTicketId?: string | null;
    expectedTicketItemId?: string | null;
    hasLocalBlob?: boolean;
    /** R11-F10: True when authoritative submitted binary was retrieved via auth-checked adapter */
    hasAuthoritativeSubmittedBlob?: boolean;
    /** Signals that a transient blob: previewUrl was detected as revoked/unreachable */
    isPreviewUrlRevoked?: boolean;
  }
): {
  allowed: boolean;
  reasonCode?:
    | "UNAUTHORIZED_OWNER"
    | "TICKET_SCOPE_MISMATCH"
    | "ACCESS_EXPIRED"
    | "UNSAFE_STORAGE_PATH"
    | "MISSING_LOCAL_BLOB"
    | "REVOKED_OBJECT_URL"
    | "NO_PREVIEW_SOURCE";
  safeRemoteUrl?: string | null;
  sourceKind?:
    | "AUTHORIZED_REMOTE"
    | "AUTHORITATIVE_SUBMITTED_BLOB"
    | "LOCAL_BLOB"
    | "LIVE_PREVIEW_URL";
} {
  if (
    context.expectedEmployeeId &&
    att.employeeId &&
    att.employeeId !== context.expectedEmployeeId
  ) {
    return { allowed: false, reasonCode: "UNAUTHORIZED_OWNER" };
  }
  if (
    context.expectedTicketId &&
    att.ticketId &&
    att.ticketId !== context.expectedTicketId
  ) {
    return { allowed: false, reasonCode: "TICKET_SCOPE_MISMATCH" };
  }
  if (
    context.expectedTicketItemId &&
    att.ticketItemId &&
    att.ticketItemId !== context.expectedTicketItemId
  ) {
    return { allowed: false, reasonCode: "TICKET_SCOPE_MISMATCH" };
  }
  if (att.accessExpired) {
    return { allowed: false, reasonCode: "ACCESS_EXPIRED" };
  }
  if (att.authorizedAccessExpiresAt) {
    const expMs = Date.parse(att.authorizedAccessExpiresAt);
    if (Number.isFinite(expMs) && expMs <= Date.now()) {
      return { allowed: false, reasonCode: "ACCESS_EXPIRED" };
    }
  }

  // 1. Prefer authorized remote backend URL when available (never internal storage paths)
  if (att.authorizedAccessUrl) {
    if (isUnsafeInternalStorageReference(att.authorizedAccessUrl)) {
      return { allowed: false, reasonCode: "UNSAFE_STORAGE_PATH" };
    }
    return {
      allowed: true,
      safeRemoteUrl: att.authorizedAccessUrl,
      sourceKind: "AUTHORIZED_REMOTE",
    };
  }

  // 2. R11-F10: Submitted evidence retrieved via authoritative auth-checked adapter
  // (separate from Draft Binary Ownership so reopening submitted evidence works after Draft cleanup)
  if (context.hasAuthoritativeSubmittedBlob) {
    return {
      allowed: true,
      safeRemoteUrl: null,
      sourceKind: "AUTHORITATIVE_SUBMITTED_BLOB",
    };
  }

  // 3. When localBlobKey exists, ALWAYS rely on fresh local Blob hydration rather than
  // trusting a potentially revoked transient blob: previewUrl (F06)
  if (att.localBlobKey) {
    if (context.hasLocalBlob) {
      return {
        allowed: true,
        safeRemoteUrl: null,
        sourceKind: "LOCAL_BLOB",
      };
    }
    return { allowed: false, reasonCode: "MISSING_LOCAL_BLOB" };
  }

  // 4. Fallback to explicit previewUrl (only when safe & not revoked)
  if (att.previewUrl) {
    if (isUnsafeInternalStorageReference(att.previewUrl)) {
      return { allowed: false, reasonCode: "UNSAFE_STORAGE_PATH" };
    }
    if (att.previewUrl.startsWith("blob:") && context.isPreviewUrlRevoked) {
      return { allowed: false, reasonCode: "REVOKED_OBJECT_URL" };
    }
    return {
      allowed: true,
      safeRemoteUrl: att.previewUrl,
      sourceKind: "LIVE_PREVIEW_URL",
    };
  }

  if (context.hasLocalBlob) {
    return {
      allowed: true,
      safeRemoteUrl: null,
      sourceKind: "LOCAL_BLOB",
    };
  }

  return { allowed: false, reasonCode: "NO_PREVIEW_SOURCE" };
}

/**
 * F02 — Derive presentation-only multi-item submission progress.
 * NEVER creates a new persisted Backend Ticket status.
 */
export function deriveMultiItemSubmissionProgress(
  items: Array<{
    isImmutable?: boolean;
    isSubmitted?: boolean;
    submissionState?: string;
    submitStatus?: "IDLE" | "SUBMITTING" | "SUBMITTED" | "FAILED";
  }>
): {
  derivedUiState: DerivedMultiItemUiState;
  totalCount: number;
  submittedCount: number;
  failedCount: number;
  remainingCount: number;
} {
  const totalCount = items.length;
  let submittedCount = 0;
  let failedCount = 0;
  for (const item of items) {
    const isDone =
      Boolean(item.isImmutable) ||
      Boolean(item.isSubmitted) ||
      item.submissionState === "SUBMITTED" ||
      item.submitStatus === "SUBMITTED";
    if (isDone) {
      submittedCount += 1;
    } else if (item.submitStatus === "FAILED") {
      failedCount += 1;
    }
  }
  const remainingCount = Math.max(0, totalCount - submittedCount);
  const derivedUiState: DerivedMultiItemUiState =
    totalCount > 0 && submittedCount === totalCount
      ? "ALL_SUBMITTED"
      : submittedCount > 0
      ? "PARTIALLY_SUBMITTED"
      : "NOT_SUBMITTED";
  return {
    derivedUiState,
    totalCount,
    submittedCount,
    failedCount,
    remainingCount,
  };
}

/**
 * F04 — Monotonic reconciliation for multi-item TicketItems.
 * Prevents stale closures or delayed out-of-order responses from overwriting or
 * downgrading an already-submitted immutable item back to NOT_SUBMITTED.
 */
export function reconcileTicketItemsMonotonically(
  currentItems: AttendanceTicketItem[] | undefined,
  incomingSubmittedItem: AttendanceTicketItem | null,
  authoritativeServerItems?: AttendanceTicketItem[] | null
): AttendanceTicketItem[] | undefined {
  const baseList =
    currentItems && currentItems.length > 0
      ? currentItems
      : authoritativeServerItems && authoritativeServerItems.length > 0
      ? authoritativeServerItems
      : undefined;
  if (!baseList) return currentItems;

  const serverMap = new Map<string, AttendanceTicketItem>();
  if (Array.isArray(authoritativeServerItems)) {
    for (const srv of authoritativeServerItems) {
      serverMap.set(srv.itemId, srv);
    }
  }

  return baseList.map((existing) => {
    const existingLocked =
      Boolean(existing.isImmutable) || existing.submissionState === "SUBMITTED";
    const srv = serverMap.get(existing.itemId);
    const srvLocked =
      Boolean(srv?.isImmutable) || srv?.submissionState === "SUBMITTED";

    // Priority 1: If this is the item just committed, apply it (unless existing was already locked with snapshot)
    if (incomingSubmittedItem && existing.itemId === incomingSubmittedItem.itemId) {
      if (existingLocked && existing.submittedSnapshot) {
        return existing;
      }
      return {
        ...existing,
        ...incomingSubmittedItem,
        itemType: incomingSubmittedItem.itemType ?? existing.itemType,
        itemTitle: incomingSubmittedItem.itemTitle ?? existing.itemTitle,
        deviationContext:
          incomingSubmittedItem.deviationContext ?? existing.deviationContext,
        isEmbeddedMissingOut:
          incomingSubmittedItem.isEmbeddedMissingOut ??
          existing.isEmbeddedMissingOut,
        systemClosureNote:
          incomingSubmittedItem.systemClosureNote ?? existing.systemClosureNote,
        isImmutable: true,
        submissionState: "SUBMITTED",
      };
    }

    // Priority 2: Monotonic preservation — NEVER downgrade an already-locked local item
    if (existingLocked) {
      return existing;
    }

    // Priority 3: Promote to server-authoritative submitted snapshot if backend already confirmed it
    if (srv && srvLocked) {
      return {
        ...existing,
        ...srv,
        itemType: srv.itemType ?? existing.itemType,
        itemTitle: srv.itemTitle ?? existing.itemTitle,
        deviationContext: srv.deviationContext ?? existing.deviationContext,
        isEmbeddedMissingOut:
          srv.isEmbeddedMissingOut ?? existing.isEmbeddedMissingOut,
        systemClosureNote: srv.systemClosureNote ?? existing.systemClosureNote,
        isImmutable: true,
        submissionState: "SUBMITTED",
      };
    }

    return existing;
  });
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}



