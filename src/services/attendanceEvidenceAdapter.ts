/**
 * HMK HRM Mobile — Attendance Evidence & Travel API Adapter Layer
 *
 * GOVERNANCE (RULE 07, Section 10):
 * - All physical production REST endpoints are currently CONTRACT_PENDING.
 * - HttpAttendanceEvidenceApiAdapter: Production-ready typed adapter (never fabricates IDs or fake success).
 * - MockAttendanceEvidenceApiAdapter: Explicitly flagged isMockMode = true ("MOCK / QA ONLY").
 *   Supports simulating 200, 400, 403, 409, 413, 415, 422, 423, 500, UPLOADED (not SERVER_VALIDATED),
 *   network offline, cross-device submit, remote auto-cancel, G01 Travel revalidation, and OB-08 permissions.
 * - NEVER claim REAL_API_PASS when running on MockAttendanceEvidenceApiAdapter.
 */

import type {
  AttendanceRegularizationState,
  AttendanceTicketItem,
  CheckInCommitOutcome,
  EvidenceAttachment,
  ExceptionCategory,
  OfflineDraftRecord,
  ProvisionalSecurityContext,
  RawAttendanceFacts,
  SubmissionMode,
  SubmissionSnapshot,
  SystemClosureClassification,
  TicketDecisionReadback,
  TicketPermissions,
  TravelEligibilityModel,
  TravelIncidentCategory,
  TravelResolutionReadback,
  TravelSegmentDirection,
} from "@/types/attendanceEvidence";
import {
  isAttachmentSubmissionEligible,
  isTimezoneAwareIsoTimestamp,
  isValidCommittedAttendanceStatus,
  reconcileTicketItemsMonotonically,
  resolveEffectiveTravelWindow,
  resolveTicketCardinalityModel,
  resolveTravelEligibilityFromEntities,
  validateEvidenceFile,
  validateExplanationSubmission,
  validateTravelClaim,
  type AuthoritativeTargetAssignment,
  type LinkedAttendanceSessionLike,
  type LinkedShiftEntityLike,
} from "@/lib/evidenceValidation";
import { offlineDraftStore } from "@/services/offlineDraftStore";

export interface ApiErrorResult {
  ok: false;
  httpStatus: number;
  errorCode: string;
  message: string;
  isNetworkError?: boolean;
  isMockSimulated?: boolean;
}

export interface ApiSuccessResult<T> {
  ok: true;
  httpStatus: number;
  data: T;
  isMockSimulated?: boolean;
}

export type ApiResponse<T> = ApiSuccessResult<T> | ApiErrorResult;

export function isApiError<T>(res: ApiResponse<T>): res is ApiErrorResult {
  return res.ok === false;
}

export interface EnsureSecurityTicketRequest {
  idempotencyKey: string;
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

export interface EnsureSecurityTicketResponse {
  ticketId: string;
  isNewlyCreated: boolean;
  ticketStatus: "PENDING";
  employeeId: string;
  hasSubmittedExplanation: boolean;
  explanationItem?: AttendanceTicketItem;
  permissions: TicketPermissions;
  createdAt: string;
}

export interface EnsureTravelTicketRequest {
  idempotencyKey: string;
  employeeId: string;
  travelSegmentId: string;
  dispatchGroupId?: string;
  segmentDirection: TravelSegmentDirection;
  sourceBranchId: string;
  sourceBranchName: string;
  destinationBranchId: string;
  destinationBranchName: string;
  eligibilitySnapshot?: TravelEligibilityModel;
}

export interface EnsureTravelTicketResponse {
  ticketId: string;
  isNewlyCreated: boolean;
  ticketStatus: "PENDING";
  employeeId: string;
  hasSubmittedTravelClaim: boolean;
  travelEligibility?: TravelEligibilityModel | null;
  permissions: TicketPermissions;
  createdAt: string;
}

export interface UploadEvidenceRequest {
  ticketId: string;
  /** Optional TicketItem ID for multi-item attachment ownership binding (F05 — backend CONTRACT_PENDING) */
  ticketItemId?: string | null;
  employeeId: string;
  file: File | Blob;
  fileName?: string;
  mimeType?: string;
  previewUrl?: string;
  localId: string;
  signal?: AbortSignal;
}

export interface SubmitExplanationRequest {
  idempotencyKey: string;
  ticketId: string;
  /** Optional TicketItem ID for multi-item tickets (Q03/F03; multi-item batch REST endpoint is CONTRACT_PENDING) */
  itemId?: string;
  ticketType: string;
  employeeId: string;
  submissionMode: SubmissionMode;
  exceptionCategory?: ExceptionCategory;
  reason: string;
  attachments: EvidenceAttachment[];
  resolutionBranchCommitment?: "ATTENDANCE_EXCEPTION_CONFIRMED" | null;
}

export interface SubmitExplanationResponse {
  itemId: string;
  ticketId: string;
  submissionState: "SUBMITTED";
  isImmutable: true;
  submittedAt: string;
  submittedSnapshot: SubmissionSnapshot;
  ticketStatus: "PENDING" | "APPROVED" | "REJECTED" | "AUTO_REJECTED" | "CANCELLED";
  regularizationState: AttendanceRegularizationState;
  resolutionPath?: "ATTENDANCE_CORRECTION" | "BACKDATED_LEAVE" | null;
  permissions: TicketPermissions;
}

export interface AuthoritativeTicketDetailResponse {
  ticketId: string;
  ticketType: string;
  employeeId: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "AUTO_REJECTED" | "CANCELLED";
  isPeriodLocked: boolean;
  resolutionPath?: "ATTENDANCE_CORRECTION" | "BACKDATED_LEAVE" | null;
  rawAttendanceFacts: RawAttendanceFacts;
  explanationItem?: AttendanceTicketItem | null;
  /** F02/F04: Authoritative multi-item TicketItems list when present */
  ticketItems?: AttendanceTicketItem[] | null;
  travelEligibility?: TravelEligibilityModel | null;
  decisionReadback?: TicketDecisionReadback | null;
  permissions: TicketPermissions;
}

export interface SubmitTravelClaimRequest {
  idempotencyKey: string;
  ticketId: string;
  employeeId: string;
  travelSegmentId: string;
  dispatchGroupId?: string;
  segmentDirection: TravelSegmentDirection;
  claimedTravelMinutes: number;
  hasIncident: boolean;
  incidentCategory?: TravelIncidentCategory;
  claimedExceptionMinutes: number;
  incidentReason?: string;
  incidentAttachments: EvidenceAttachment[];
}

export interface SubmitTravelClaimResponse {
  ticketId: string;
  itemId: string;
  submissionState: "SUBMITTED";
  isImmutable: true;
  costCenterBranchId: string;
  costCenterBranchName: string;
  effectiveWindowMinutes: number;
  submittedAt: string;
  submittedSnapshot: SubmissionSnapshot;
}

export interface AuthorizedAttachmentBlobRequest {
  attachmentId: string;
  employeeId: string;
  ticketId?: string | null;
  ticketItemId?: string | null;
}

export interface AuthorizedAttachmentBlobResponse {
  attachmentId: string;
  blob: Blob;
  fileName: string;
  mimeType: string;
  isMockSimulated?: boolean;
}

export interface IAttendanceEvidenceApiAdapter {
  readonly isMockMode: boolean;
  readonly contractStatus: "CONTRACT_PENDING" | "CONNECTED";

  ensureSecurityTicket(
    req: EnsureSecurityTicketRequest
  ): Promise<ApiResponse<EnsureSecurityTicketResponse>>;

  ensureTravelTicket(
    req: EnsureTravelTicketRequest
  ): Promise<ApiResponse<EnsureTravelTicketResponse>>;

  uploadEvidence(
    req: UploadEvidenceRequest
  ): Promise<ApiResponse<EvidenceAttachment>>;

  submitExplanation(
    req: SubmitExplanationRequest
  ): Promise<ApiResponse<SubmitExplanationResponse>>;

  getTicketDetail(
    ticketId: string,
    employeeId: string
  ): Promise<ApiResponse<AuthoritativeTicketDetailResponse>>;

  /**
   * R11-F10: Authorized submitted evidence retrieval separated from Draft Binary Ownership.
   * Production HTTP contract remains CONTRACT_PENDING (never fabricates fake signed URLs).
   */
  getAuthorizedAttachmentBlob(
    req: AuthorizedAttachmentBlobRequest
  ): Promise<ApiResponse<AuthorizedAttachmentBlobResponse>>;

  getTravelEligibility(
    segmentId: string,
    employeeId: string
  ): Promise<ApiResponse<TravelEligibilityModel>>;

  submitTravelClaim(
    req: SubmitTravelClaimRequest
  ): Promise<ApiResponse<SubmitTravelClaimResponse>>;

  getTravelResolution(
    ticketId: string,
    employeeId: string
  ): Promise<ApiResponse<TravelResolutionReadback>>;
}

/**
 * Production-ready HTTP Adapter (CONTRACT_PENDING — Backend T01/T03/T05 endpoints not yet deployed).
 * Never manufactures fake ticketIds, fake attachmentIds, or fake success.
 */
export class HttpAttendanceEvidenceApiAdapter implements IAttendanceEvidenceApiAdapter {
  readonly isMockMode = false;
  readonly contractStatus = "CONTRACT_PENDING" as const;

  constructor(private readonly baseUrl: string = "/api/v1/attendance") {}

  private async requestJson<T>(
    path: string,
    init?: RequestInit
  ): Promise<ApiResponse<T>> {
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          ...(init?.headers || {}),
        },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          httpStatus: res.status,
          errorCode: body.errorCode || `HTTP_${res.status}`,
          message: body.message || "Yêu cầu đến hệ thống thất bại.",
        };
      }
      return { ok: true, httpStatus: res.status, data: body as T };
    } catch {
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "NETWORK_ERROR",
        message: "Không thể kết nối máy chủ. Dữ liệu được giữ ở trạng thái chờ gửi.",
        isNetworkError: true,
      };
    }
  }

  ensureSecurityTicket(req: EnsureSecurityTicketRequest) {
    return this.requestJson<EnsureSecurityTicketResponse>("/security-tickets/ensure", {
      method: "POST",
      headers: { "Idempotency-Key": req.idempotencyKey },
      body: JSON.stringify(req),
    });
  }

  ensureTravelTicket(req: EnsureTravelTicketRequest) {
    return this.requestJson<EnsureTravelTicketResponse>("/travel-tickets/ensure", {
      method: "POST",
      headers: { "Idempotency-Key": req.idempotencyKey },
      body: JSON.stringify(req),
    });
  }

  async uploadEvidence(req: UploadEvidenceRequest): Promise<ApiResponse<EvidenceAttachment>> {
    if (req.signal?.aborted) {
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "UPLOAD_CANCELLED",
        message: "Tải tệp lên đã bị hủy.",
      };
    }

    const isBlob = typeof Blob !== "undefined" && req.file instanceof Blob;
    if (!isBlob) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: "INVALID_BINARY_PAYLOAD",
        message: "Thiếu dữ liệu tệp nhị phân (File/Blob) hợp lệ để tải lên.",
      };
    }

    const fileName = req.fileName || (req.file as File).name || "evidence.bin";
    const mimeType = req.mimeType || req.file.type || "";

    const check = validateEvidenceFile({
      name: fileName,
      type: mimeType,
      size: req.file.size,
    });
    if (!check.valid) {
      return {
        ok: false,
        httpStatus: check.errorCode === "FILE_TOO_LARGE" ? 413 : 415,
        errorCode: check.errorCode || "VALIDATION_FAILED",
        message: check.errorMessage || "Tệp không hợp lệ.",
      };
    }

    const formData = new FormData();
    formData.append("file", req.file, fileName);
    formData.append("ticketId", req.ticketId);
    if (req.ticketItemId) {
      formData.append("ticketItemId", req.ticketItemId);
    }
    formData.append("employeeId", req.employeeId);
    formData.append("localId", req.localId);

    try {
      // Do NOT set Content-Type manually; browser/fetch sets multipart/form-data boundary automatically
      const res = await fetch(
        `${this.baseUrl}/tickets/${encodeURIComponent(req.ticketId)}/attachments`,
        {
          method: "POST",
          body: formData,
          signal: req.signal,
        }
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          httpStatus: res.status,
          errorCode: body.errorCode || `HTTP_${res.status}`,
          message: body.message || "Tải tệp bằng chứng lên máy chủ thất bại.",
        };
      }
      return { ok: true, httpStatus: res.status, data: body as EvidenceAttachment };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return {
          ok: false,
          httpStatus: 0,
          errorCode: "UPLOAD_CANCELLED",
          message: "Tải tệp lên đã bị hủy.",
        };
      }
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "NETWORK_ERROR",
        message: "Không thể kết nối máy chủ khi tải tệp. Tệp được giữ ở trạng thái chờ gửi.",
        isNetworkError: true,
      };
    }
  }

  submitExplanation(req: SubmitExplanationRequest) {
    return this.requestJson<SubmitExplanationResponse>(
      `/tickets/${encodeURIComponent(req.ticketId)}/explanations`,
      {
        method: "POST",
        headers: { "Idempotency-Key": req.idempotencyKey },
        body: JSON.stringify({
          itemId: req.itemId ?? undefined,
          submissionMode: req.submissionMode,
          exceptionCategory: req.exceptionCategory,
          reason: req.reason,
          attachmentIds: req.attachments.map((a) => a.attachmentId).filter(Boolean),
          resolutionBranchCommitment: req.resolutionBranchCommitment ?? null,
        }),
      }
    );
  }

  getTicketDetail(ticketId: string) {
    return this.requestJson<AuthoritativeTicketDetailResponse>(
      `/tickets/${encodeURIComponent(ticketId)}`
    );
  }

  getTravelEligibility(segmentId: string) {
    return this.requestJson<TravelEligibilityModel>(
      `/travel-segments/${encodeURIComponent(segmentId)}/eligibility`
    );
  }

  submitTravelClaim(req: SubmitTravelClaimRequest) {
    return this.requestJson<SubmitTravelClaimResponse>(
      `/tickets/${encodeURIComponent(req.ticketId)}/travel-claim`,
      {
        method: "POST",
        headers: { "Idempotency-Key": req.idempotencyKey },
        body: JSON.stringify({
          travelSegmentId: req.travelSegmentId,
          dispatchGroupId: req.dispatchGroupId,
          segmentDirection: req.segmentDirection,
          claimedTravelMinutes: req.claimedTravelMinutes,
          hasIncident: req.hasIncident,
          incidentCategory: req.incidentCategory,
          claimedExceptionMinutes: req.claimedExceptionMinutes,
          incidentReason: req.incidentReason,
          incidentAttachmentIds: req.incidentAttachments
            .map((a) => a.attachmentId)
            .filter(Boolean),
        }),
      }
    );
  }

  getTravelResolution(ticketId: string) {
    return this.requestJson<TravelResolutionReadback>(
      `/tickets/${encodeURIComponent(ticketId)}/travel-resolution`
    );
  }

  async getAuthorizedAttachmentBlob(
    _req: AuthorizedAttachmentBlobRequest
  ): Promise<ApiResponse<AuthorizedAttachmentBlobResponse>> {
    return {
      ok: false,
      httpStatus: 501,
      errorCode: "CONTRACT_PENDING",
      message:
        "API truy xuất tệp bằng chứng đã nộp có phân quyền từ máy chủ hiện đang chờ hoàn thiện (CONTRACT_PENDING).",
    };
  }
}

export interface MockAdapterFaultConfig {
  offline?: boolean;
  failNextUpload?: boolean;
  /** Simulates QA-R11-19: upload returns UPLOADED but NOT SERVER_VALIDATED */
  returnUploadedOnlyWithoutServerValidation?: boolean;
  failNextEnsureSecurity?: boolean;
  failNextSubmit?: boolean;
  simulatedLatencyMs?: number;
}

interface MockTicketRecord {
  ticketId: string;
  ticketType: string;
  employeeId: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "AUTO_REJECTED" | "CANCELLED";
  isPeriodLocked: boolean;
  shiftId?: string;
  actionType?: "CHECK_IN" | "CHECK_OUT";
  violationType?: "GPS" | "WIFI" | "DEVICE";
  rawAttendanceFacts: RawAttendanceFacts;
  explanationItem?: AttendanceTicketItem | null;
  ticketItems?: AttendanceTicketItem[] | null;
  travelEligibility?: TravelEligibilityModel | null;
  travelSubmittedSnapshot?: SubmissionSnapshot | null;
  travelResolution?: TravelResolutionReadback | null;
  decisionReadback?: TicketDecisionReadback | null;
  hasConflictingResolution?: boolean;
  resolutionPath?: "ATTENDANCE_CORRECTION" | "BACKDATED_LEAVE" | null;
  createdAt: string;
}

interface IdempotencyCacheEntry<T> {
  operation: "ENSURE_SECURITY" | "ENSURE_TRAVEL" | "SUBMIT_EXPLANATION" | "SUBMIT_TRAVEL";
  employeeId: string;
  targetId: string;
  fingerprint: string;
  response: T;
}

export interface TrustedAssignmentRecord {
  id: string;
  shiftId: string;
  employeeId: string;
  branchId?: string;
  dispatchGroupId?: string;
  trustOrigin: "TRUSTED_REGISTRY" | "COMMITTED_ASSIGNMENT";
  seededAt: string;
}

export interface CommittedAttendanceRecord {
  sessionId: string;
  shiftId: string;
  employeeId: string;
  branchId?: string;
  dispatchGroupId?: string;
  status: string;
  checkInTimeIso: string;
  checkOutTimeIso?: string | null;
  closeSource?: SystemClosureClassification;
  provenance: "NEW_PUNCH_COMMITTED" | "QA_FIXTURE" | "HISTORICAL_COMMITTED";
  committedAt: string;
}

function toCommittedIsoTimestamp(val?: Date | string | null): string | null {
  if (!val) return null;
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString();
  }
  const trimmed = String(val).trim();
  if (!isTimezoneAwareIsoTimestamp(trimmed)) return null;
  const ms = Date.parse(trimmed);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

/**
 * MOCK / QA ONLY Adapter — simulates authoritative T01/T03/T05 server rules locally.
 * Explicitly marks every response with isMockSimulated: true.
 */
export class MockAttendanceEvidenceApiAdapter implements IAttendanceEvidenceApiAdapter {
  readonly isMockMode = true;
  readonly contractStatus = "CONTRACT_PENDING" as const;

  public faults: MockAdapterFaultConfig = {
    offline: false,
    failNextUpload: false,
    returnUploadedOnlyWithoutServerValidation: false,
    failNextEnsureSecurity: false,
    failNextSubmit: false,
    simulatedLatencyMs: 0,
  };

  private tickets = new Map<string, MockTicketRecord>();
  private travelSegments = new Map<string, TravelEligibilityModel>();
  private travelSegmentProvenance = new Map<
    string,
    {
      source:
        | "QA_FIXTURE"
        | "INTERNAL_COMMITTED_DISPATCH"
        | "MOCK_TICKET_SEED"
        | "CONTROLLED_CORRECTION"
        | "TRAVEL_SUBMISSION";
      registeredAt: string;
      employeeId: string;
    }
  >();
  /** V5-B04: Authoritative server-side Assignment Registry (never populated from untrusted caller hints) */
  private trustedAssignments = new Map<string, TrustedAssignmentRecord>();
  /** V5-B05: Authoritative Committed Attendance Registry (populated ONLY by NEW_PUNCH_COMMITTED / historical seed) */
  private committedAttendanceRegistry = new Map<string, CommittedAttendanceRecord>();
  private attachmentsRegistry = new Map<
    string,
    {
      attachment: EvidenceAttachment;
      blobSize: number;
      hasBlob: boolean;
      /** R11-F10: Authoritative mock server-side stored binary, independent of client Draft blobs */
      blob?: Blob | null;
      lockedToTicketId?: string | null;
      lockedToItemId?: string | null;
      accessRevokedOrExpired?: boolean;
    }
  >();
  private ensureIdempotencyCache = new Map<string, IdempotencyCacheEntry<EnsureSecurityTicketResponse>>();
  private ensureTravelIdempotencyCache = new Map<string, IdempotencyCacheEntry<EnsureTravelTicketResponse>>();
  private submitIdempotencyCache = new Map<string, IdempotencyCacheEntry<SubmitExplanationResponse>>();
  private travelIdempotencyCache = new Map<string, IdempotencyCacheEntry<SubmitTravelClaimResponse>>();
  private travelClaimsBySegment = new Map<string, SubmitTravelClaimResponse>();
  private inFlightTravelSegments = new Set<string>();
  private inFlightTravelIdempotency = new Map<
    string,
    {
      employeeId: string;
      targetId: string;
      fingerprint: string;
      promise: Promise<ApiResponse<SubmitTravelClaimResponse>>;
    }
  >();
  private callLog: { op: string; timestamp: string; meta?: Record<string, unknown> }[] = [];
  private seq = 100;

  private isOffline(): boolean {
    return (
      Boolean(this.faults.offline) ||
      (typeof navigator !== "undefined" && navigator.onLine === false)
    );
  }

  private async delay(): Promise<void> {
    const ms = this.faults.simulatedLatencyMs || 0;
    if (ms > 0) {
      await new Promise((r) => setTimeout(r, ms));
    }
  }

  private logCall(op: string, meta?: Record<string, unknown>) {
    this.callLog.push({ op, timestamp: new Date().toISOString(), meta });
  }

  public getCallLog() {
    return [...this.callLog];
  }

  public clearCallLog() {
    this.callLog = [];
  }

  public resetAll() {
    this.tickets.clear();
    this.travelSegments.clear();
    this.travelSegmentProvenance.clear();
    this.trustedAssignments.clear();
    this.committedAttendanceRegistry.clear();
    this.attachmentsRegistry.clear();
    this.ensureIdempotencyCache.clear();
    this.ensureTravelIdempotencyCache.clear();
    this.submitIdempotencyCache.clear();
    this.travelIdempotencyCache.clear();
    this.travelClaimsBySegment.clear();
    this.inFlightTravelSegments.clear();
    this.inFlightTravelIdempotency.clear();
    this.callLog = [];
    this.faults = {
      offline: false,
      failNextUpload: false,
      returnUploadedOnlyWithoutServerValidation: false,
      failNextEnsureSecurity: false,
      failNextSubmit: false,
      simulatedLatencyMs: 0,
    };
  }

  /** V5-B04 MOCK / QA ONLY: Seed an authoritative Shift Assignment into trusted server registry */
  public seedTrustedAssignment(rec: {
    id: string;
    shiftId: string;
    employeeId: string;
    branchId?: string;
    dispatchGroupId?: string;
    trustOrigin?: "TRUSTED_REGISTRY" | "COMMITTED_ASSIGNMENT";
  }): TrustedAssignmentRecord {
    if (!rec.id?.trim() || !rec.shiftId?.trim() || !rec.employeeId?.trim()) {
      throw new Error("INVALID_TRUSTED_ASSIGNMENT: id, shiftId, and employeeId are required.");
    }
    const stored: TrustedAssignmentRecord = {
      id: rec.id.trim(),
      shiftId: rec.shiftId.trim(),
      employeeId: rec.employeeId.trim(),
      branchId: rec.branchId?.trim(),
      dispatchGroupId: rec.dispatchGroupId?.trim(),
      trustOrigin: rec.trustOrigin || "TRUSTED_REGISTRY",
      seededAt: new Date().toISOString(),
    };
    this.trustedAssignments.set(stored.id, stored);
    return stored;
  }

  /** V5-B05 MOCK / QA ONLY: Seed an authoritative committed/historical Attendance session */
  public seedCommittedAttendanceSession(
    session: LinkedAttendanceSessionLike,
    employeeId?: string,
    provenance: "QA_FIXTURE" | "HISTORICAL_COMMITTED" = "QA_FIXTURE"
  ): CommittedAttendanceRecord {
    const resolvedEmpId = (session.employeeId || employeeId || "").trim();
    const checkInTimeIso = toCommittedIsoTimestamp(session.checkInTime);
    if (!session.id?.trim() || !session.shiftId?.trim() || !resolvedEmpId || !checkInTimeIso) {
      throw new Error(
        `INVALID_COMMITTED_ATTENDANCE_SEED: Missing valid id, shiftId, employeeId, or checkInTime for ${session.id}`
      );
    }
    if (!isValidCommittedAttendanceStatus(session.status)) {
      throw new Error(
        `INVALID_ATTENDANCE_STATE: Cannot seed committed attendance with status=${session.status}`
      );
    }
    const rec: CommittedAttendanceRecord = {
      sessionId: session.id.trim(),
      shiftId: session.shiftId.trim(),
      employeeId: resolvedEmpId,
      branchId: session.branchId?.trim(),
      dispatchGroupId: session.dispatchGroupId?.trim(),
      status: session.status,
      checkInTimeIso,
      checkOutTimeIso: toCommittedIsoTimestamp(session.checkOutTime),
      closeSource: session.closeSource,
      provenance,
      committedAt: new Date().toISOString(),
    };
    this.committedAttendanceRegistry.set(rec.sessionId, rec);
    return rec;
  }

  /**
   * V5-B05: Register a runtime Check-In punch in the authoritative committed Attendance registry.
   * STRICT INVARIANT: ONLY `NEW_PUNCH_COMMITTED` creates/commits a new session record.
   * `SAME_SHIFT_RESUMED`, `CHECK_IN_CONFLICT`, and `CHECK_IN_REJECTED` NEVER create or modify committed records.
   */
  public registerCommittedAttendancePunch(params: {
    outcome: CheckInCommitOutcome;
    session?: LinkedAttendanceSessionLike | null;
    employeeId: string;
  }): ApiResponse<CommittedAttendanceRecord | null> {
    if (params.outcome === "SAME_SHIFT_RESUMED") {
      return {
        ok: true,
        httpStatus: 200,
        data: null,
        isMockSimulated: true,
      };
    }
    if (params.outcome !== "NEW_PUNCH_COMMITTED") {
      return {
        ok: false,
        httpStatus: params.outcome === "CHECK_IN_CONFLICT" ? 409 : 422,
        errorCode: "UNCOMMITTED_ATTENDANCE_PROVENANCE",
        message: `Kết quả chấm công (${params.outcome}) không phát sinh bản ghi mới được commit.`,
        isMockSimulated: true,
      };
    }

    const session = params.session;
    const empId = params.employeeId?.trim();
    if (!session || !session.id?.trim() || !session.shiftId?.trim() || !empId) {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: "UNCOMMITTED_ATTENDANCE_PROVENANCE",
        message: "Thiếu dữ liệu bản ghi chấm công hợp lệ để xác nhận commit.",
        isMockSimulated: true,
      };
    }
    if (session.employeeId && session.employeeId !== empId) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "OWNERSHIP_MISMATCH",
        message: "Bản ghi chấm công không thuộc quyền sở hữu của nhân viên.",
        isMockSimulated: true,
      };
    }
    if (!isValidCommittedAttendanceStatus(session.status)) {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: "INVALID_ATTENDANCE_STATE",
        message: "Trạng thái bản ghi chấm công không hợp lệ để commit.",
        isMockSimulated: true,
      };
    }
    const checkInTimeIso = toCommittedIsoTimestamp(session.checkInTime);
    if (!checkInTimeIso) {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: "AMBIGUOUS_OR_OFFSETLESS_TIMESTAMP",
        message: "Thiếu mốc thời gian Check-in hợp lệ có múi giờ.",
        isMockSimulated: true,
      };
    }

    const record: CommittedAttendanceRecord = {
      sessionId: session.id.trim(),
      shiftId: session.shiftId.trim(),
      employeeId: empId,
      branchId: session.branchId?.trim(),
      dispatchGroupId: session.dispatchGroupId?.trim(),
      status: session.status,
      checkInTimeIso,
      checkOutTimeIso: toCommittedIsoTimestamp(session.checkOutTime),
      closeSource: session.closeSource,
      provenance: "NEW_PUNCH_COMMITTED",
      committedAt: new Date().toISOString(),
    };
    this.committedAttendanceRegistry.set(record.sessionId, record);
    return {
      ok: true,
      httpStatus: 201,
      data: record,
      isMockSimulated: true,
    };
  }

  public hasCommittedAttendanceSession(sessionId: string): boolean {
    return this.committedAttendanceRegistry.has(sessionId);
  }

  public getCommittedAttendanceSession(sessionId: string): CommittedAttendanceRecord | undefined {
    return this.committedAttendanceRegistry.get(sessionId);
  }

  /** Explicit test/fixture helper to seed an attachment into the mock server registry */
  public seedMockAttachment(att: EvidenceAttachment, blobSize?: number) {
    if (!att.attachmentId) return;
    this.attachmentsRegistry.set(att.attachmentId, {
      attachment: { ...att },
      blobSize: blobSize ?? att.sizeBytes,
      hasBlob: true,
    });
  }

  /** Seed/sync a ticket record into the mock authoritative store */
  public upsertMockTicket(rec: Partial<MockTicketRecord> & { ticketId: string; employeeId: string; ticketType: string }) {
    const existing = this.tickets.get(rec.ticketId);
    const merged: MockTicketRecord = {
      ticketId: rec.ticketId,
      ticketType: rec.ticketType,
      employeeId: rec.employeeId,
      status: rec.status ?? existing?.status ?? "PENDING",
      isPeriodLocked: rec.isPeriodLocked ?? existing?.isPeriodLocked ?? false,
      shiftId: rec.shiftId ?? existing?.shiftId,
      actionType: rec.actionType ?? existing?.actionType,
      violationType: rec.violationType ?? existing?.violationType,
      rawAttendanceFacts: rec.rawAttendanceFacts ??
        existing?.rawAttendanceFacts ?? {
          rawActualInTime: null,
          rawActualOutTime: null,
          rawInStatus: "MISSING",
          rawOutStatus: "MISSING",
        },
      explanationItem:
        rec.explanationItem !== undefined ? rec.explanationItem : existing?.explanationItem ?? null,
      ticketItems:
        rec.ticketItems !== undefined
          ? existing?.ticketItems && rec.ticketItems
            ? reconcileTicketItemsMonotonically(
                existing.ticketItems,
                null,
                rec.ticketItems
              ) ?? rec.ticketItems
            : rec.ticketItems
          : existing?.ticketItems ?? null,
      travelEligibility:
        rec.travelEligibility !== undefined
          ? rec.travelEligibility
          : existing?.travelEligibility ?? null,
      travelSubmittedSnapshot:
        rec.travelSubmittedSnapshot !== undefined
          ? rec.travelSubmittedSnapshot
          : existing?.travelSubmittedSnapshot ?? null,
      travelResolution:
        rec.travelResolution !== undefined
          ? rec.travelResolution
          : existing?.travelResolution ?? null,
      decisionReadback:
        rec.decisionReadback !== undefined
          ? rec.decisionReadback
          : existing?.decisionReadback ?? null,
      hasConflictingResolution:
        rec.hasConflictingResolution ?? existing?.hasConflictingResolution ?? false,
      resolutionPath:
        rec.resolutionPath !== undefined ? rec.resolutionPath : existing?.resolutionPath ?? null,
      createdAt: rec.createdAt ?? existing?.createdAt ?? new Date().toISOString(),
    };
    this.tickets.set(merged.ticketId, merged);
    if (merged.travelEligibility) {
      const segOwner = merged.travelEligibility.employeeId || merged.employeeId;
      if (segOwner !== merged.employeeId) {
        throw new Error(
          `Travel segment ownership mismatch on upsertMockTicket(${merged.ticketId}): ${segOwner} !== ${merged.employeeId}`
        );
      }
      this.commitAuthoritativeTravelSegment(
        { ...merged.travelEligibility, employeeId: segOwner },
        "MOCK_TICKET_SEED"
      );
    }
    return merged;
  }

  private hasMatchingImmutableIdentity(
    a: TravelEligibilityModel,
    b: TravelEligibilityModel
  ): boolean {
    return (
      a.segmentId === b.segmentId &&
      (a.employeeId ?? null) === (b.employeeId ?? null) &&
      a.segmentDirection === b.segmentDirection &&
      (a.dispatchGroupId ?? null) === (b.dispatchGroupId ?? null) &&
      (a.sourceShiftId ?? null) === (b.sourceShiftId ?? null) &&
      (a.destinationShiftId ?? null) === (b.destinationShiftId ?? null) &&
      (a.sourceAttendanceRecordId ?? null) === (b.sourceAttendanceRecordId ?? null) &&
      (a.destinationAttendanceRecordId ?? null) === (b.destinationAttendanceRecordId ?? null) &&
      a.sourceBranchId === b.sourceBranchId &&
      a.destinationBranchId === b.destinationBranchId &&
      a.costCenterBranchId === b.costCenterBranchId
    );
  }

  private hasEquivalentSegmentPayload(
    a: TravelEligibilityModel,
    b: TravelEligibilityModel
  ): boolean {
    return (
      this.hasMatchingImmutableIdentity(a, b) &&
      a.eligibilityState === b.eligibilityState &&
      a.windowAuthority === b.windowAuthority &&
      (a.derivedActualAbsenceMinutes ?? null) === (b.derivedActualAbsenceMinutes ?? null) &&
      (a.authorizedTravelWindowMinutes ?? null) === (b.authorizedTravelWindowMinutes ?? null) &&
      a.evaluationRevision === b.evaluationRevision &&
      a.sourceBoundary?.provenance === b.sourceBoundary?.provenance &&
      (a.sourceBoundary?.rawActualTime ?? null) === (b.sourceBoundary?.rawActualTime ?? null) &&
      (a.sourceBoundary?.rawActualTimestamp ?? null) ===
        (b.sourceBoundary?.rawActualTimestamp ?? null) &&
      (a.sourceBoundary?.regularizedTime ?? null) === (b.sourceBoundary?.regularizedTime ?? null) &&
      a.destinationBoundary?.provenance === b.destinationBoundary?.provenance &&
      (a.destinationBoundary?.rawActualTime ?? null) ===
        (b.destinationBoundary?.rawActualTime ?? null) &&
      (a.destinationBoundary?.rawActualTimestamp ?? null) ===
        (b.destinationBoundary?.rawActualTimestamp ?? null) &&
      (a.destinationBoundary?.regularizedTime ?? null) ===
        (b.destinationBoundary?.regularizedTime ?? null)
    );
  }

  private validateSegmentStructure(seg: TravelEligibilityModel): string | null {
    if (!seg.segmentId || !seg.segmentId.trim()) {
      return "MISSING_SEGMENT_ID";
    }
    if (!seg.employeeId || !seg.employeeId.trim()) {
      return "MISSING_EMPLOYEE_ID";
    }
    if (!seg.destinationShiftId || !seg.destinationShiftId.trim()) {
      return "MISSING_DESTINATION_SHIFT_ID";
    }
    if (!seg.sourceBranchId || !seg.destinationBranchId) {
      return "MISSING_BRANCH_IDENTITY";
    }
    if (seg.costCenterBranchId !== seg.destinationBranchId) {
      return "COST_CENTER_MISMATCH";
    }
    if (seg.eligibilityState === "READY_FOR_TRAVEL_RECONCILIATION") {
      if (
        seg.windowAuthority !== "RAW_ACTUAL_PAIR" &&
        seg.windowAuthority !== "BACKEND_AUTHORIZED_REGULARIZED"
      ) {
        return "INVALID_WINDOW_AUTHORITY";
      }
      const effective =
        seg.windowAuthority === "RAW_ACTUAL_PAIR"
          ? seg.derivedActualAbsenceMinutes
          : seg.authorizedTravelWindowMinutes;
      if (typeof effective !== "number" || !Number.isFinite(effective) || effective <= 0) {
        return "INVALID_TRAVEL_WINDOW";
      }
      if (!seg.sourceShiftId && !seg.dispatchGroupId) {
        return "UNLINKED_READY_SEGMENT";
      }
    }
    return null;
  }

  /**
   * Layer A — Private Authoritative Mock Segment Registry Commit.
   * Refuses structural defects and refuses conflicting overwrites of an existing segmentId.
   * Only authorized state transitions (submitTravelClaim) or G01 Controlled Correction reevaluations
   * (with higher evaluationRevision and preserved rawActual fields) may update a segment.
   */
  private commitAuthoritativeTravelSegment(
    seg: TravelEligibilityModel,
    source:
      | "QA_FIXTURE"
      | "INTERNAL_COMMITTED_DISPATCH"
      | "MOCK_TICKET_SEED"
      | "CONTROLLED_CORRECTION"
      | "TRAVEL_SUBMISSION",
    options?: {
      allowAuthorizedReevaluation?: boolean;
      allowStateTransition?: boolean;
    }
  ): TravelEligibilityModel {
    const normalized: TravelEligibilityModel = {
      ...seg,
      segmentId: seg.segmentId?.trim() || "",
      employeeId: seg.employeeId?.trim() || "",
    };

    const structErr = this.validateSegmentStructure(normalized);
    if (structErr) {
      throw new Error(
        `INVALID_TRAVEL_SEGMENT (${structErr}) for segmentId=${normalized.segmentId}`
      );
    }

    const existing = this.travelSegments.get(normalized.segmentId);
    if (existing) {
      if (!this.hasMatchingImmutableIdentity(existing, normalized)) {
        throw new Error(
          `SEGMENT_IMMUTABLE_IDENTITY_CONFLICT: Existing travel segment ${normalized.segmentId} cannot be overwritten with conflicting identity.`
        );
      }

      if (options?.allowAuthorizedReevaluation) {
        if (normalized.evaluationRevision <= existing.evaluationRevision) {
          throw new Error(
            `STALE_REEVALUATION_REVISION: Expected evaluationRevision > ${existing.evaluationRevision} for ${normalized.segmentId}.`
          );
        }
      } else if (options?.allowStateTransition) {
        const validTransition =
          existing.eligibilityState === "READY_FOR_TRAVEL_RECONCILIATION" &&
          normalized.eligibilityState === "SUBMITTED_PENDING_MANAGER";
        if (!validTransition) {
          throw new Error(
            `INVALID_SEGMENT_STATE_TRANSITION: ${existing.eligibilityState} -> ${normalized.eligibilityState}`
          );
        }
      } else if (!this.hasEquivalentSegmentPayload(existing, normalized)) {
        throw new Error(
          `SEGMENT_IMMUTABLE_IDENTITY_CONFLICT: Existing travel segment ${normalized.segmentId} cannot be overwritten without authorized reevaluation.`
        );
      } else {
        // Identical idempotent seed/registration: keep authoritative existing entry untouched
        return existing;
      }
    }

    this.travelSegments.set(normalized.segmentId, normalized);
    this.travelSegmentProvenance.set(normalized.segmentId, {
      source,
      registeredAt: new Date().toISOString(),
      employeeId: normalized.employeeId!,
    });

    // Sync onto matching owned ticket only
    for (const t of this.tickets.values()) {
      if (
        t.travelEligibility?.segmentId === normalized.segmentId &&
        t.employeeId === normalized.employeeId
      ) {
        t.travelEligibility = normalized;
      }
    }
    return normalized;
  }

  /**
   * Layer B — Validated Internal Committed Dispatch Registration.
   * V5-B04: Rejects untrusted caller-synthesized Assignment hints; only queries server-side `this.trustedAssignments`.
   * V5-B05: Verifies both destination & source Attendance records exist in `this.committedAttendanceRegistry`.
   * Evaluates travel eligibility authoritatively from committed domain entities before persisting.
   */
  public registerCommittedDispatchTravelSegment(params: {
    employeeId: string;
    targetShift: LinkedShiftEntityLike;
    targetSession: LinkedAttendanceSessionLike;
    availableShifts: LinkedShiftEntityLike[];
    attendanceSessions: LinkedAttendanceSessionLike[];
    sourceAttendanceRecordId?: string;
    targetAssignment?: AuthoritativeTargetAssignment;
    authoritativeAssignments?: AuthoritativeTargetAssignment[];
  }): ApiResponse<TravelEligibilityModel> {
    // V5-B04: Never trust caller-supplied targetAssignment / authoritativeAssignments unless backed by this.trustedAssignments
    const verifyCallerAssignmentInRegistry = (
      a: AuthoritativeTargetAssignment
    ): TrustedAssignmentRecord | null => {
      const candidate = a.id
        ? this.trustedAssignments.get(a.id)
        : Array.from(this.trustedAssignments.values()).find(
            (t) => t.shiftId === a.shiftId && t.employeeId === a.employeeId
          );
      if (!candidate) return null;
      if (
        candidate.shiftId !== a.shiftId ||
        candidate.employeeId !== a.employeeId ||
        (a.branchId && candidate.branchId && a.branchId !== candidate.branchId)
      ) {
        return null;
      }
      return candidate;
    };

    if (params.targetAssignment) {
      const verified = verifyCallerAssignmentInRegistry(params.targetAssignment);
      if (!verified) {
        return {
          ok: false,
          httpStatus: 403,
          errorCode: "OWNERSHIP_UNVERIFIED",
          message:
            "Phân công ca làm việc từ phía thiết bị không tồn tại trong sổ đăng ký tin cậy của hệ thống.",
          isMockSimulated: true,
        };
      }
    }

    if (params.authoritativeAssignments && params.authoritativeAssignments.length > 0) {
      const allVerified = params.authoritativeAssignments.every(
        (a) => verifyCallerAssignmentInRegistry(a) !== null
      );
      if (!allVerified) {
        return {
          ok: false,
          httpStatus: 403,
          errorCode: "OWNERSHIP_UNVERIFIED",
          message:
            "Danh sách phân công ca từ thiết bị chứa dữ liệu chưa được xác thực trên máy chủ.",
          isMockSimulated: true,
        };
      }
    }

    // V5-B05: Verify destination targetSession exists in authoritative committedAttendanceRegistry
    const committedTarget = this.committedAttendanceRegistry.get(params.targetSession.id);
    if (!committedTarget) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "UNCOMMITTED_ATTENDANCE_PROVENANCE",
        message:
          "Bản ghi chấm công đích chưa được xác nhận commit trong hệ thống. Từ chối tạo chặng di chuyển.",
        isMockSimulated: true,
      };
    }
    if (committedTarget.employeeId !== params.employeeId) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "OWNERSHIP_MISMATCH",
        message: "Bản ghi chấm công đích đã commit thuộc về nhân viên khác.",
        isMockSimulated: true,
      };
    }
    if (committedTarget.shiftId !== params.targetSession.shiftId) {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: "DESTINATION_ATTENDANCE_SHIFT_MISMATCH",
        message: "Mã ca của bản ghi chấm công đích không khớp dữ liệu đã commit.",
        isMockSimulated: true,
      };
    }
    const callerCheckInIso = toCommittedIsoTimestamp(params.targetSession.checkInTime);
    if (
      callerCheckInIso &&
      Date.parse(callerCheckInIso) !== Date.parse(committedTarget.checkInTimeIso)
    ) {
      return {
        ok: false,
        httpStatus: 409,
        errorCode: "UNCOMMITTED_ATTENDANCE_PROVENANCE",
        message: "Mốc thời gian Check-in đích không khớp bản ghi chấm công đã commit.",
        isMockSimulated: true,
      };
    }

    // Query ONLY server-side trusted assignments when calling domain resolver
    const serverTrustedAssignments: AuthoritativeTargetAssignment[] = Array.from(
      this.trustedAssignments.values()
    ).map((t) => ({
      id: t.id,
      shiftId: t.shiftId,
      employeeId: t.employeeId,
      branchId: t.branchId,
      dispatchGroupId: t.dispatchGroupId,
      trustOrigin: t.trustOrigin,
    }));

    const resolved = resolveTravelEligibilityFromEntities({
      employeeId: params.employeeId,
      targetShift: params.targetShift,
      targetSession: params.targetSession,
      availableShifts: params.availableShifts,
      attendanceSessions: params.attendanceSessions,
      sourceAttendanceRecordId: params.sourceAttendanceRecordId,
      targetAssignment: undefined,
      authoritativeAssignments: serverTrustedAssignments,
    });
    if (resolved.eligibilityState === "NOT_ELIGIBLE") {
      const code = resolved.blockingReasonCode || "TRAVEL_NOT_ELIGIBLE";
      const status =
        code === "OWNERSHIP_MISMATCH" || code === "OWNERSHIP_UNVERIFIED" ? 403 : 422;
      return {
        ok: false,
        httpStatus: status,
        errorCode: code,
        message:
          resolved.blockingMessage || "Ngữ cảnh chặng di chuyển không đủ điều kiện đăng ký.",
        isMockSimulated: true,
      };
    }

    // V5-B05: Also verify resolved sourceAttendanceRecordId exists in committedAttendanceRegistry
    const committedSource = resolved.sourceAttendanceRecordId
      ? this.committedAttendanceRegistry.get(resolved.sourceAttendanceRecordId)
      : undefined;
    if (!committedSource) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "UNCOMMITTED_ATTENDANCE_PROVENANCE",
        message:
          "Bản ghi chấm công nguồn chưa được xác nhận commit trong hệ thống. Từ chối tạo chặng di chuyển.",
        isMockSimulated: true,
      };
    }
    if (
      committedSource.employeeId !== params.employeeId ||
      committedSource.shiftId !== resolved.sourceShiftId
    ) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "UNCOMMITTED_ATTENDANCE_PROVENANCE",
        message: "Bản ghi chấm công nguồn không khớp định danh đã commit.",
        isMockSimulated: true,
      };
    }

    const existing = this.travelSegments.get(resolved.segmentId);
    if (existing && !this.hasMatchingImmutableIdentity(existing, resolved)) {
      return {
        ok: false,
        httpStatus: 409,
        errorCode: "SEGMENT_IMMUTABLE_IDENTITY_CONFLICT",
        message: "Mã chặng di chuyển đã tồn tại với định danh không khớp.",
        isMockSimulated: true,
      };
    }

    try {
      const committed = this.commitAuthoritativeTravelSegment(
        resolved,
        "INTERNAL_COMMITTED_DISPATCH"
      );
      return {
        ok: true,
        httpStatus: existing ? 200 : 201,
        data: committed,
        isMockSimulated: true,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        httpStatus: msg.includes("SEGMENT_IMMUTABLE_IDENTITY_CONFLICT") ? 409 : 422,
        errorCode: msg.includes("SEGMENT_IMMUTABLE_IDENTITY_CONFLICT")
          ? "SEGMENT_IMMUTABLE_IDENTITY_CONFLICT"
          : "INVALID_TRAVEL_SEGMENT",
        message: msg,
        isMockSimulated: true,
      };
    }
  }

  /**
   * Layer D — Explicit Guard against Client Display Snapshot promotion.
   * Client UI display snapshots MUST NEVER create READY segments or overwrite registry records.
   */
  public registerClientDisplaySnapshot(
    snapshot: TravelEligibilityModel
  ): ApiResponse<never> {
    const hasConflict = Boolean(snapshot?.segmentId && this.travelSegments.has(snapshot.segmentId));
    return {
      ok: false,
      httpStatus: hasConflict ? 409 : 403,
      errorCode: hasConflict
        ? "SEGMENT_IMMUTABLE_IDENTITY_CONFLICT"
        : "UNVALIDATED_CLIENT_SNAPSHOT_REJECTED",
      message:
        "Bản chụp hiển thị từ thiết bị không thể tự tạo hoặc ghi đè chặng di chuyển READY trên hệ thống.",
      isMockSimulated: true,
    };
  }

  /**
   * Layer C — Explicit QA Fixture Seeding (MOCK / QA ONLY).
   * Enforces structural invariants and refuses conflicting overwrites of existing segmentIds.
   */
  public upsertTravelSegment(seg: TravelEligibilityModel) {
    this.commitAuthoritativeTravelSegment(seg, "QA_FIXTURE");
  }

  /** MOCK / QA ONLY — explicit fixture seeding */
  public seedTravelEligibility(seg: TravelEligibilityModel) {
    this.commitAuthoritativeTravelSegment(seg, "QA_FIXTURE");
  }

  /**
   * Simulates G01 Controlled Correction / Manager Regularization re-evaluation at Backend T05.
   * Preserves immutable Segment identity and NEVER mutates Raw Actual!
   */
  public simulateTravelEligibilityReevaluation(
    segmentId: string,
    patch: Partial<TravelEligibilityModel>
  ): TravelEligibilityModel | null {
    const existing = this.travelSegments.get(segmentId);
    if (!existing) return null;
    const updated: TravelEligibilityModel = {
      ...existing,
      ...patch,
      // Enforce immutable segment identity & owner invariants
      segmentId: existing.segmentId,
      employeeId: existing.employeeId,
      segmentDirection: existing.segmentDirection,
      dispatchGroupId: existing.dispatchGroupId,
      sourceShiftId: existing.sourceShiftId,
      destinationShiftId: existing.destinationShiftId,
      sourceAttendanceRecordId: existing.sourceAttendanceRecordId,
      destinationAttendanceRecordId: existing.destinationAttendanceRecordId,
      sourceBranchId: existing.sourceBranchId,
      destinationBranchId: existing.destinationBranchId,
      costCenterBranchId: existing.costCenterBranchId,
      // Enforce invariant: NEVER overwrite existing rawActualTime / rawActualTimestamp with regularized values
      sourceBoundary: {
        ...existing.sourceBoundary,
        ...(patch.sourceBoundary || {}),
        rawActualTime: existing.sourceBoundary.rawActualTime,
        rawActualTimestamp: existing.sourceBoundary.rawActualTimestamp,
      },
      destinationBoundary: {
        ...existing.destinationBoundary,
        ...(patch.destinationBoundary || {}),
        rawActualTime: existing.destinationBoundary.rawActualTime,
        rawActualTimestamp: existing.destinationBoundary.rawActualTimestamp,
      },
      evaluationRevision: (existing.evaluationRevision || 1) + 1,
      lastEvaluatedAt: new Date().toISOString(),
    };
    return this.commitAuthoritativeTravelSegment(updated, "CONTROLLED_CORRECTION", {
      allowAuthorizedReevaluation: true,
    });
  }

  private computePermissions(rec: MockTicketRecord): TicketPermissions {
    const isPending = rec.status === "PENDING";
    const isLocked = rec.isPeriodLocked;
    const hasSubmitted = Boolean(rec.explanationItem?.isImmutable);
    const hasTravelSubmitted = Boolean(rec.travelSubmittedSnapshot);

    // OB-08: Missing Both submitted with REASON_ONLY STILL allows Backdated Leave
    // as long as ticket is PENDING, period is NOT locked, no conflicting resolution,
    // and resolutionPath is not already ATTENDANCE_CORRECTION or BACKDATED_LEAVE.
    const canRouteToBackdatedLeave =
      rec.ticketType === "missing_both" &&
      isPending &&
      !isLocked &&
      !rec.hasConflictingResolution &&
      rec.resolutionPath !== "ATTENDANCE_CORRECTION" &&
      rec.resolutionPath !== "BACKDATED_LEAVE";

    const hasBlockingConflict =
      Boolean(rec.hasConflictingResolution) || rec.resolutionPath === "BACKDATED_LEAVE";

    return {
      canUploadEvidence: isPending && !isLocked && !hasSubmitted && !hasBlockingConflict,
      canSubmitExplanation: isPending && !isLocked && !hasSubmitted && !hasBlockingConflict,
      canSubmitTravelClaim:
        isPending &&
        !isLocked &&
        !hasTravelSubmitted &&
        rec.travelEligibility?.eligibilityState === "READY_FOR_TRAVEL_RECONCILIATION",
      canRouteToBackdatedLeave,
      canCancelTicket: isPending && !isLocked && !hasSubmitted && rec.ticketType === "device_error",
    };
  }

  async ensureSecurityTicket(
    req: EnsureSecurityTicketRequest
  ): Promise<ApiResponse<EnsureSecurityTicketResponse>> {
    await this.delay();
    this.logCall("ensureSecurityTicket", {
      shiftId: req.shiftId,
      actionType: req.actionType,
      violationType: req.violationType,
    });

    if (this.isOffline() || this.faults.failNextEnsureSecurity) {
      this.faults.failNextEnsureSecurity = false;
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "NETWORK_ERROR",
        message: "Mất kết nối khi khởi tạo phiếu bảo mật. Bản nháp tạm thời được giữ an toàn.",
        isNetworkError: true,
        isMockSimulated: true,
      };
    }

    if (!req.idempotencyKey || !req.idempotencyKey.trim()) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: "IDEMPOTENCY_KEY_REQUIRED",
        message: "Thiếu khóa idempotency khi khởi tạo phiếu bảo mật.",
        isMockSimulated: true,
      };
    }
    if (!req.employeeId || !req.employeeId.trim()) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "OWNERSHIP_MISMATCH",
        message: "Thiếu thông tin nhân viên xác thực.",
        isMockSimulated: true,
      };
    }

    const secTargetId = `${req.shiftId}::${req.actionType}::${req.violationType}::${req.workDate}`;
    const secFingerprint = JSON.stringify({
      shiftId: req.shiftId,
      actionType: req.actionType,
      violationType: req.violationType,
      workDate: req.workDate,
    });

    if (this.ensureIdempotencyCache.has(req.idempotencyKey)) {
      const entry = this.ensureIdempotencyCache.get(req.idempotencyKey)!;
      if (entry.employeeId !== req.employeeId) {
        return {
          ok: false,
          httpStatus: 403,
          errorCode: "IDEMPOTENCY_CONFLICT",
          message: "Khóa idempotency đã được sử dụng bởi tài khoản khác.",
          isMockSimulated: true,
        };
      }
      if (entry.targetId !== secTargetId || entry.fingerprint !== secFingerprint) {
        return {
          ok: false,
          httpStatus: 409,
          errorCode: "IDEMPOTENCY_CONFLICT",
          message: "Khóa idempotency không khớp ngữ cảnh phiếu bảo mật trước đó.",
          isMockSimulated: true,
        };
      }
      const latest = this.tickets.get(entry.response.ticketId);
      if (latest) {
        return {
          ok: true,
          httpStatus: 200,
          data: {
            ...entry.response,
            isNewlyCreated: false,
            hasSubmittedExplanation: Boolean(latest.explanationItem?.isImmutable),
            explanationItem: latest.explanationItem || undefined,
            permissions: this.computePermissions(latest),
          },
          isMockSimulated: true,
        };
      }
    }

    // Active-only duplicate guard (B06): ONLY PENDING blocks creating a second active ticket.
    // Terminal tickets (APPROVED, REJECTED, AUTO_REJECTED, CANCELLED) remain preserved in history.
    let existingActive: MockTicketRecord | undefined;
    for (const t of this.tickets.values()) {
      if (
        t.ticketType === "security_violation" &&
        t.employeeId === req.employeeId &&
        t.shiftId === req.shiftId &&
        t.actionType === req.actionType &&
        t.violationType === req.violationType &&
        t.status === "PENDING"
      ) {
        existingActive = t;
        break;
      }
    }

    if (existingActive) {
      const resp: EnsureSecurityTicketResponse = {
        ticketId: existingActive.ticketId,
        isNewlyCreated: false,
        ticketStatus: "PENDING",
        employeeId: existingActive.employeeId,
        hasSubmittedExplanation: Boolean(existingActive.explanationItem?.isImmutable),
        explanationItem: existingActive.explanationItem || undefined,
        permissions: this.computePermissions(existingActive),
        createdAt: existingActive.createdAt,
      };
      this.ensureIdempotencyCache.set(req.idempotencyKey, {
        operation: "ENSURE_SECURITY",
        employeeId: req.employeeId,
        targetId: secTargetId,
        fingerprint: secFingerprint,
        response: resp,
      });
      return { ok: true, httpStatus: 200, data: resp, isMockSimulated: true };
    }

    // Create new authoritative Security Ticket (D05: NOT blocked by missing attachment)
    this.seq += 1;
    const newId = `TK-SEC-${this.seq}`;
    const nowIso = new Date().toISOString();
    const created: MockTicketRecord = {
      ticketId: newId,
      ticketType: "security_violation",
      employeeId: req.employeeId,
      status: "PENDING",
      isPeriodLocked: false,
      shiftId: req.shiftId,
      actionType: req.actionType,
      violationType: req.violationType,
      rawAttendanceFacts: {
        rawActualInTime: null,
        rawActualOutTime: null,
        rawInStatus: "MISSING",
        rawOutStatus: "MISSING",
      },
      explanationItem: null,
      createdAt: nowIso,
    };
    this.tickets.set(newId, created);

    const resp: EnsureSecurityTicketResponse = {
      ticketId: newId,
      isNewlyCreated: true,
      ticketStatus: "PENDING",
      employeeId: req.employeeId,
      hasSubmittedExplanation: false,
      permissions: this.computePermissions(created),
      createdAt: nowIso,
    };
    this.ensureIdempotencyCache.set(req.idempotencyKey, {
      operation: "ENSURE_SECURITY",
      employeeId: req.employeeId,
      targetId: secTargetId,
      fingerprint: secFingerprint,
      response: resp,
    });
    return { ok: true, httpStatus: 201, data: resp, isMockSimulated: true };
  }

  async ensureTravelTicket(
    req: EnsureTravelTicketRequest
  ): Promise<ApiResponse<EnsureTravelTicketResponse>> {
    await this.delay();
    this.logCall("ensureTravelTicket", {
      employeeId: req.employeeId,
      segmentId: req.travelSegmentId,
    });

    if (this.isOffline()) {
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "NETWORK_ERROR",
        message: "Mất kết nối khi khởi tạo phiếu di chuyển. Bản nháp tạm thời được giữ an toàn.",
        isNetworkError: true,
        isMockSimulated: true,
      };
    }

    if (!req.idempotencyKey || !req.idempotencyKey.trim()) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: "IDEMPOTENCY_KEY_REQUIRED",
        message: "Thiếu khóa idempotency khi khởi tạo phiếu di chuyển.",
        isMockSimulated: true,
      };
    }
    if (!req.employeeId || !req.employeeId.trim()) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "OWNERSHIP_MISMATCH",
        message: "Thiếu thông tin nhân viên xác thực.",
        isMockSimulated: true,
      };
    }

    const travelEnsureTargetId = req.travelSegmentId;
    const travelEnsureFingerprint = JSON.stringify({
      travelSegmentId: req.travelSegmentId,
      dispatchGroupId: req.dispatchGroupId ?? null,
      segmentDirection: req.segmentDirection,
      sourceBranchId: req.sourceBranchId,
      destinationBranchId: req.destinationBranchId,
    });

    if (this.ensureTravelIdempotencyCache.has(req.idempotencyKey)) {
      const entry = this.ensureTravelIdempotencyCache.get(req.idempotencyKey)!;
      if (entry.employeeId !== req.employeeId) {
        return {
          ok: false,
          httpStatus: 403,
          errorCode: "IDEMPOTENCY_CONFLICT",
          message: "Khóa idempotency đã được sử dụng cho nhân viên khác.",
          isMockSimulated: true,
        };
      }
      if (
        entry.targetId !== travelEnsureTargetId ||
        entry.fingerprint !== travelEnsureFingerprint
      ) {
        return {
          ok: false,
          httpStatus: 409,
          errorCode: "IDEMPOTENCY_CONFLICT",
          message: "Khóa idempotency không khớp chặng di chuyển hoặc payload trước đó.",
          isMockSimulated: true,
        };
      }
      const latest = this.tickets.get(entry.response.ticketId);
      if (latest) {
        return {
          ok: true,
          httpStatus: 200,
          data: {
            ...entry.response,
            isNewlyCreated: false,
            hasSubmittedTravelClaim: Boolean(latest.travelSubmittedSnapshot),
            travelEligibility: latest.travelEligibility ?? null,
            permissions: this.computePermissions(latest),
          },
          isMockSimulated: true,
        };
      }
    }

    // V3-B03: Strictly require authoritative server-registered segment (NEVER promote client eligibilitySnapshot!)
    const seg = this.travelSegments.get(req.travelSegmentId);
    const provenance = this.travelSegmentProvenance.get(req.travelSegmentId);

    if (!seg || !provenance) {
      return {
        ok: false,
        httpStatus: 404,
        errorCode: "SEGMENT_NOT_FOUND",
        message: `Không tìm thấy chặng di chuyển hợp lệ (${req.travelSegmentId}) trên hệ thống.`,
        isMockSimulated: true,
      };
    }

    // V3-B01: Enforce travel segment employee ownership
    if (!seg.employeeId || seg.employeeId !== req.employeeId) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "OWNERSHIP_MISMATCH",
        message: "Chặng di chuyển không thuộc quyền sở hữu của nhân viên hiện tại.",
        isMockSimulated: true,
      };
    }

    // Validate segment invariants & reject conflicting client snapshot tampering (V3-B03)
    if (
      !seg.sourceBranchId ||
      !seg.destinationBranchId ||
      seg.costCenterBranchId !== seg.destinationBranchId
    ) {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: "INVALID_SEGMENT",
        message: "Chặng di chuyển thiếu thông tin chi nhánh hoặc Cost Center không hợp lệ.",
        isMockSimulated: true,
      };
    }

    if (
      req.segmentDirection !== seg.segmentDirection ||
      req.sourceBranchId !== seg.sourceBranchId ||
      req.destinationBranchId !== seg.destinationBranchId ||
      (req.dispatchGroupId !== undefined &&
        seg.dispatchGroupId !== undefined &&
        req.dispatchGroupId !== seg.dispatchGroupId)
    ) {
      return {
        ok: false,
        httpStatus: 409,
        errorCode: "SEGMENT_SNAPSHOT_MISMATCH",
        message: "Thông tin chặng di chuyển gửi lên không khớp dữ liệu hệ thống.",
        isMockSimulated: true,
      };
    }

    if (req.eligibilitySnapshot) {
      const snap = req.eligibilitySnapshot;
      const snapshotConflicts =
        snap.segmentId !== seg.segmentId ||
        (Boolean(snap.employeeId) && snap.employeeId !== seg.employeeId) ||
        snap.segmentDirection !== seg.segmentDirection ||
        snap.sourceBranchId !== seg.sourceBranchId ||
        snap.destinationBranchId !== seg.destinationBranchId ||
        snap.costCenterBranchId !== seg.costCenterBranchId ||
        snap.eligibilityState !== seg.eligibilityState ||
        snap.windowAuthority !== seg.windowAuthority ||
        snap.authorizedTravelWindowMinutes !== seg.authorizedTravelWindowMinutes ||
        snap.derivedActualAbsenceMinutes !== seg.derivedActualAbsenceMinutes ||
        snap.sourceBoundary?.provenance !== seg.sourceBoundary?.provenance ||
        snap.destinationBoundary?.provenance !== seg.destinationBoundary?.provenance;

      if (snapshotConflicts) {
        return {
          ok: false,
          httpStatus: 409,
          errorCode: "SEGMENT_SNAPSHOT_MISMATCH",
          message: "Bản chụp điều kiện từ thiết bị không khớp với bản ghi hệ thống.",
          isMockSimulated: true,
        };
      }
    }

    // Active-only lookup by (employeeId, travelSegmentId) — B04
    let existingActive: MockTicketRecord | undefined;
    for (const t of this.tickets.values()) {
      if (
        t.ticketType === "travel_return" &&
        t.employeeId === req.employeeId &&
        t.travelEligibility?.segmentId === req.travelSegmentId &&
        t.status === "PENDING"
      ) {
        existingActive = t;
        break;
      }
    }

    if (existingActive) {
      const resp: EnsureTravelTicketResponse = {
        ticketId: existingActive.ticketId,
        isNewlyCreated: false,
        ticketStatus: "PENDING",
        employeeId: existingActive.employeeId,
        hasSubmittedTravelClaim: Boolean(existingActive.travelSubmittedSnapshot),
        travelEligibility: existingActive.travelEligibility ?? seg,
        permissions: this.computePermissions(existingActive),
        createdAt: existingActive.createdAt,
      };
      this.ensureTravelIdempotencyCache.set(req.idempotencyKey, {
        operation: "ENSURE_TRAVEL",
        employeeId: req.employeeId,
        targetId: travelEnsureTargetId,
        fingerprint: travelEnsureFingerprint,
        response: resp,
      });
      return { ok: true, httpStatus: 200, data: resp, isMockSimulated: true };
    }

    this.seq += 1;
    const newId = `TK-TRV-${this.seq}`;
    const nowIso = new Date().toISOString();
    const created: MockTicketRecord = {
      ticketId: newId,
      ticketType: "travel_return",
      employeeId: req.employeeId,
      status: "PENDING",
      isPeriodLocked: false,
      rawAttendanceFacts: {
        rawActualInTime: seg.destinationBoundary.rawActualTime ?? null,
        rawActualOutTime: seg.sourceBoundary.rawActualTime ?? null,
        rawInStatus: seg.destinationBoundary.rawActualTime ? "RECORDED" : "MISSING",
        rawOutStatus: seg.sourceBoundary.rawActualTime ? "RECORDED" : "MISSING",
      },
      travelEligibility: seg,
      createdAt: nowIso,
    };
    this.tickets.set(newId, created);

    const resp: EnsureTravelTicketResponse = {
      ticketId: newId,
      isNewlyCreated: true,
      ticketStatus: "PENDING",
      employeeId: req.employeeId,
      hasSubmittedTravelClaim: false,
      travelEligibility: seg,
      permissions: this.computePermissions(created),
      createdAt: nowIso,
    };
    this.ensureTravelIdempotencyCache.set(req.idempotencyKey, {
      operation: "ENSURE_TRAVEL",
      employeeId: req.employeeId,
      targetId: travelEnsureTargetId,
      fingerprint: travelEnsureFingerprint,
      response: resp,
    });
    return { ok: true, httpStatus: 201, data: resp, isMockSimulated: true };
  }

  async uploadEvidence(
    req: UploadEvidenceRequest
  ): Promise<ApiResponse<EvidenceAttachment>> {
    await this.delay();

    if (req.signal?.aborted) {
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "UPLOAD_CANCELLED",
        message: "Tải tệp lên đã bị hủy.",
        isMockSimulated: true,
      };
    }

    const isBlob = typeof Blob !== "undefined" && req.file instanceof Blob;
    if (!isBlob) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: "INVALID_BINARY_PAYLOAD",
        message: "Thiếu dữ liệu tệp nhị phân (File/Blob) hợp lệ.",
        isMockSimulated: true,
      };
    }

    const fileName = req.fileName || (req.file as File).name || "evidence.bin";
    const mimeType = req.mimeType || req.file.type || "";
    const fileSize = req.file.size;

    this.logCall("uploadEvidence", { ticketId: req.ticketId, fileName });

    if (!req.ticketId || req.ticketId.startsWith("provisional")) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: "INVALID_TICKET_BINDING",
        message: "Thiếu mã phiếu hợp lệ từ hệ thống trước khi tải bằng chứng.",
        isMockSimulated: true,
      };
    }

    const check = validateEvidenceFile({
      name: fileName,
      type: mimeType,
      size: fileSize,
    });
    if (!check.valid) {
      return {
        ok: false,
        httpStatus: check.errorCode === "FILE_TOO_LARGE" ? 413 : 415,
        errorCode: check.errorCode || "VALIDATION_FAILED",
        message: check.errorMessage || "Tệp không hợp lệ.",
        isMockSimulated: true,
      };
    }

    if (this.isOffline()) {
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "NETWORK_ERROR",
        message: "Mất kết nối mạng khi tải tệp. Tệp đã được lưu nháp cục bộ.",
        isNetworkError: true,
        isMockSimulated: true,
      };
    }

    if (this.faults.failNextUpload) {
      this.faults.failNextUpload = false;
      return {
        ok: false,
        httpStatus: 500,
        errorCode: "UPLOAD_FAILED",
        message: "Máy chủ gặp lỗi khi tải bằng chứng. Vui lòng thử lại.",
        isMockSimulated: true,
      };
    }

    // B02: Require authoritative ticket to exist in mock server registry
    const ticket = this.tickets.get(req.ticketId);
    if (!ticket) {
      return {
        ok: false,
        httpStatus: 404,
        errorCode: "TICKET_NOT_FOUND",
        message: `Không tìm thấy phiếu ${req.ticketId} trên hệ thống để gắn bằng chứng.`,
        isMockSimulated: true,
      };
    }
    if (ticket.employeeId !== req.employeeId) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "OWNERSHIP_MISMATCH",
        message: "Phiếu không thuộc quyền sở hữu của tài khoản hiện tại.",
        isMockSimulated: true,
      };
    }
    if (ticket.isPeriodLocked) {
      return {
        ok: false,
        httpStatus: 423,
        errorCode: "PERIOD_LOCKED",
        message: "Kỳ công đã khóa. Không thể tải lên bằng chứng.",
        isMockSimulated: true,
      };
    }
    const cardinality = resolveTicketCardinalityModel(ticket.ticketItems);
    if (cardinality.kind === "ITEMIZED_EMPTY_INVALID") {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: "EMPTY_TICKET_ITEMS",
        message: "Phiếu chưa có mục giải trình hợp lệ từ hệ thống (EMPTY_TICKET_ITEMS).",
        isMockSimulated: true,
      };
    }
    const isItemizedTicket = cardinality.isItemized;
    const requestedItemId = req.ticketItemId?.trim() || null;

    // F05 + R11-F08: Validate item-level ownership binding on upload when itemized or itemId supplied
    if (requestedItemId) {
      for (const [otherTid, otherRec] of this.tickets.entries()) {
        if (
          otherTid !== req.ticketId &&
          (otherRec.ticketItems?.some((it) => it.itemId === requestedItemId) ||
            otherRec.explanationItem?.itemId === requestedItemId)
        ) {
          return {
            ok: false,
            httpStatus: 422,
            errorCode: "ITEM_TICKET_MISMATCH",
            message: "Mục giải trình không thuộc phiếu đang thao tác.",
            isMockSimulated: true,
          };
        }
      }
      if (isItemizedTicket) {
        const targetItem = cardinality.items.find(
          (it) => it.itemId === requestedItemId
        );
        if (!targetItem) {
          return {
            ok: false,
            httpStatus: 404,
            errorCode: "ITEM_NOT_FOUND",
            message: `Không tìm thấy mục giải trình ${requestedItemId} trong phiếu ${req.ticketId}.`,
            isMockSimulated: true,
          };
        }
        if (targetItem.isImmutable || targetItem.submissionState === "SUBMITTED") {
          return {
            ok: false,
            httpStatus: 409,
            errorCode: "ITEM_ALREADY_SUBMITTED",
            message: "Mục giải trình đã gửi và khóa, không thể tải thêm bằng chứng.",
            isMockSimulated: true,
          };
        }
      }
    } else if (isItemizedTicket) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: "ITEM_ID_REQUIRED",
        message: "Phiếu có danh sách mục giải trình yêu cầu chỉ định rõ mục khi tải bằng chứng.",
        isMockSimulated: true,
      };
    }

    const hasMutableTicketItem =
      isItemizedTicket &&
      cardinality.items.some(
        (it) => !it.isImmutable && it.submissionState !== "SUBMITTED"
      );
    if (
      ticket.status !== "PENDING" ||
      (ticket.explanationItem?.isImmutable && !hasMutableTicketItem)
    ) {
      return {
        ok: false,
        httpStatus: 409,
        errorCode: "TICKET_LOCKED",
        message: "Phiếu đã khóa hoặc không còn ở trạng thái cho phép tải bằng chứng.",
        isMockSimulated: true,
      };
    }

    if (req.signal?.aborted) {
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "UPLOAD_CANCELLED",
        message: "Tải tệp lên đã bị hủy.",
        isMockSimulated: true,
      };
    }

    this.seq += 1;
    const nowIso = new Date().toISOString();
    const isUploadedOnly = Boolean(this.faults.returnUploadedOnlyWithoutServerValidation);
    const attachmentId = `ATT-MOCK-${this.seq}`;

    const attachment: EvidenceAttachment = {
      localId: req.localId,
      attachmentId,
      ticketId: req.ticketId,
      ticketItemId: requestedItemId,
      employeeId: req.employeeId,
      fileName,
      mimeType,
      extension: check.extension || "",
      sizeBytes: fileSize,
      category: check.category || "IMAGE",
      uploadState: isUploadedOnly ? "UPLOADED" : "SERVER_VALIDATED",
      uploadedAt: nowIso,
      validatedAt: isUploadedOnly ? undefined : nowIso,
      previewUrl: req.previewUrl,
      isMockSimulated: true,
    };

    // Register attachment + uploaded binary in authoritative mock server registry (B02 + F05 + R11-F10)
    const storedServerBlob =
      req.file instanceof Blob && req.file.size > 0
        ? req.file.slice(0, req.file.size, mimeType || req.file.type)
        : null;
    this.attachmentsRegistry.set(attachmentId, {
      attachment: { ...attachment },
      blobSize: fileSize,
      hasBlob: Boolean(storedServerBlob) || fileSize > 0,
      blob: storedServerBlob,
      lockedToTicketId: null,
      lockedToItemId: null,
      accessRevokedOrExpired: false,
    });

    return { ok: true, httpStatus: 201, data: attachment, isMockSimulated: true };
  }

  private validateAuthoritativeAttachments(
    attachments: EvidenceAttachment[],
    ticketId: string,
    employeeId: string,
    expectedTicketItemId?: string | null
  ): ApiErrorResult | null {
    for (const att of attachments) {
      if (!att.attachmentId) {
        return {
          ok: false,
          httpStatus: 422,
          errorCode: "ATTACHMENT_NOT_VALIDATED",
          message: "Tệp bằng chứng chưa có mã xác thực từ máy chủ.",
          isMockSimulated: true,
        };
      }
      const registered = this.attachmentsRegistry.get(att.attachmentId);
      if (!registered || !registered.hasBlob) {
        return {
          ok: false,
          httpStatus: 422,
          errorCode: "ATTACHMENT_NOT_VALIDATED",
          message: `Bằng chứng ${att.attachmentId} chưa được tải lên hợp lệ trên máy chủ.`,
          isMockSimulated: true,
        };
      }
      if (registered.attachment.employeeId !== employeeId) {
        return {
          ok: false,
          httpStatus: 403,
          errorCode: "OWNERSHIP_MISMATCH",
          message: "Bằng chứng đính kèm không thuộc nhân viên đang thao tác.",
          isMockSimulated: true,
        };
      }
      if (registered.attachment.ticketId !== ticketId) {
        return {
          ok: false,
          httpStatus: 422,
          errorCode: "ATTACHMENT_TICKET_MISMATCH",
          message: "Bằng chứng đính kèm thuộc phiếu khác, không khớp phiếu đang gửi.",
          isMockSimulated: true,
        };
      }
      // F05: Immutable submitted snapshot ownership lock — cannot rebind an already-attached file
      if (
        registered.attachment.uploadState === "ATTACHED_TO_SUBMISSION" ||
        (registered.lockedToItemId &&
          registered.lockedToItemId !== (expectedTicketItemId || null))
      ) {
        return {
          ok: false,
          httpStatus: 409,
          errorCode: "ATTACHMENT_ALREADY_BOUND",
          message: "Bằng chứng này đã thuộc một bản gửi cố định và không thể gán sang mục khác.",
          isMockSimulated: true,
        };
      }
      // F05: Authoritative per-item attachment binding check (NEVER trust client-mutated metadata)
      const registeredItemId = registered.attachment.ticketItemId ?? null;
      if (expectedTicketItemId) {
        if (registeredItemId !== expectedTicketItemId) {
          return {
            ok: false,
            httpStatus: 422,
            errorCode: "ATTACHMENT_ITEM_MISMATCH",
            message:
              "Bằng chứng đính kèm thuộc mục giải trình khác, không thể sử dụng cho mục hiện tại.",
            isMockSimulated: true,
          };
        }
        if (att.ticketItemId && att.ticketItemId !== registeredItemId) {
          return {
            ok: false,
            httpStatus: 422,
            errorCode: "ATTACHMENT_ITEM_MISMATCH",
            message: "Thông tin mục giải trình của tệp bằng chứng không khớp bản ghi máy chủ.",
            isMockSimulated: true,
          };
        }
      } else if (registeredItemId !== null) {
        return {
          ok: false,
          httpStatus: 422,
          errorCode: "ATTACHMENT_ITEM_MISMATCH",
          message: "Bằng chứng này được gán cho mục giải trình cụ thể, không khớp phiếu đơn.",
          isMockSimulated: true,
        };
      }
      if (registered.attachment.uploadState !== "SERVER_VALIDATED") {
        return {
          ok: false,
          httpStatus: 422,
          errorCode: "ATTACHMENT_NOT_VALIDATED",
          message: "Bằng chứng chưa đạt trạng thái xác thực máy chủ (SERVER_VALIDATED).",
          isMockSimulated: true,
        };
      }
      if (
        registered.attachment.fileName !== att.fileName ||
        registered.attachment.sizeBytes !== att.sizeBytes ||
        registered.attachment.mimeType !== att.mimeType
      ) {
        return {
          ok: false,
          httpStatus: 422,
          errorCode: "ATTACHMENT_INTEGRITY_MISMATCH",
          message: "Thông tin tệp bằng chứng không khớp dữ liệu đã tải lên máy chủ.",
          isMockSimulated: true,
        };
      }
    }
    return null;
  }

  async submitExplanation(
    req: SubmitExplanationRequest
  ): Promise<ApiResponse<SubmitExplanationResponse>> {
    await this.delay();
    this.logCall("submitExplanation", {
      ticketId: req.ticketId,
      itemId: req.itemId ?? null,
      mode: req.submissionMode,
      idempotencyKey: req.idempotencyKey,
    });

    if (this.isOffline() || this.faults.failNextSubmit) {
      this.faults.failNextSubmit = false;
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "NETWORK_ERROR",
        message: "Mất kết nối mạng. Giải trình được lưu ở trạng thái chờ gửi (WAITING_TO_SEND).",
        isNetworkError: true,
        isMockSimulated: true,
      };
    }

    if (!req.idempotencyKey || !req.idempotencyKey.trim()) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: "IDEMPOTENCY_KEY_REQUIRED",
        message: "Thiếu khóa idempotency khi gửi giải trình.",
        isMockSimulated: true,
      };
    }

    const normalizedItemId = req.itemId?.trim() || undefined;
    const expTargetId = normalizedItemId ? `${req.ticketId}::${normalizedItemId}` : req.ticketId;
    const expFingerprint = JSON.stringify({
      ticketId: req.ticketId,
      itemId: normalizedItemId ?? null,
      ticketType: req.ticketType ?? null,
      submissionMode: req.submissionMode,
      exceptionCategory: req.exceptionCategory ?? null,
      reason: (req.reason || "").trim(),
      attachmentIds: (req.attachments || []).map((a) => a.attachmentId || a.localId).sort(),
      resolutionBranchCommitment: req.resolutionBranchCommitment ?? null,
    });

    if (this.submitIdempotencyCache.has(req.idempotencyKey)) {
      const entry = this.submitIdempotencyCache.get(req.idempotencyKey)!;
      if (entry.employeeId !== req.employeeId) {
        return {
          ok: false,
          httpStatus: 403,
          errorCode: "IDEMPOTENCY_CONFLICT",
          message: "Khóa idempotency đã được sử dụng cho tài khoản khác.",
          isMockSimulated: true,
        };
      }
      if (entry.targetId !== expTargetId || entry.fingerprint !== expFingerprint) {
        return {
          ok: false,
          httpStatus: 409,
          errorCode: "IDEMPOTENCY_CONFLICT",
          message: "Khóa idempotency không khớp phiếu hoặc nội dung giải trình trước đó.",
          isMockSimulated: true,
        };
      }
      return {
        ok: true,
        httpStatus: 200,
        data: entry.response,
        isMockSimulated: true,
      };
    }

    // B03: NEVER implicitly upsert/create unknown ticket inside submitExplanation!
    const ticket = this.tickets.get(req.ticketId);
    if (!ticket) {
      return {
        ok: false,
        httpStatus: 404,
        errorCode: "TICKET_NOT_FOUND",
        message: `Không tìm thấy phiếu ${req.ticketId} trên hệ thống.`,
        isMockSimulated: true,
      };
    }

    if (ticket.employeeId !== req.employeeId) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "OWNERSHIP_MISMATCH",
        message: "Bạn không có quyền gửi giải trình cho phiếu này.",
        isMockSimulated: true,
      };
    }

    if (ticket.isPeriodLocked) {
      return {
        ok: false,
        httpStatus: 423,
        errorCode: "PERIOD_LOCKED",
        message: "Kỳ công đã khóa. Không thể gửi giải trình.",
        isMockSimulated: true,
      };
    }

    if (ticket.status !== "PENDING") {
      return {
        ok: false,
        httpStatus: 409,
        errorCode: "TICKET_TERMINAL_OR_CANCELLED",
        message: `Phiếu đã chuyển trạng thái ${ticket.status} và không thể nhận giải trình.`,
        isMockSimulated: true,
      };
    }

    if (ticket.hasConflictingResolution || ticket.resolutionPath === "BACKDATED_LEAVE") {
      return {
        ok: false,
        httpStatus: 409,
        errorCode: "CONFLICTING_RESOLUTION",
        message:
          ticket.resolutionPath === "BACKDATED_LEAVE"
            ? "Phiếu này đã chuyển sang hướng tạo đơn nghỉ phép, không thể gửi giải trình chấm công."
            : "Phiếu đang có xung đột hướng xử lý trên hệ thống.",
        isMockSimulated: true,
      };
    }

    // F03 + R11-F08: Unified TicketItem cardinality & strict identity guard
    const cardinality = resolveTicketCardinalityModel(ticket.ticketItems);
    if (cardinality.kind === "ITEMIZED_EMPTY_INVALID") {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: "EMPTY_TICKET_ITEMS",
        message: "Phiếu chưa có mục giải trình hợp lệ từ hệ thống (EMPTY_TICKET_ITEMS).",
        isMockSimulated: true,
      };
    }
    const isItemizedTicket = cardinality.isItemized;
    let targetMultiItem: AttendanceTicketItem | null = null;

    if (normalizedItemId) {
      // Check if normalizedItemId belongs to a DIFFERENT ticket first
      for (const [otherTid, otherRec] of this.tickets.entries()) {
        if (
          otherTid !== req.ticketId &&
          (otherRec.ticketItems?.some((it) => it.itemId === normalizedItemId) ||
            otherRec.explanationItem?.itemId === normalizedItemId)
        ) {
          return {
            ok: false,
            httpStatus: 422,
            errorCode: "ITEM_TICKET_MISMATCH",
            message: `Mục giải trình ${normalizedItemId} thuộc phiếu khác (${otherTid}), không thuộc phiếu ${req.ticketId}.`,
            isMockSimulated: true,
          };
        }
      }

      if (isItemizedTicket) {
        const matched =
          cardinality.items.find((it) => it.itemId === normalizedItemId) || null;
        if (!matched) {
          return {
            ok: false,
            httpStatus: 404,
            errorCode: "ITEM_NOT_FOUND",
            message: `Không tìm thấy mục giải trình ${normalizedItemId} trong phiếu ${req.ticketId}.`,
            isMockSimulated: true,
          };
        }
        if (matched.ticketId && matched.ticketId !== req.ticketId) {
          return {
            ok: false,
            httpStatus: 422,
            errorCode: "ITEM_TICKET_MISMATCH",
            message: `Mục giải trình ${normalizedItemId} không khớp mã phiếu ${req.ticketId}.`,
            isMockSimulated: true,
          };
        }
        if (matched.isImmutable || matched.submissionState === "SUBMITTED") {
          return {
            ok: false,
            httpStatus: 409,
            errorCode: "ITEM_ALREADY_SUBMITTED",
            message: "Mục giải trình này đã được gửi trước đó và đã khóa bất biến.",
            isMockSimulated: true,
          };
        }
        targetMultiItem = matched;
      } else {
        // Legacy single-item ticket: if caller passed an explicit itemId that doesn't match, REJECT (no silent fallback)
        if (ticket.explanationItem?.itemId === normalizedItemId) {
          if (
            ticket.explanationItem.isImmutable ||
            ticket.explanationItem.submissionState === "SUBMITTED"
          ) {
            return {
              ok: false,
              httpStatus: 409,
              errorCode: "ITEM_ALREADY_SUBMITTED",
              message: "Mục giải trình này đã được gửi trước đó và đã khóa bất biến.",
              isMockSimulated: true,
            };
          }
        } else {
          return {
            ok: false,
            httpStatus: 404,
            errorCode: "ITEM_NOT_FOUND",
            message: `Không tìm thấy mục giải trình ${normalizedItemId} trong phiếu ${req.ticketId}.`,
            isMockSimulated: true,
          };
        }
      }
    } else if (isItemizedTicket) {
      return {
        ok: false,
        httpStatus: 400,
        errorCode: "ITEM_ID_REQUIRED",
        message: "Phiếu có danh sách mục giải trình yêu cầu chỉ định mã mục hợp lệ khi gửi.",
        isMockSimulated: true,
      };
    } else if (ticket.explanationItem?.isImmutable) {
      return {
        ok: false,
        httpStatus: 409,
        errorCode: "ALREADY_SUBMITTED",
        message: "Phiếu này đã được gửi giải trình trước đó và đã khóa bất biến.",
        isMockSimulated: true,
      };
    }

    // V3-B04: Server-stored ticket.ticketType is authoritative (client CANNOT spoof ticketType to bypass C01!)
    const effectiveTicketType = ticket.ticketType;
    if (req.ticketType && req.ticketType !== effectiveTicketType) {
      return {
        ok: false,
        httpStatus: 422,
        errorCode: "TICKET_TYPE_MISMATCH",
        message: `Loại phiếu gửi lên (${req.ticketType}) không khớp loại phiếu lưu trữ (${effectiveTicketType}).`,
        isMockSimulated: true,
      };
    }

    const expectedAttachmentItemId = targetMultiItem ? targetMultiItem.itemId : null;
    const validation = validateExplanationSubmission({
      ticketType: effectiveTicketType,
      ticketId: req.ticketId,
      ticketItemId: expectedAttachmentItemId,
      employeeId: req.employeeId,
      submissionMode: req.submissionMode,
      exceptionCategory: req.exceptionCategory,
      reason: req.reason,
      attachments: req.attachments,
      isPeriodLocked: ticket.isPeriodLocked,
      branchCommitmentConfirmed:
        effectiveTicketType === "missing_both" && req.submissionMode === "EVIDENCE_EXCEPTION"
          ? req.resolutionBranchCommitment === "ATTENDANCE_EXCEPTION_CONFIRMED"
          : true,
    });

    if (!validation.valid) {
      return {
        ok: false,
        httpStatus: validation.errorCode === "ATTACHMENT_NOT_VALIDATED" ? 422 : 400,
        errorCode: validation.errorCode || "VALIDATION_FAILED",
        message: validation.errorMessage || "Dữ liệu giải trình chưa hợp lệ.",
        isMockSimulated: true,
      };
    }

    // B02 + F05: Verify attachments against authoritative server registry (NEVER trust client attachment metadata)
    if (req.submissionMode === "EVIDENCE_EXCEPTION") {
      const regErr = this.validateAuthoritativeAttachments(
        req.attachments,
        req.ticketId,
        req.employeeId,
        expectedAttachmentItemId
      );
      if (regErr) {
        return regErr;
      }
      const validAtts = req.attachments.every((a) =>
        isAttachmentSubmissionEligible(
          a,
          req.ticketId,
          req.employeeId,
          expectedAttachmentItemId
        )
      );
      if (!validAtts) {
        return {
          ok: false,
          httpStatus: 422,
          errorCode: "ATTACHMENT_NOT_VALIDATED",
          message: "Tệp bằng chứng chưa đạt SERVER_VALIDATED hoặc sai mã phiếu/mục giải trình.",
          isMockSimulated: true,
        };
      }
    }

    const nowIso = new Date().toISOString();
    this.seq += 1;
    const itemId = targetMultiItem ? targetMultiItem.itemId : `ITEM-MOCK-${this.seq}`;
    // R11-F10: Submitted snapshot attachments transition to ATTACHED_TO_SUBMISSION,
    // strip draft-owned localBlobKey & transient blob: previewUrl, and rely on authoritative retrieval.
    const attachedFiles: EvidenceAttachment[] =
      req.submissionMode === "EVIDENCE_EXCEPTION"
        ? req.attachments.map((a) => ({
            ...a,
            ticketItemId: targetMultiItem ? targetMultiItem.itemId : a.ticketItemId ?? null,
            uploadState: "ATTACHED_TO_SUBMISSION",
            localBlobKey: undefined,
            previewUrl: a.previewUrl?.startsWith("blob:") ? undefined : a.previewUrl,
            isMockSimulated: true,
          }))
        : [];

    // F05 + R11-F10: Lock submitted attachments in authoritative mock server registry
    if (req.submissionMode === "EVIDENCE_EXCEPTION") {
      for (const att of attachedFiles) {
        if (!att.attachmentId) continue;
        const reg = this.attachmentsRegistry.get(att.attachmentId);
        if (reg) {
          reg.attachment = {
            ...reg.attachment,
            ticketItemId: targetMultiItem ? targetMultiItem.itemId : reg.attachment.ticketItemId ?? null,
            uploadState: "ATTACHED_TO_SUBMISSION",
            localBlobKey: undefined,
            previewUrl: reg.attachment.previewUrl?.startsWith("blob:")
              ? undefined
              : reg.attachment.previewUrl,
            isMockSimulated: true,
          };
          reg.lockedToTicketId = req.ticketId;
          reg.lockedToItemId = itemId;
        }
      }
    }

    const snapshot: SubmissionSnapshot = {
      submissionMode: req.submissionMode,
      exceptionCategory:
        req.submissionMode === "EVIDENCE_EXCEPTION" ? req.exceptionCategory : undefined,
      reason: req.reason.trim(),
      attachments: attachedFiles,
      submittedAt: nowIso,
      resolutionBranchCommitted:
        effectiveTicketType === "missing_both" && req.submissionMode === "EVIDENCE_EXCEPTION"
          ? "ATTENDANCE_EXCEPTION_CONFIRMED"
          : null,
    };

    const isMissingTicket =
      effectiveTicketType === "missing_both" ||
      effectiveTicketType === "missing_check_in" ||
      effectiveTicketType === "missing_checkout" ||
      effectiveTicketType === "forgot_in" ||
      effectiveTicketType === "forgot_out";

    const regularizationState: AttendanceRegularizationState = !isMissingTicket
      ? "NOT_APPLICABLE"
      : req.submissionMode === "EVIDENCE_EXCEPTION"
      ? "PENDING_MANAGER"
      : "NOT_ELIGIBLE_REASON_ONLY";

    const item: AttendanceTicketItem = {
      ...(targetMultiItem || {}),
      itemId,
      ticketId: req.ticketId,
      idempotencyKey: req.idempotencyKey,
      submissionMode: req.submissionMode,
      submissionState: "SUBMITTED",
      exceptionCategory: snapshot.exceptionCategory,
      reason: snapshot.reason,
      attachments: attachedFiles,
      isImmutable: true,
      submittedAt: nowIso,
      submittedSnapshot: snapshot,
      branchCommitmentConfirmedAt:
        snapshot.resolutionBranchCommitted === "ATTENDANCE_EXCEPTION_CONFIRMED" ? nowIso : null,
    };

    if (targetMultiItem && Array.isArray(ticket.ticketItems)) {
      ticket.ticketItems = ticket.ticketItems.map((it) =>
        it.itemId === targetMultiItem!.itemId ? item : it
      );
      const allItemsSubmitted = ticket.ticketItems.every(
        (it) => it.isImmutable || it.submissionState === "SUBMITTED"
      );
      if (allItemsSubmitted) {
        ticket.explanationItem = item;
      }
    } else {
      ticket.explanationItem = item;
    }
    // OB-08 & C01: Only EVIDENCE_EXCEPTION with explicit confirmation commits ATTENDANCE_CORRECTION.
    // REASON_ONLY NEVER sets resolutionPath = ATTENDANCE_CORRECTION.
    if (
      effectiveTicketType === "missing_both" &&
      req.submissionMode === "EVIDENCE_EXCEPTION" &&
      req.resolutionBranchCommitment === "ATTENDANCE_EXCEPTION_CONFIRMED"
    ) {
      ticket.resolutionPath = "ATTENDANCE_CORRECTION";
    }

    const resp: SubmitExplanationResponse = {
      itemId: item.itemId,
      ticketId: req.ticketId,
      submissionState: "SUBMITTED",
      isImmutable: true,
      submittedAt: nowIso,
      submittedSnapshot: snapshot,
      ticketStatus: ticket.status,
      regularizationState,
      resolutionPath: ticket.resolutionPath ?? null,
      permissions: this.computePermissions(ticket),
    };
    this.submitIdempotencyCache.set(req.idempotencyKey, {
      operation: "SUBMIT_EXPLANATION",
      employeeId: req.employeeId,
      targetId: expTargetId,
      fingerprint: expFingerprint,
      response: resp,
    });
    return { ok: true, httpStatus: 201, data: resp, isMockSimulated: true };
  }

  async getTicketDetail(
    ticketId: string,
    employeeId: string
  ): Promise<ApiResponse<AuthoritativeTicketDetailResponse>> {
    await this.delay();
    this.logCall("getTicketDetail", { ticketId });

    if (this.isOffline()) {
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "NETWORK_ERROR",
        message: "Không có kết nối mạng để tải dữ liệu phiếu.",
        isNetworkError: true,
        isMockSimulated: true,
      };
    }

    const rec = this.tickets.get(ticketId);
    if (!rec) {
      return {
        ok: false,
        httpStatus: 404,
        errorCode: "TICKET_NOT_FOUND",
        message: `Không tìm thấy phiếu ${ticketId}.`,
        isMockSimulated: true,
      };
    }

    if (rec.employeeId !== employeeId) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "FORBIDDEN",
        message: "Không có quyền truy cập phiếu này.",
        isMockSimulated: true,
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      data: {
        ticketId: rec.ticketId,
        ticketType: rec.ticketType,
        employeeId: rec.employeeId,
        status: rec.status,
        isPeriodLocked: rec.isPeriodLocked,
        resolutionPath: rec.resolutionPath ?? null,
        rawAttendanceFacts: rec.rawAttendanceFacts,
        explanationItem: rec.explanationItem ?? null,
        ticketItems: rec.ticketItems
          ? rec.ticketItems.map((it) => ({ ...it }))
          : null,
        travelEligibility: rec.travelEligibility ?? null,
        decisionReadback: rec.decisionReadback ?? null,
        permissions: this.computePermissions(rec),
      },
      isMockSimulated: true,
    };
  }

  /**
   * R11-F10: Authoritative mock server retrieval for submitted evidence attachments.
   * Enforces employee, ticket, TicketItem ownership, and expiry checks independently of
   * client Draft Blob storage so submitted evidence previews cleanly after Draft cleanup.
   */
  async getAuthorizedAttachmentBlob(
    req: AuthorizedAttachmentBlobRequest
  ): Promise<ApiResponse<AuthorizedAttachmentBlobResponse>> {
    await this.delay();
    this.logCall("getAuthorizedAttachmentBlob", {
      attachmentId: req.attachmentId,
      ticketId: req.ticketId ?? null,
      ticketItemId: req.ticketItemId ?? null,
    });

    if (this.isOffline()) {
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "NETWORK_ERROR",
        message: "Mất kết nối mạng khi tải nội dung tệp bằng chứng đã nộp.",
        isNetworkError: true,
        isMockSimulated: true,
      };
    }

    const reg = this.attachmentsRegistry.get(req.attachmentId);
    if (!reg) {
      return {
        ok: false,
        httpStatus: 404,
        errorCode: "ATTACHMENT_NOT_FOUND",
        message: "Không tìm thấy tệp bằng chứng trên hệ thống.",
        isMockSimulated: true,
      };
    }

    if (reg.attachment.employeeId !== req.employeeId) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "UNAUTHORIZED_OWNER",
        message: "Bạn không có quyền truy cập tệp bằng chứng này.",
        isMockSimulated: true,
      };
    }

    if (req.ticketId && reg.attachment.ticketId && reg.attachment.ticketId !== req.ticketId) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "TICKET_SCOPE_MISMATCH",
        message: "Tệp bằng chứng không thuộc phiếu đang xem.",
        isMockSimulated: true,
      };
    }

    if (
      req.ticketItemId &&
      reg.attachment.ticketItemId &&
      reg.attachment.ticketItemId !== req.ticketItemId
    ) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "TICKET_SCOPE_MISMATCH",
        message: "Tệp bằng chứng không thuộc mục giải trình đang xem.",
        isMockSimulated: true,
      };
    }

    const expiresAtMs = reg.attachment.authorizedAccessExpiresAt
      ? Date.parse(reg.attachment.authorizedAccessExpiresAt)
      : NaN;
    if (
      reg.accessRevokedOrExpired ||
      reg.attachment.accessExpired ||
      (Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now())
    ) {
      return {
        ok: false,
        httpStatus: 410,
        errorCode: "ACCESS_EXPIRED",
        message: "Quyền truy cập tệp bằng chứng đã hết hạn.",
        isMockSimulated: true,
      };
    }

    if (!reg.blob || !(reg.blob instanceof Blob) || reg.blob.size <= 0) {
      return {
        ok: false,
        httpStatus: 404,
        errorCode: "ATTACHMENT_BINARY_UNAVAILABLE",
        message: "Dữ liệu tệp bằng chứng đã nộp hiện không khả dụng.",
        isMockSimulated: true,
      };
    }

    return {
      ok: true,
      httpStatus: 200,
      data: {
        attachmentId: req.attachmentId,
        blob: reg.blob,
        fileName: reg.attachment.fileName,
        mimeType: reg.attachment.mimeType,
        isMockSimulated: true,
      },
      isMockSimulated: true,
    };
  }

  /** QA helper (R11-F10): simulate expired/revoked access or missing submitted binary on mock server */
  public setAttachmentAccessStateForQa(
    attachmentId: string,
    opts: { expired?: boolean; clearBinary?: boolean }
  ): void {
    const reg = this.attachmentsRegistry.get(attachmentId);
    if (!reg) return;
    if (opts.expired !== undefined) {
      reg.accessRevokedOrExpired = opts.expired;
      reg.attachment.accessExpired = opts.expired;
    }
    if (opts.clearBinary) {
      reg.blob = null;
    }
  }

  async getTravelEligibility(
    segmentId: string,
    employeeId: string
  ): Promise<ApiResponse<TravelEligibilityModel>> {
    await this.delay();
    this.logCall("getTravelEligibility", { segmentId, employeeId });

    if (this.isOffline()) {
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "NETWORK_ERROR",
        message: "Không thể kiểm tra điều kiện di chuyển khi đang ngoại tuyến.",
        isNetworkError: true,
        isMockSimulated: true,
      };
    }

    if (!employeeId || !employeeId.trim()) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "FORBIDDEN",
        message: "Thiếu thông tin nhân viên xác thực.",
        isMockSimulated: true,
      };
    }

    const seg = this.travelSegments.get(segmentId);
    if (!seg) {
      return {
        ok: false,
        httpStatus: 404,
        errorCode: "SEGMENT_NOT_FOUND",
        message: `Không tìm thấy chặng di chuyển ${segmentId}.`,
        isMockSimulated: true,
      };
    }

    // V3-B01: Enforce strict segment ownership on read
    if (!seg.employeeId || seg.employeeId !== employeeId) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "FORBIDDEN",
        message: "Không có quyền truy cập chặng di chuyển này.",
        isMockSimulated: true,
      };
    }

    return { ok: true, httpStatus: 200, data: seg, isMockSimulated: true };
  }

  async submitTravelClaim(
    req: SubmitTravelClaimRequest
  ): Promise<ApiResponse<SubmitTravelClaimResponse>> {
    const travelTargetId = `${req.ticketId}::${req.travelSegmentId}`;
    const travelFingerprint = JSON.stringify({
      ticketId: req.ticketId,
      travelSegmentId: req.travelSegmentId,
      dispatchGroupId: req.dispatchGroupId ?? null,
      segmentDirection: req.segmentDirection,
      claimedTravelMinutes: req.claimedTravelMinutes,
      hasIncident: Boolean(req.hasIncident),
      incidentCategory: req.hasIncident ? req.incidentCategory ?? null : null,
      claimedExceptionMinutes: req.hasIncident ? req.claimedExceptionMinutes : 0,
      incidentReason: req.hasIncident ? (req.incidentReason || "").trim() : null,
      attachmentIds: req.hasIncident
        ? (req.incidentAttachments || []).map((a) => a.attachmentId || a.localId).sort()
        : [],
    });

    // V3-B05: Join in-flight identical idempotency call or reject conflict immediately
    if (req.idempotencyKey && this.inFlightTravelIdempotency.has(req.idempotencyKey)) {
      const inflight = this.inFlightTravelIdempotency.get(req.idempotencyKey)!;
      if (inflight.employeeId !== req.employeeId) {
        return {
          ok: false,
          httpStatus: 403,
          errorCode: "IDEMPOTENCY_CONFLICT",
          message: "Khóa idempotency đang được sử dụng cho tài khoản khác.",
          isMockSimulated: true,
        };
      }
      if (inflight.targetId !== travelTargetId || inflight.fingerprint !== travelFingerprint) {
        return {
          ok: false,
          httpStatus: 409,
          errorCode: "IDEMPOTENCY_CONFLICT",
          message: "Khóa idempotency xung đột với yêu cầu di chuyển đang xử lý.",
          isMockSimulated: true,
        };
      }
      const res = await inflight.promise;
      if (res.ok && res.httpStatus === 201) {
        return { ...res, httpStatus: 200 };
      }
      return res;
    }

    // Check offline BEFORE acquiring in-flight segment mutex if network is down
    const segmentClaimKey = `${req.employeeId}::${req.travelSegmentId}`;

    // Acquire per-segment concurrency guard synchronously before yielding at await this.delay()
    const acquiredSegmentLock =
      !this.isOffline() &&
      !this.faults.failNextSubmit &&
      Boolean(req.idempotencyKey?.trim()) &&
      !this.travelIdempotencyCache.has(req.idempotencyKey) &&
      !this.inFlightTravelSegments.has(segmentClaimKey);

    const concurrentSegmentBlocked =
      !this.isOffline() &&
      !this.faults.failNextSubmit &&
      Boolean(req.idempotencyKey?.trim()) &&
      !this.travelIdempotencyCache.has(req.idempotencyKey) &&
      this.inFlightTravelSegments.has(segmentClaimKey);

    if (acquiredSegmentLock) {
      this.inFlightTravelSegments.add(segmentClaimKey);
    }

    const execPromise = (async (): Promise<ApiResponse<SubmitTravelClaimResponse>> => {
      try {
        await this.delay();
        this.logCall("submitTravelClaim", {
          ticketId: req.ticketId,
          segmentId: req.travelSegmentId,
          normal: req.claimedTravelMinutes,
          incident: req.hasIncident ? req.claimedExceptionMinutes : 0,
        });

        if (this.isOffline() || this.faults.failNextSubmit) {
          this.faults.failNextSubmit = false;
          return {
            ok: false,
            httpStatus: 0,
            errorCode: "NETWORK_ERROR",
            message: "Mất kết nối mạng khi gửi khai báo di chuyển.",
            isNetworkError: true,
            isMockSimulated: true,
          };
        }

        if (!req.idempotencyKey || !req.idempotencyKey.trim()) {
          return {
            ok: false,
            httpStatus: 400,
            errorCode: "IDEMPOTENCY_KEY_REQUIRED",
            message: "Thiếu khóa idempotency khi gửi khai báo di chuyển.",
            isMockSimulated: true,
          };
        }

        if (this.travelIdempotencyCache.has(req.idempotencyKey)) {
          const entry = this.travelIdempotencyCache.get(req.idempotencyKey)!;
          if (entry.employeeId !== req.employeeId) {
            return {
              ok: false,
              httpStatus: 403,
              errorCode: "IDEMPOTENCY_CONFLICT",
              message: "Khóa idempotency đã được sử dụng cho tài khoản khác.",
              isMockSimulated: true,
            };
          }
          if (entry.targetId !== travelTargetId || entry.fingerprint !== travelFingerprint) {
            return {
              ok: false,
              httpStatus: 409,
              errorCode: "IDEMPOTENCY_CONFLICT",
              message: "Khóa idempotency không khớp phiếu hoặc nội dung di chuyển trước đó.",
              isMockSimulated: true,
            };
          }
          return {
            ok: true,
            httpStatus: 200,
            data: entry.response,
            isMockSimulated: true,
          };
        }

        if (concurrentSegmentBlocked) {
          return {
            ok: false,
            httpStatus: 409,
            errorCode: "DUPLICATE_TRAVEL_SEGMENT_CLAIM",
            message: "Chặng di chuyển này đang được xử lý đồng thời (không thể gửi trùng).",
            isMockSimulated: true,
          };
        }

        // B03/B04: Require authoritative ticket to exist in server registry BEFORE segment checks
        const ticket = this.tickets.get(req.ticketId);
        if (!ticket) {
          return {
            ok: false,
            httpStatus: 404,
            errorCode: "TICKET_NOT_FOUND",
            message: `Không tìm thấy phiếu di chuyển ${req.ticketId} trên hệ thống.`,
            isMockSimulated: true,
          };
        }
        if (ticket.employeeId !== req.employeeId) {
          return {
            ok: false,
            httpStatus: 403,
            errorCode: "OWNERSHIP_MISMATCH",
            message: "Phiếu di chuyển không thuộc quyền sở hữu của tài khoản hiện tại.",
            isMockSimulated: true,
          };
        }

        // V3-B02: Ticket type & ticket-to-segment binding validation
        if (ticket.ticketType !== "travel_return") {
          return {
            ok: false,
            httpStatus: 422,
            errorCode: "INVALID_TICKET_TYPE",
            message: `Loại phiếu (${ticket.ticketType}) không hỗ trợ khai báo di chuyển.`,
            isMockSimulated: true,
          };
        }

        if (ticket.isPeriodLocked) {
          return {
            ok: false,
            httpStatus: 423,
            errorCode: "PERIOD_LOCKED",
            message: "Kỳ công đã khóa. Không thể gửi khai báo di chuyển.",
            isMockSimulated: true,
          };
        }

        if (
          !ticket.travelEligibility ||
          ticket.travelEligibility.segmentId !== req.travelSegmentId
        ) {
          return {
            ok: false,
            httpStatus: 409,
            errorCode: "TICKET_SEGMENT_MISMATCH",
            message: `Phiếu ${req.ticketId} không gắn với chặng di chuyển ${req.travelSegmentId}.`,
            isMockSimulated: true,
          };
        }

        // B04: Enforce unique Travel claim per (employeeId, travelSegmentId) regardless of ticketId or idempotencyKey
        if (this.travelClaimsBySegment.has(segmentClaimKey)) {
          return {
            ok: false,
            httpStatus: 409,
            errorCode: "DUPLICATE_TRAVEL_SEGMENT_CLAIM",
            message: "Chặng di chuyển này đã được khai báo trước đó (không thể gửi trùng).",
            isMockSimulated: true,
          };
        }

        const seg = this.travelSegments.get(req.travelSegmentId);
        if (!seg) {
          return {
            ok: false,
            httpStatus: 422,
            errorCode: "BOUNDARY_UNRESOLVED_OR_INVALID",
            message: "Không tìm thấy ngữ cảnh chặng di chuyển hợp lệ.",
            isMockSimulated: true,
          };
        }

        // V3-B01 & V3-B02: Ownership, direction, dispatchGroupId, shift IDs, and Cost Center match
        if (!seg.employeeId || seg.employeeId !== req.employeeId) {
          return {
            ok: false,
            httpStatus: 403,
            errorCode: "OWNERSHIP_MISMATCH",
            message: "Chặng di chuyển không thuộc nhân viên hiện tại.",
            isMockSimulated: true,
          };
        }

        if (
          seg.segmentDirection !== req.segmentDirection ||
          (req.dispatchGroupId !== undefined && req.dispatchGroupId !== seg.dispatchGroupId) ||
          (ticket.travelEligibility.dispatchGroupId !== undefined &&
            ticket.travelEligibility.dispatchGroupId !== seg.dispatchGroupId) ||
          ticket.travelEligibility.sourceShiftId !== seg.sourceShiftId ||
          ticket.travelEligibility.destinationShiftId !== seg.destinationShiftId
        ) {
          return {
            ok: false,
            httpStatus: 409,
            errorCode: "TICKET_SEGMENT_MISMATCH",
            message: "Thông tin chiều di chuyển, điều động hoặc ca liên kết không khớp phiếu.",
            isMockSimulated: true,
          };
        }

        if (!seg.destinationBranchId || seg.costCenterBranchId !== seg.destinationBranchId) {
          return {
            ok: false,
            httpStatus: 422,
            errorCode: "COST_CENTER_MISMATCH",
            message: "Cost Center của chặng di chuyển không khớp chi nhánh đích.",
            isMockSimulated: true,
          };
        }

        if (ticket.status !== "PENDING") {
          return {
            ok: false,
            httpStatus: 409,
            errorCode: "TICKET_TERMINAL_OR_CANCELLED",
            message: `Phiếu đã chuyển trạng thái ${ticket.status}, không thể khai báo di chuyển.`,
            isMockSimulated: true,
          };
        }
        if (ticket.travelSubmittedSnapshot) {
          return {
            ok: false,
            httpStatus: 409,
            errorCode: "ALREADY_SUBMITTED",
            message: "Khai báo di chuyển này đã được gửi và khóa bất biến.",
            isMockSimulated: true,
          };
        }

        const check = validateTravelClaim({
          eligibility: seg,
          ticketId: req.ticketId,
          employeeId: req.employeeId,
          claimedTravelMinutes: req.claimedTravelMinutes,
          hasIncident: req.hasIncident,
          incidentCategory: req.incidentCategory,
          claimedExceptionMinutes: req.claimedExceptionMinutes,
          incidentReason: req.incidentReason,
          incidentAttachments: req.incidentAttachments,
        });

        if (!check.valid) {
          const status =
            check.errorCode === "AWAITING_BOUNDARY_REGULARIZATION" ||
            check.errorCode === "TRAVEL_NOT_ELIGIBLE" ||
            check.errorCode === "ATTACHMENT_NOT_VALIDATED"
              ? 422
              : 400;
          return {
            ok: false,
            httpStatus: status,
            errorCode: check.errorCode || "VALIDATION_FAILED",
            message: check.errorMessage || "Dữ liệu di chuyển không hợp lệ.",
            isMockSimulated: true,
          };
        }

        // B02: Verify incident attachments against authoritative server registry
        if (req.hasIncident) {
          const regErr = this.validateAuthoritativeAttachments(
            req.incidentAttachments,
            req.ticketId,
            req.employeeId
          );
          if (regErr) {
            return regErr;
          }
        }

        const effectiveWindow =
          seg.windowAuthority === "RAW_ACTUAL_PAIR"
            ? seg.derivedActualAbsenceMinutes || 0
            : seg.authorizedTravelWindowMinutes || 0;

        const incMins = req.hasIncident ? req.claimedExceptionMinutes : 0;
        const totalReq = req.claimedTravelMinutes + incMins;
        const unclaimed = Math.max(0, effectiveWindow - totalReq);
        const nowIso = new Date().toISOString();
        this.seq += 1;

        const attached = req.hasIncident
          ? req.incidentAttachments.map((a) => ({
              ...a,
              uploadState: "ATTACHED_TO_SUBMISSION" as const,
              localBlobKey: undefined,
              previewUrl: a.previewUrl?.startsWith("blob:") ? undefined : a.previewUrl,
              isMockSimulated: true,
            }))
          : [];

        if (req.hasIncident) {
          for (const att of attached) {
            if (!att.attachmentId) continue;
            const reg = this.attachmentsRegistry.get(att.attachmentId);
            if (reg) {
              reg.attachment = {
                ...reg.attachment,
                uploadState: "ATTACHED_TO_SUBMISSION",
                localBlobKey: undefined,
                previewUrl: reg.attachment.previewUrl?.startsWith("blob:")
                  ? undefined
                  : reg.attachment.previewUrl,
                isMockSimulated: true,
              };
              reg.lockedToTicketId = req.ticketId;
              reg.lockedToItemId = `TRV-ITEM-MOCK-${this.seq}`;
            }
          }
        }

        const snapshot: SubmissionSnapshot = {
          submissionMode: req.hasIncident ? "EVIDENCE_EXCEPTION" : "REASON_ONLY",
          reason: req.hasIncident
            ? req.incidentReason?.trim() || "Sự cố phát sinh khi di chuyển"
            : `Khai báo di chuyển ${seg.sourceBranchName} → ${seg.destinationBranchName}`,
          attachments: attached,
          submittedAt: nowIso,
          travelSnapshot: {
            segmentDirection: seg.segmentDirection,
            sourceBranchName: seg.sourceBranchName,
            destinationBranchName: seg.destinationBranchName,
            costCenterBranchName: seg.costCenterBranchName,
            windowAuthority: seg.windowAuthority,
            effectiveWindowMinutes: effectiveWindow,
            claimedTravelMinutes: req.claimedTravelMinutes,
            hasIncident: req.hasIncident,
            incidentCategory: req.hasIncident ? req.incidentCategory : undefined,
            claimedExceptionMinutes: incMins,
            incidentReason: req.hasIncident ? req.incidentReason?.trim() : undefined,
            unclaimedMinutes: unclaimed,
            totalRequestedMinutes: totalReq,
          },
        };

        // B08: Submitting employee travel claim transitions segment to SUBMITTED_PENDING_MANAGER (NOT RESOLVED).
        // Ticket stays PENDING awaiting Manager approval.
        const nextSeg: TravelEligibilityModel = {
          ...seg,
          eligibilityState: "SUBMITTED_PENDING_MANAGER",
          lastEvaluatedAt: nowIso,
        };
        this.commitAuthoritativeTravelSegment(nextSeg, "TRAVEL_SUBMISSION", {
          allowStateTransition: true,
        });
        ticket.travelSubmittedSnapshot = snapshot;
        ticket.travelEligibility = nextSeg;

        const resp: SubmitTravelClaimResponse = {
          ticketId: req.ticketId,
          itemId: `TRV-ITEM-MOCK-${this.seq}`,
          submissionState: "SUBMITTED",
          isImmutable: true,
          costCenterBranchId: seg.costCenterBranchId,
          costCenterBranchName: seg.costCenterBranchName,
          effectiveWindowMinutes: effectiveWindow,
          submittedAt: nowIso,
          submittedSnapshot: snapshot,
        };
        this.travelIdempotencyCache.set(req.idempotencyKey, {
          operation: "SUBMIT_TRAVEL",
          employeeId: req.employeeId,
          targetId: travelTargetId,
          fingerprint: travelFingerprint,
          response: resp,
        });
        this.travelClaimsBySegment.set(segmentClaimKey, resp);
        return { ok: true, httpStatus: 201, data: resp, isMockSimulated: true };
      } finally {
        if (acquiredSegmentLock) {
          this.inFlightTravelSegments.delete(segmentClaimKey);
        }
        if (req.idempotencyKey) {
          this.inFlightTravelIdempotency.delete(req.idempotencyKey);
        }
      }
    })();

    if (req.idempotencyKey) {
      this.inFlightTravelIdempotency.set(req.idempotencyKey, {
        employeeId: req.employeeId,
        targetId: travelTargetId,
        fingerprint: travelFingerprint,
        promise: execPromise,
      });
    }

    return execPromise;
  }

  async getTravelResolution(
    ticketId: string,
    employeeId: string
  ): Promise<ApiResponse<TravelResolutionReadback>> {
    await this.delay();
    if (this.isOffline()) {
      return {
        ok: false,
        httpStatus: 0,
        errorCode: "NETWORK_ERROR",
        message: "Không có kết nối mạng để tải kết quả duyệt di chuyển.",
        isNetworkError: true,
        isMockSimulated: true,
      };
    }
    const rec = this.tickets.get(ticketId);
    if (!rec) {
      return {
        ok: false,
        httpStatus: 404,
        errorCode: "TICKET_NOT_FOUND",
        message: `Không tìm thấy phiếu ${ticketId}.`,
        isMockSimulated: true,
      };
    }
    if (rec.employeeId !== employeeId) {
      return {
        ok: false,
        httpStatus: 403,
        errorCode: "FORBIDDEN",
        message: "Không có quyền truy cập kết quả phiếu di chuyển này.",
        isMockSimulated: true,
      };
    }
    if (!rec.travelResolution) {
      return {
        ok: false,
        httpStatus: 404,
        errorCode: "RESOLUTION_NOT_FOUND",
        message: "Chưa có quyết định duyệt di chuyển từ Quản lý.",
        isMockSimulated: true,
      };
    }
    return { ok: true, httpStatus: 200, data: rec.travelResolution, isMockSimulated: true };
  }
}

export interface OfflineRetryItemResult {
  itemId: string;
  status: "SUBMITTED" | "SYNCED_ALREADY_SUBMITTED" | "FAILED";
  errorCode?: string;
  message?: string;
}

export interface OfflineRetryResult {
  status:
    | "SUBMITTED"
    | "PARTIALLY_SUBMITTED"
    | "SYNCED_ALREADY_SUBMITTED"
    | "STOPPED_TICKET_TERMINAL_OR_CANCELLED"
    | "STOPPED_PERIOD_LOCKED"
    | "STOPPED_UNAUTHORIZED"
    | "STOPPED_TRAVEL_INELIGIBLE"
    | "FAILED_RETRYABLE";
  message: string;
  ticketId?: string | null;
  stepsExecuted: string[];
  submittedResponse?: SubmitExplanationResponse | SubmitTravelClaimResponse;
  authoritativeDetail?: AuthoritativeTicketDetailResponse;
  itemResults?: OfflineRetryItemResult[];
}

/**
 * Exact 12-Step Pre-Submit Revalidation Pipeline (R1.1-B07, R1.2-B10, R1.3 Phase 6)
 * Preserves full revalidation ordering for Explanation, Travel, Missing Both (OB-08/C01),
 * and Provisional Security Drafts.
 */
export async function runOfflineDraftRevalidationAndRetry(params: {
  draftKey: string;
  authenticatedEmployeeId: string | null;
  adapter: IAttendanceEvidenceApiAdapter;
  ticketTypeHint?: string;
}): Promise<OfflineRetryResult> {
  const stepsExecuted: string[] = [];

  // Step 1: Restore Draft
  stepsExecuted.push("1_RESTORE_DRAFT");
  let draft: OfflineDraftRecord | null = await offlineDraftStore.getDraft(params.draftKey);
  if (!draft) {
    return {
      status: "FAILED_RETRYABLE",
      message: "Không tìm thấy bản nháp ngoại tuyến để gửi lại.",
      stepsExecuted,
    };
  }

  // Step 2: Confirm authenticated Employee
  stepsExecuted.push("2_CONFIRM_AUTH_EMPLOYEE");
  if (!params.authenticatedEmployeeId || params.authenticatedEmployeeId !== draft.employeeId) {
    return {
      status: "STOPPED_UNAUTHORIZED",
      message: "Tài khoản đăng nhập hiện tại không khớp chủ sở hữu bản nháp.",
      stepsExecuted,
    };
  }

  // Step 3: Ensure authoritative ticketId if PROVISIONAL_UNBOUND (Security or Travel)
  stepsExecuted.push("3_ENSURE_AUTHORITATIVE_TICKET_ID");
  let ticketId = draft.ticketId;
  if (draft.bindingState === "PROVISIONAL_UNBOUND" || !ticketId) {
    if (draft.draftType === "TRAVEL_CLAIM") {
      if (!draft.travelContext) {
        return {
          status: "FAILED_RETRYABLE",
          message: "Bản nháp di chuyển tạm thời thiếu ngữ cảnh chặng di chuyển.",
          stepsExecuted,
        };
      }
      const tctx = draft.travelContext;
      const ensureTrvRes = await params.adapter.ensureTravelTicket({
        idempotencyKey: draft.ensureIdempotencyKey || `ensure-trv-${draft.idempotencyKey}`,
        employeeId: tctx.employeeId,
        travelSegmentId: tctx.travelSegmentId,
        dispatchGroupId: tctx.dispatchGroupId,
        segmentDirection: tctx.segmentDirection,
        sourceBranchId: tctx.sourceBranchId,
        sourceBranchName: tctx.sourceBranchName,
        destinationBranchId: tctx.destinationBranchId,
        destinationBranchName: tctx.destinationBranchName,
        eligibilitySnapshot: tctx.eligibilitySnapshot,
      });
      if (isApiError(ensureTrvRes)) {
        await offlineDraftStore.saveDraft({
          ...draft,
          status: ensureTrvRes.isNetworkError ? "WAITING_TO_SEND" : "FAILED",
          retryCount: draft.retryCount + 1,
          lastErrorCode: ensureTrvRes.errorCode,
          lastErrorMessage: ensureTrvRes.message,
        });
        return {
          status: "FAILED_RETRYABLE",
          message: ensureTrvRes.message,
          stepsExecuted,
        };
      }
      ticketId = ensureTrvRes.data.ticketId;
      const bound = await offlineDraftStore.bindProvisionalDraftToTicket(draft.draftKey, ticketId);
      if (bound) {
        draft = bound;
      }
    } else {
      if (!draft.securityContext) {
        return {
          status: "FAILED_RETRYABLE",
          message: "Bản nháp tạm thời thiếu ngữ cảnh phiếu bảo mật.",
          stepsExecuted,
        };
      }
      const ctx: ProvisionalSecurityContext = draft.securityContext;
      const ensureRes = await params.adapter.ensureSecurityTicket({
        idempotencyKey: draft.ensureIdempotencyKey || `ensure-${draft.idempotencyKey}`,
        employeeId: ctx.employeeId,
        shiftId: ctx.shiftId,
        shiftName: ctx.shiftName,
        shiftTimeStr: ctx.shiftTimeStr,
        storeName: ctx.storeName,
        hours: ctx.hours,
        actionType: ctx.actionType,
        violationType: ctx.violationType,
        workDate: ctx.workDate,
      });
      if (isApiError(ensureRes)) {
        await offlineDraftStore.saveDraft({
          ...draft,
          status: ensureRes.isNetworkError ? "WAITING_TO_SEND" : "FAILED",
          retryCount: draft.retryCount + 1,
          lastErrorCode: ensureRes.errorCode,
          lastErrorMessage: ensureRes.message,
        });
        return {
          status: "FAILED_RETRYABLE",
          message: ensureRes.message,
          stepsExecuted,
        };
      }

      ticketId = ensureRes.data.ticketId;
      const bound = await offlineDraftStore.bindProvisionalDraftToTicket(draft.draftKey, ticketId);
      if (bound) {
        draft = bound;
      }
    }
  }

  // Step 4: Refresh authoritative Ticket
  stepsExecuted.push("4_REFRESH_AUTHORITATIVE_TICKET");
  const detailRes = await params.adapter.getTicketDetail(ticketId, params.authenticatedEmployeeId);
  if (isApiError(detailRes)) {
    await offlineDraftStore.saveDraft({
      ...draft,
      status: detailRes.isNetworkError ? "WAITING_TO_SEND" : "FAILED",
      retryCount: draft.retryCount + 1,
      lastErrorCode: detailRes.errorCode,
      lastErrorMessage: detailRes.message,
    });
    return {
      status: "FAILED_RETRYABLE",
      ticketId,
      message: detailRes.message,
      stepsExecuted,
    };
  }
  const detail = detailRes.data;

  // Step 5: Revalidate Ticket eligibility (not CANCELLED / terminal)
  stepsExecuted.push("5_REVALIDATE_TICKET_ELIGIBILITY");
  if (detail.status !== "PENDING") {
    await offlineDraftStore.deleteDraftWithBlobs(draft.draftKey);
    return {
      status: "STOPPED_TICKET_TERMINAL_OR_CANCELLED",
      ticketId,
      authoritativeDetail: detail,
      message: `Phiếu đã chuyển trạng thái ${detail.status} trên hệ thống. Dừng gửi bản nháp.`,
      stepsExecuted,
    };
  }

  // Step 6: Revalidate ownership
  stepsExecuted.push("6_REVALIDATE_OWNERSHIP");
  if (detail.employeeId !== params.authenticatedEmployeeId) {
    return {
      status: "STOPPED_UNAUTHORIZED",
      ticketId,
      message: "Phiếu không thuộc quyền sở hữu của nhân viên hiện tại.",
      stepsExecuted,
    };
  }

  // Step 7: Revalidate submission status (cross-device already submitted)
  stepsExecuted.push("7_REVALIDATE_SUBMISSION_STATUS");
  const isMultiItemDraft =
    draft.draftType === "ATTENDANCE_EXPLANATION" &&
    Array.isArray(draft.payload.items) &&
    draft.payload.items.length > 0;
  if (isMultiItemDraft && Array.isArray(detail.ticketItems) && detail.ticketItems.length > 0) {
    const allDraftItemsAlreadySubmitted = draft.payload.items!.every((di) => {
      const auth = detail.ticketItems!.find((it) => it.itemId === di.itemId);
      return Boolean(auth && (auth.isImmutable || auth.submissionState === "SUBMITTED"));
    });
    if (allDraftItemsAlreadySubmitted) {
      await offlineDraftStore.deleteDraftWithBlobs(draft.draftKey);
      return {
        status: "SYNCED_ALREADY_SUBMITTED",
        ticketId,
        authoritativeDetail: detail,
        message: "Tất cả mục giải trình đã được gửi trước đó. Đã đồng bộ bản ghi chính thức.",
        stepsExecuted,
      };
    }
  } else if (draft.draftType === "ATTENDANCE_EXPLANATION" && detail.explanationItem?.isImmutable) {
    await offlineDraftStore.deleteDraftWithBlobs(draft.draftKey);
    return {
      status: "SYNCED_ALREADY_SUBMITTED",
      ticketId,
      authoritativeDetail: detail,
      message: "Phiếu đã được gửi giải trình trên thiết bị khác. Đã đồng bộ bản ghi chính thức.",
      stepsExecuted,
    };
  }
  if (
    draft.draftType === "TRAVEL_CLAIM" &&
    (detail.travelEligibility?.eligibilityState === "SUBMITTED_PENDING_MANAGER" ||
      detail.travelEligibility?.eligibilityState === "RESOLVED")
  ) {
    await offlineDraftStore.deleteDraftWithBlobs(draft.draftKey);
    return {
      status: "SYNCED_ALREADY_SUBMITTED",
      ticketId,
      authoritativeDetail: detail,
      message: "Khai báo di chuyển đã được gửi trước đó. Đã đồng bộ dữ liệu chính thức.",
      stepsExecuted,
    };
  }

  // Step 8: Revalidate period lock, Travel eligibility/window, and Missing Both C01/permissions
  stepsExecuted.push("8_REVALIDATE_PERIOD_LOCK_AND_POLICY");
  if (detail.isPeriodLocked) {
    return {
      status: "STOPPED_PERIOD_LOCKED",
      ticketId,
      authoritativeDetail: detail,
      message: "Kỳ công đã bị khóa trên hệ thống. Không thể gửi lại bản nháp.",
      stepsExecuted,
    };
  }

  if (draft.draftType === "ATTENDANCE_EXPLANATION") {
    if (detail.resolutionPath === "BACKDATED_LEAVE" || detail.permissions?.canSubmitExplanation === false) {
      const msg =
        detail.resolutionPath === "BACKDATED_LEAVE"
          ? "Phiếu đã chuyển sang Nghỉ đột xuất, không thể gửi lại giải trình công."
          : "Hệ thống hiện không cho phép gửi giải trình cho phiếu này.";
      await offlineDraftStore.saveDraft({
        ...draft,
        status: "FAILED",
        retryCount: draft.retryCount + 1,
        lastErrorCode: "EXPLANATION_NOT_PERMITTED",
        lastErrorMessage: msg,
      });
      return {
        status: "FAILED_RETRYABLE",
        ticketId,
        authoritativeDetail: detail,
        message: msg,
        stepsExecuted,
      };
    }

    if (
      detail.ticketType === "missing_both" &&
      draft.payload.submissionMode === "EVIDENCE_EXCEPTION" &&
      !draft.payload.branchCommitmentConfirmed
    ) {
      const msg = "Thiếu xác nhận cam kết nhánh Xét công ngoại lệ (C01) cho phiếu Missing Both.";
      await offlineDraftStore.saveDraft({
        ...draft,
        status: "FAILED",
        retryCount: draft.retryCount + 1,
        lastErrorCode: "BRANCH_CONFIRMATION_REQUIRED",
        lastErrorMessage: msg,
      });
      return {
        status: "FAILED_RETRYABLE",
        ticketId,
        authoritativeDetail: detail,
        message: msg,
        stepsExecuted,
      };
    }
  }

  if (draft.draftType === "TRAVEL_CLAIM") {
    const segId = draft.payload.travelSegmentId;
    if (!segId) {
      return {
        status: "STOPPED_TRAVEL_INELIGIBLE",
        ticketId,
        message: "Thiếu mã chặng di chuyển để xác thực lại điều kiện.",
        stepsExecuted,
      };
    }
    const eligRes = await params.adapter.getTravelEligibility(segId, params.authenticatedEmployeeId);
    if (isApiError(eligRes)) {
      return {
        status: "STOPPED_TRAVEL_INELIGIBLE",
        ticketId,
        message: eligRes.message,
        stepsExecuted,
      };
    }
    if (eligRes.data.eligibilityState !== "READY_FOR_TRAVEL_RECONCILIATION") {
      return {
        status: "STOPPED_TRAVEL_INELIGIBLE",
        ticketId,
        message: "Chặng di chuyển không còn đủ điều kiện gửi sau khi kiểm tra lại hệ thống.",
        stepsExecuted,
      };
    }
    const { effectiveWindowMinutes } = resolveEffectiveTravelWindow(eligRes.data);
    const totalClaimed =
      (draft.payload.claimedTravelMinutes || 0) +
      (draft.payload.hasIncident ? draft.payload.claimedExceptionMinutes || 0 : 0);
    if (effectiveWindowMinutes === null || totalClaimed > effectiveWindowMinutes) {
      const msg = `Tổng thời gian đề nghị (${totalClaimed}p) vượt quá khung di chuyển hiện tại (${effectiveWindowMinutes ?? 0}p).`;
      await offlineDraftStore.saveDraft({
        ...draft,
        status: "FAILED",
        retryCount: draft.retryCount + 1,
        lastErrorCode: "OVERCLAIM_EXCEEDS_WINDOW",
        lastErrorMessage: msg,
      });
      return {
        status: "FAILED_RETRYABLE",
        ticketId,
        message: msg,
        stepsExecuted,
      };
    }
  }

  // F01 + F02: Multi-item offline draft sequential upload, submit, and partial-commit reconciliation
  if (isMultiItemDraft) {
    stepsExecuted.push("9_UPLOAD_AND_VALIDATE_EVIDENCE");
    stepsExecuted.push("10_SUBMIT_WITH_IDEMPOTENCY");
    stepsExecuted.push("11_READ_AUTHORITATIVE_RESULT");

    const itemResults: OfflineRetryItemResult[] = [];
    const remainingItems: NonNullable<OfflineDraftRecord["payload"]["items"]> = [];
    let lastSuccessResp: SubmitExplanationResponse | undefined;
    let submittedCount = 0;
    let syncedCount = 0;

    for (const draftItem of draft.payload.items!) {
      const authItem = detail.ticketItems?.find((it) => it.itemId === draftItem.itemId);
      if (authItem && (authItem.isImmutable || authItem.submissionState === "SUBMITTED")) {
        syncedCount += 1;
        itemResults.push({
          itemId: draftItem.itemId,
          status: "SYNCED_ALREADY_SUBMITTED",
          message: "Mục giải trình đã được gửi trước đó.",
        });
        for (const att of draftItem.attachments || []) {
          if (att.localBlobKey) await offlineDraftStore.deleteBlob(att.localBlobKey);
        }
        continue;
      }

      const itemValidatedAttachments: EvidenceAttachment[] = [];
      let uploadErr: { code: string; message: string; isNetwork?: boolean } | null = null;

      if (draftItem.submissionMode === "EVIDENCE_EXCEPTION") {
        for (const att of draftItem.attachments || []) {
          if (
            isAttachmentSubmissionEligible(
              att,
              ticketId,
              params.authenticatedEmployeeId,
              draftItem.itemId
            )
          ) {
            itemValidatedAttachments.push(att);
            continue;
          }

          const storedBlob = att.localBlobKey
            ? await offlineDraftStore.getBlob(att.localBlobKey)
            : null;
          if (!storedBlob || !(storedBlob.blob instanceof Blob) || storedBlob.blob.size <= 0) {
            uploadErr = {
              code: "MISSING_LOCAL_BLOB",
              message:
                "Không tìm thấy dữ liệu tệp gốc trên thiết bị. Vui lòng chọn lại tệp bằng chứng cho mục này.",
            };
            break;
          }

          const uploadRes = await params.adapter.uploadEvidence({
            ticketId,
            ticketItemId: draftItem.itemId,
            employeeId: params.authenticatedEmployeeId,
            localId: att.localId,
            previewUrl: att.previewUrl,
            file: storedBlob.blob,
            fileName: storedBlob.fileName || att.fileName,
            mimeType: storedBlob.mimeType || att.mimeType,
          });

          if (isApiError(uploadRes)) {
            uploadErr = {
              code: uploadRes.errorCode,
              message: uploadRes.message,
              isNetwork: uploadRes.isNetworkError,
            };
            break;
          }
          if (uploadRes.data.uploadState !== "SERVER_VALIDATED") {
            uploadErr = {
              code: "ATTACHMENT_NOT_VALIDATED",
              message: "Tệp bằng chứng chưa hoàn tất xác thực máy chủ.",
            };
            break;
          }
          itemValidatedAttachments.push({
            ...uploadRes.data,
            localBlobKey: att.localBlobKey,
          });
        }
      }

      if (uploadErr) {
        itemResults.push({
          itemId: draftItem.itemId,
          status: "FAILED",
          errorCode: uploadErr.code,
          message: uploadErr.message,
        });
        remainingItems.push({
          ...draftItem,
          status: uploadErr.isNetwork ? "WAITING_TO_SEND" : "FAILED",
          lastErrorCode: uploadErr.code,
          lastErrorMessage: uploadErr.message,
        });
        continue;
      }

      const subRes = await params.adapter.submitExplanation({
        idempotencyKey: draftItem.idempotencyKey,
        ticketId,
        itemId: draftItem.itemId,
        ticketType: detail.ticketType || params.ticketTypeHint || "forgot_in",
        employeeId: params.authenticatedEmployeeId,
        submissionMode: draftItem.submissionMode,
        exceptionCategory:
          draftItem.submissionMode === "EVIDENCE_EXCEPTION"
            ? draftItem.exceptionCategory
            : undefined,
        reason: draftItem.reason,
        attachments: itemValidatedAttachments,
        resolutionBranchCommitment:
          detail.ticketType === "missing_both" &&
          draftItem.submissionMode === "EVIDENCE_EXCEPTION" &&
          draft.payload.branchCommitmentConfirmed
            ? "ATTENDANCE_EXCEPTION_CONFIRMED"
            : null,
      });

      if (isApiError(subRes)) {
        if (
          subRes.errorCode === "ITEM_ALREADY_SUBMITTED" ||
          subRes.errorCode === "ALREADY_SUBMITTED"
        ) {
          syncedCount += 1;
          itemResults.push({
            itemId: draftItem.itemId,
            status: "SYNCED_ALREADY_SUBMITTED",
            message: "Mục giải trình đã được gửi trước đó.",
          });
          for (const att of draftItem.attachments || []) {
            if (att.localBlobKey) await offlineDraftStore.deleteBlob(att.localBlobKey);
          }
          continue;
        }
        itemResults.push({
          itemId: draftItem.itemId,
          status: "FAILED",
          errorCode: subRes.errorCode,
          message: subRes.message,
        });
        remainingItems.push({
          ...draftItem,
          attachments:
            draftItem.submissionMode === "EVIDENCE_EXCEPTION" &&
            itemValidatedAttachments.length > 0
              ? itemValidatedAttachments
              : draftItem.attachments,
          status: subRes.isNetworkError ? "WAITING_TO_SEND" : "FAILED",
          lastErrorCode: subRes.errorCode,
          lastErrorMessage: subRes.message,
        });
        continue;
      }

      submittedCount += 1;
      lastSuccessResp = subRes.data;
      itemResults.push({
        itemId: draftItem.itemId,
        status: "SUBMITTED",
        message: "Đã gửi mục giải trình thành công.",
      });
      for (const att of draftItem.attachments || []) {
        if (att.localBlobKey) await offlineDraftStore.deleteBlob(att.localBlobKey);
      }
    }

    const refreshedDetailRes = await params.adapter.getTicketDetail(
      ticketId,
      params.authenticatedEmployeeId
    );
    const refreshedDetail = refreshedDetailRes.ok ? refreshedDetailRes.data : detail;

    if (remainingItems.length === 0) {
      stepsExecuted.push("12_CLEANUP_CONFIRMED_DRAFT");
      await offlineDraftStore.deleteDraftWithBlobs(draft.draftKey);
      return {
        status: submittedCount > 0 ? "SUBMITTED" : "SYNCED_ALREADY_SUBMITTED",
        ticketId,
        submittedResponse: lastSuccessResp,
        authoritativeDetail: refreshedDetail,
        itemResults,
        message:
          submittedCount > 0
            ? `Đã gửi lại thành công ${submittedCount} mục giải trình.`
            : "Tất cả mục giải trình đã được đồng bộ từ hệ thống.",
        stepsExecuted,
      };
    }

    // Keep ONLY failed/unsubmitted items in the persisted draft (never retain committed items!)
    const remainingBlobKeys = Array.from(
      new Set(
        remainingItems.flatMap((it) =>
          (it.attachments || [])
            .map((a) => a.localBlobKey)
            .filter((k): k is string => Boolean(k))
        )
      )
    );
    const firstFailed = remainingItems[0];
    await offlineDraftStore.saveDraft({
      ...draft,
      status: remainingItems.some((it) => it.status === "FAILED")
        ? "FAILED"
        : "WAITING_TO_SEND",
      retryCount: draft.retryCount + 1,
      lastErrorCode: firstFailed?.lastErrorCode,
      lastErrorMessage: firstFailed?.lastErrorMessage,
      localBlobKeys: remainingBlobKeys,
      payload: {
        ...draft.payload,
        attachments: [],
        items: remainingItems,
      },
    });

    const anySucceeded = submittedCount + syncedCount > 0;
    return {
      status: anySucceeded ? "PARTIALLY_SUBMITTED" : "FAILED_RETRYABLE",
      ticketId,
      submittedResponse: lastSuccessResp,
      authoritativeDetail: refreshedDetail,
      itemResults,
      message: anySucceeded
        ? `Đã gửi thành công ${submittedCount + syncedCount} mục; còn ${remainingItems.length} mục chưa gửi thành công.`
        : firstFailed?.lastErrorMessage || "Gửi lại bản nháp nhiều mục thất bại.",
      stepsExecuted,
    };
  }

  // Step 9: Upload & Server-Validate Evidence from REAL stored Blob (NO metadata-only fallback!)
  stepsExecuted.push("9_UPLOAD_AND_VALIDATE_EVIDENCE");
  const validatedAttachments: EvidenceAttachment[] = [];
  for (const att of draft.payload.attachments) {
    if (isAttachmentSubmissionEligible(att, ticketId, params.authenticatedEmployeeId)) {
      validatedAttachments.push(att);
      continue;
    }

    const storedBlob = att.localBlobKey ? await offlineDraftStore.getBlob(att.localBlobKey) : null;
    if (!storedBlob || !(storedBlob.blob instanceof Blob) || storedBlob.blob.size <= 0) {
      const missingMsg =
        "Không tìm thấy dữ liệu tệp nhị phân gốc trên thiết bị (MISSING_LOCAL_BLOB). Vui lòng chọn lại tệp bằng chứng.";
      await offlineDraftStore.saveDraft({
        ...draft,
        status: "FAILED",
        retryCount: draft.retryCount + 1,
        lastErrorCode: "MISSING_LOCAL_BLOB",
        lastErrorMessage: missingMsg,
      });
      return {
        status: "FAILED_RETRYABLE",
        ticketId,
        message: missingMsg,
        stepsExecuted,
      };
    }

    const uploadRes = await params.adapter.uploadEvidence({
      ticketId,
      employeeId: params.authenticatedEmployeeId,
      localId: att.localId,
      previewUrl: att.previewUrl,
      file: storedBlob.blob,
      fileName: storedBlob.fileName || att.fileName,
      mimeType: storedBlob.mimeType || att.mimeType,
    });

    if (isApiError(uploadRes)) {
      await offlineDraftStore.saveDraft({
        ...draft,
        status: uploadRes.isNetworkError ? "WAITING_TO_SEND" : "FAILED",
        retryCount: draft.retryCount + 1,
        lastErrorCode: uploadRes.errorCode,
        lastErrorMessage: uploadRes.message,
      });
      return {
        status: "FAILED_RETRYABLE",
        ticketId,
        message: uploadRes.message,
        stepsExecuted,
      };
    }

    if (uploadRes.data.uploadState !== "SERVER_VALIDATED") {
      const errMsg = "Tệp mới ở trạng thái UPLOADED, chưa đạt SERVER_VALIDATED.";
      await offlineDraftStore.saveDraft({
        ...draft,
        status: "FAILED",
        retryCount: draft.retryCount + 1,
        lastErrorCode: "ATTACHMENT_NOT_VALIDATED",
        lastErrorMessage: errMsg,
      });
      return {
        status: "FAILED_RETRYABLE",
        ticketId,
        message: errMsg,
        stepsExecuted,
      };
    }

    validatedAttachments.push(uploadRes.data);
  }

  // Step 10: Submit with stable Idempotency-Key
  stepsExecuted.push("10_SUBMIT_WITH_IDEMPOTENCY");
  if (draft.draftType === "TRAVEL_CLAIM") {
    const travelSubmitRes = await params.adapter.submitTravelClaim({
      idempotencyKey: draft.idempotencyKey,
      ticketId,
      employeeId: params.authenticatedEmployeeId,
      travelSegmentId: draft.payload.travelSegmentId || "",
      dispatchGroupId: draft.payload.dispatchGroupId,
      segmentDirection: draft.payload.segmentDirection || "B_TO_A",
      claimedTravelMinutes: draft.payload.claimedTravelMinutes || 0,
      hasIncident: Boolean(draft.payload.hasIncident),
      incidentCategory: draft.payload.incidentCategory,
      claimedExceptionMinutes: draft.payload.claimedExceptionMinutes || 0,
      incidentReason: draft.payload.incidentReason,
      incidentAttachments: validatedAttachments,
    });

    // Step 11: Handle authoritative result
    stepsExecuted.push("11_READ_AUTHORITATIVE_RESULT");
    if (isApiError(travelSubmitRes)) {
      if (
        travelSubmitRes.errorCode === "ALREADY_SUBMITTED" ||
        travelSubmitRes.errorCode === "DUPLICATE_TRAVEL_SEGMENT_CLAIM"
      ) {
        const refreshed = await params.adapter.getTicketDetail(ticketId, params.authenticatedEmployeeId);
        await offlineDraftStore.deleteDraftWithBlobs(draft.draftKey);
        return {
          status: "SYNCED_ALREADY_SUBMITTED",
          ticketId,
          authoritativeDetail: refreshed.ok ? refreshed.data : detail,
          message: "Khai báo di chuyển đã được gửi trước đó. Đã đồng bộ dữ liệu chính thức.",
          stepsExecuted,
        };
      }
      await offlineDraftStore.saveDraft({
        ...draft,
        status: travelSubmitRes.isNetworkError ? "WAITING_TO_SEND" : "FAILED",
        retryCount: draft.retryCount + 1,
        lastErrorCode: travelSubmitRes.errorCode,
        lastErrorMessage: travelSubmitRes.message,
      });
      return {
        status: "FAILED_RETRYABLE",
        ticketId,
        message: travelSubmitRes.message,
        stepsExecuted,
      };
    }

    // Step 12: Cleanup ONLY after confirmed success
    stepsExecuted.push("12_CLEANUP_CONFIRMED_DRAFT");
    await offlineDraftStore.deleteDraftWithBlobs(draft.draftKey);
    return {
      status: "SUBMITTED",
      ticketId,
      submittedResponse: travelSubmitRes.data,
      message: "Đã gửi lại khai báo di chuyển thành công.",
      stepsExecuted,
    };
  }

  // Explanation submission
  const expSubmitRes = await params.adapter.submitExplanation({
    idempotencyKey: draft.idempotencyKey,
    ticketId,
    ticketType: detail.ticketType || params.ticketTypeHint || "missing_both",
    employeeId: params.authenticatedEmployeeId,
    submissionMode: draft.payload.submissionMode || "REASON_ONLY",
    exceptionCategory: draft.payload.exceptionCategory,
    reason: draft.payload.reason || "",
    attachments: validatedAttachments,
    resolutionBranchCommitment:
      detail.ticketType === "missing_both" &&
      draft.payload.submissionMode === "EVIDENCE_EXCEPTION" &&
      draft.payload.branchCommitmentConfirmed
        ? "ATTENDANCE_EXCEPTION_CONFIRMED"
        : null,
  });

  // Step 11: Read authoritative result
  stepsExecuted.push("11_READ_AUTHORITATIVE_RESULT");
  if (isApiError(expSubmitRes)) {
    if (expSubmitRes.errorCode === "ALREADY_SUBMITTED") {
      const refreshed = await params.adapter.getTicketDetail(ticketId, params.authenticatedEmployeeId);
      await offlineDraftStore.deleteDraftWithBlobs(draft.draftKey);
      return {
        status: "SYNCED_ALREADY_SUBMITTED",
        ticketId,
        authoritativeDetail: refreshed.ok ? refreshed.data : detail,
        message: "Giải trình đã được gửi trước đó. Đã đồng bộ dữ liệu chính thức.",
        stepsExecuted,
      };
    }
    if (expSubmitRes.errorCode === "TICKET_TERMINAL_OR_CANCELLED") {
      await offlineDraftStore.deleteDraftWithBlobs(draft.draftKey);
      return {
        status: "STOPPED_TICKET_TERMINAL_OR_CANCELLED",
        ticketId,
        message: expSubmitRes.message,
        stepsExecuted,
      };
    }
    await offlineDraftStore.saveDraft({
      ...draft,
      status: expSubmitRes.isNetworkError ? "WAITING_TO_SEND" : "FAILED",
      retryCount: draft.retryCount + 1,
      lastErrorCode: expSubmitRes.errorCode,
      lastErrorMessage: expSubmitRes.message,
    });
    return {
      status: "FAILED_RETRYABLE",
      ticketId,
      message: expSubmitRes.message,
      stepsExecuted,
    };
  }

  // Step 12: Selective cleanup ONLY after confirmed authoritative submit
  stepsExecuted.push("12_CLEANUP_CONFIRMED_DRAFT");
  await offlineDraftStore.deleteDraftWithBlobs(draft.draftKey);
  return {
    status: "SUBMITTED",
    ticketId,
    submittedResponse: expSubmitRes.data,
    message: "Đã gửi lại giải trình thành công.",
    stepsExecuted,
  };
}

/** Singleton mock adapter used in preview/QA mode until real Backend T01/T03/T05 is deployed */
export const attendanceEvidenceApi = new MockAttendanceEvidenceApiAdapter();
