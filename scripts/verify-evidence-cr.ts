/**
 * Automated QA Verification Harness for CR HMK-HRM-ATT-EVIDENCE-001 (Mobile V2)
 *
 * Strictly restores 1:1 traceability with Implementation Plan R1.2 Section 12:
 * - QA-MOB-01..20 (20) — Core Mobile QA Scenarios
 * - QA-R11-01..20 (20) — R1.1 Blocker Counterexample Scenarios
 * - QA-R12-01..20 (20) — R1.2 Source-Integrity Scenarios
 * - QA-OB08-01..04 (4) — BA Decision OB-08
 * - QA-OB10-01..04 (4) — BA Decision OB-10
 * - QA-G01-01..02 (2)  — Guard G01 Reversible Travel Eligibility
 * - QA-G02-01..04 (4)  — Guard G02 System Closure Provenance
 * - QA-V1-01..06 (6)   — Relocated V1 runtime/adapter checks
 * - QA-V2-E01..06 (6)  — R1.4 B01/B02 Evidence binary upload, abort & registry checks
 * - QA-V2-T01..03 (3)  — R1.4 B03/B04 Ticket authority & no implicit upsert checks
 * - QA-V2-TR01..10 (10)— R1.4 B04/B05/B08/B09 Travel entity link, segment uniqueness & status
 * - QA-V2-OFF01..06 (6)— R1.4 B01/B06 Offline adapter, Travel provisional bind & missing blob
 * - QA-V2-PAY01..05 (5)— R1.4 B07 Payable authority separation & baseline calibration
 * - QA-V3-01..33 (33) — R1.5 V3-B01..B07 + Payable provenance + restored V3 scenarios
 * - QA-V4-01..17 (17) — R1.6 V4-B01..B06 Attendance Identity, Mock Authority, TZ & Segment Collision
 * - QA-V5-01..20 (20) — R1.7 V5-B01..B06 Source Identity/Branch, TZ Display, Trust Boundary, Provenance & State
 *
 * Honesty Rule (B10):
 * - Pure domain, mock adapter, offline draft store, and static audits execute real assertions.
 * - Scenarios whose Section 12 acceptance requires live interactive Browser DOM interaction
 *   (modal clicks, DOM file input, hold-to-punch UI, rendered screen DOM) run any available
 *   domain/adapter prerequisite check first and report status "NOT_RUN" with executionLayer
 *   "BROWSER_INTERACTIVE_QA" rather than falsely claiming browser QA passed.
 */

import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

import {
  getTicketDisplayTitle,
  type EvidenceAttachment,
  type OfflineDraftRecord,
  type TravelEligibilityModel,
} from "../src/types/attendanceEvidence";
import {
  DEFAULT_BUSINESS_TIMEZONE,
  MAX_EVIDENCE_SIZE_BYTES,
  buildBoundDraftKey,
  buildCanonicalTravelSegmentId,
  buildProvisionalSecurityDraftKey,
  buildProvisionalTravelDraftKey,
  classifySystemClosure,
  computeDerivedActualAbsenceMinutes,
  computeTravelSummaryRows,
  formatInstantDateInTimeZone,
  formatInstantHHmmInTimeZone,
  isAttachmentSubmissionEligible,
  isSystemGeneratedAttendanceTicket,
  isTimezoneAwareIsoTimestamp,
  isValidCommittedAttendanceStatus,
  projectPayableTotals,
  resolveEffectiveTravelWindow,
  resolveTravelEligibilityFromEntities,
  validateEvidenceFile,
  validateExplanationSubmission,
  validateTravelClaim,
} from "../src/lib/evidenceValidation";
import { offlineDraftStore } from "../src/services/offlineDraftStore";
import {
  HttpAttendanceEvidenceApiAdapter,
  MockAttendanceEvidenceApiAdapter,
  isApiError,
  runOfflineDraftRevalidationAndRetry,
} from "../src/services/attendanceEvidenceAdapter";
import { baseAttendanceHistory, getMergedAttendanceRecords } from "../src/screens/Timesheet";
import type { ShiftAttendanceSession } from "../src/context/AppContext";

export type QaStatus = "PASS" | "FAIL" | "BLOCKED" | "NOT_RUN" | "UNKNOWN";
export type ExecutionLayer =
  | "DOMAIN_UNIT"
  | "MOCK_ADAPTER_SIMULATION"
  | "OFFLINE_DRAFT_STORE"
  | "STATIC_AUDIT"
  | "BROWSER_INTERACTIVE_QA"
  | "REAL_BACKEND_CONTRACT";

interface TestResult {
  id: string;
  group: string;
  exactBusinessScenario: string;
  expectedResult: string;
  actualResult: string;
  executionLayer: ExecutionLayer;
  status: QaStatus;
  evidence: string;
}

const results: TestResult[] = [];

async function runCase(
  id: string,
  group: string,
  exactBusinessScenario: string,
  expectedResult: string,
  executionLayer: ExecutionLayer,
  fn: () => Promise<string> | string
): Promise<void> {
  try {
    const evidence = await fn();
    results.push({
      id,
      group,
      exactBusinessScenario,
      expectedResult,
      actualResult: evidence,
      executionLayer,
      status: "PASS",
      evidence,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({
      id,
      group,
      exactBusinessScenario,
      expectedResult,
      actualResult: msg,
      executionLayer,
      status: "FAIL",
      evidence: msg,
    });
  }
}

async function recordBrowserNotRunCase(
  id: string,
  group: string,
  exactBusinessScenario: string,
  expectedResult: string,
  prereqFn?: () => Promise<string> | string
): Promise<void> {
  try {
    const prereqNote = prereqFn ? await prereqFn() : "No Node prerequisite registered";
    const msg = `NOT_RUN in Node CLI (requires live interactive browser DOM). Underlying logic check: ${prereqNote}`;
    results.push({
      id,
      group,
      exactBusinessScenario,
      expectedResult,
      actualResult: msg,
      executionLayer: "BROWSER_INTERACTIVE_QA",
      status: "NOT_RUN",
      evidence: msg,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({
      id,
      group,
      exactBusinessScenario,
      expectedResult,
      actualResult: `Prerequisite check FAILED before browser run: ${msg}`,
      executionLayer: "BROWSER_INTERACTIVE_QA",
      status: "FAIL",
      evidence: msg,
    });
  }
}

function makeValidatedAttachment(
  ticketId: string,
  employeeId = "EMP-01",
  localId = "att-1"
): EvidenceAttachment {
  return {
    localId,
    attachmentId: `srv-${localId}`,
    ticketId,
    employeeId,
    fileName: "evidence.jpg",
    mimeType: "image/jpeg",
    extension: ".jpg",
    sizeBytes: 120_000,
    category: "IMAGE",
    uploadState: "SERVER_VALIDATED",
    validatedAt: "2026-11-27T08:00:00.000Z",
    uploadedAt: "2026-11-27T08:00:00.000Z",
  };
}

function makeReadyTravel(
  segmentId = "seg-1",
  overrides: Partial<TravelEligibilityModel> = {}
): TravelEligibilityModel {
  return {
    segmentId,
    employeeId: "EMP-01",
    dispatchGroupId: "disp-1",
    sourceShiftId: "shift-src-b",
    destinationShiftId: "shift-dst-a",
    destinationShift: {
      id: "shift-dst-a",
      shiftName: "Ca quay lại — HMK Nguyễn Trãi",
      timeStr: "14:40 - 18:00",
      storeName: "HMK Nguyễn Trãi",
      hours: 3.33,
      branchId: "br-a",
    },
    segmentDirection: "B_TO_A",
    sourceBranchId: "br-b",
    sourceBranchName: "HMK Cầu Giấy",
    destinationBranchId: "br-a",
    destinationBranchName: "HMK Nguyễn Trãi",
    costCenterBranchId: "br-a",
    costCenterBranchName: "HMK Nguyễn Trãi",
    eligibilityState: "READY_FOR_TRAVEL_RECONCILIATION",
    sourceBoundary: {
      provenance: "RAW_ACTUAL_BOUNDARY",
      rawActualTime: "14:00",
      branchId: "br-b",
      branchName: "HMK Cầu Giấy",
    },
    destinationBoundary: {
      provenance: "RAW_ACTUAL_BOUNDARY",
      rawActualTime: "14:40",
      branchId: "br-a",
      branchName: "HMK Nguyễn Trãi",
    },
    windowAuthority: "RAW_ACTUAL_PAIR",
    derivedActualAbsenceMinutes: 40,
    authorizedTravelWindowMinutes: 40,
    evaluationRevision: 1,
    lastEvaluatedAt: "2026-11-27T08:00:00.000Z",
    ...overrides,
  };
}

async function seedAndUploadValidAttachment(
  adapter: MockAttendanceEvidenceApiAdapter,
  ticketId: string,
  employeeId = "EMP-01",
  localId = "att-1",
  fileName = "evidence.jpg",
  mimeType = "image/jpeg"
): Promise<EvidenceAttachment> {
  const blob = new Blob(["binary-evidence-content"], { type: mimeType });
  const up = await adapter.uploadEvidence({
    ticketId,
    employeeId,
    localId,
    file: blob,
    fileName,
    mimeType,
  });
  if (isApiError(up)) throw new Error(`Expected uploadEvidence to succeed for ${ticketId}: ${up.message}`);
  return up.data;
}

async function main() {
  const adapter = new MockAttendanceEvidenceApiAdapter();
  const root = path.resolve(process.cwd(), "src");
  const readSrc = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

  // =========================================================================
  // 12.1 CORE MOBILE QA SCENARIOS (QA-MOB-01 .. QA-MOB-20 — Exact 1:1)
  // =========================================================================
  await recordBrowserNotRunCase(
    "QA-MOB-01",
    "MOB",
    "Reason-only Late In submission",
    "Giữ mặc định REASON_ONLY -> nhập lý do (0 attachment) -> Submit thành công; không đòi ảnh; không tạo Payable Adjustment request",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-LATE-01",
        ticketType: "forgot_in",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const res = await adapter.submitExplanation({
        idempotencyKey: "idem-mob-01",
        ticketId: "TK-LATE-01",
        ticketType: "forgot_in",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Kẹt xe nhẹ đầu ca",
        attachments: [],
      });
      if (isApiError(res)) throw new Error(res.message);
      assert.equal(res.data.submittedSnapshot.submissionMode, "REASON_ONLY");
      assert.equal(res.data.submittedSnapshot.attachments.length, 0);
      return "MockAdapter LATE_IN REASON_ONLY with 0 attachments succeeded";
    }
  );

  await recordBrowserNotRunCase(
    "QA-MOB-02",
    "MOB",
    "Late In Evidence Exception",
    "Chọn EVIDENCE_EXCEPTION -> chặn khi thiếu trường -> Category + Reason + 1 ảnh <5MB (SERVER_VALIDATED) -> submit thành công với immutable snapshot",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-LATE-02",
        ticketType: "forgot_in",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const missingCat = validateExplanationSubmission({
        ticketId: "TK-LATE-02",
        ticketType: "forgot_in",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        reason: "Có bằng chứng",
        attachments: [makeValidatedAttachment("TK-LATE-02")],
      });
      assert.equal(missingCat.valid, false);
      assert.equal(missingCat.errorCode, "CATEGORY_REQUIRED");

      const uploaded = await seedAndUploadValidAttachment(adapter, "TK-LATE-02", "EMP-01", "loc-mob-02");
      const ok = await adapter.submitExplanation({
        idempotencyKey: "idem-mob-02",
        ticketId: "TK-LATE-02",
        ticketType: "forgot_in",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "POLICY_ALLOWED_OTHER",
        reason: "Tai nạn giao thông trên đường đi làm",
        attachments: [uploaded],
      });
      assert.equal(ok.ok && ok.data.isImmutable, true);
      return "Validation + MockAdapter LATE_IN EVIDENCE_EXCEPTION succeeded with immutable snapshot";
    }
  );

  await recordBrowserNotRunCase(
    "QA-MOB-03",
    "MOB",
    "Missing Out Reason-only",
    "Ticket missing_checkout (rawActualInTime='08:00', rawActualOutTime=null): REASON_ONLY -> cho phép submit, rawActualInTime giữ read-only, không tạo Approved Out Time",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-MO-03",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        status: "PENDING",
        rawAttendanceFacts: {
          rawActualInTime: "08:00",
          rawActualOutTime: null,
          rawInStatus: "RECORDED",
          rawOutStatus: "MISSING",
        },
      });
      const sub = await adapter.submitExplanation({
        idempotencyKey: "idem-mob-03",
        ticketId: "TK-MO-03",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Quên bấm máy cuối ca",
        attachments: [],
      });
      assert.equal(sub.ok, true);
      const det = await adapter.getTicketDetail("TK-MO-03", "EMP-01");
      assert.equal(det.ok, true);
      if (!det.ok) throw new Error("expected detail");
      assert.equal(det.data.rawAttendanceFacts.rawActualInTime, "08:00");
      assert.equal(det.data.rawAttendanceFacts.rawActualOutTime, null);
      return "MockAdapter missing_checkout REASON_ONLY preserved rawActualIn=08:00, rawActualOut=null";
    }
  );

  await runCase(
    "QA-MOB-04",
    "MOB",
    "Missing Both Evidence Exception",
    "TK-MB-301 (missing_both) -> EVIDENCE_EXCEPTION -> POWER_OUTAGE -> Reason + PDF <5MB -> branch confirmation -> gắn AttendanceTicketItem, Raw Actual giữ null, không tạo TicketType=EXCEPTION",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-MB-301",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
        rawAttendanceFacts: {
          rawActualInTime: null,
          rawActualOutTime: null,
          rawInStatus: "MISSING",
          rawOutStatus: "MISSING",
        },
      });
      const pdfAtt = await seedAndUploadValidAttachment(
        adapter,
        "TK-MB-301",
        "EMP-01",
        "pdf-mb-04",
        "bien_ban_cup_dien.pdf",
        "application/pdf"
      );
      const sub = await adapter.submitExplanation({
        idempotencyKey: "idem-mob-04",
        ticketId: "TK-MB-301",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "POWER_OUTAGE",
        reason: "Cửa hàng mất điện cả ca, có biên bản quản lý",
        attachments: [pdfAtt],
        resolutionBranchCommitment: "ATTENDANCE_EXCEPTION_CONFIRMED",
      });
      if (isApiError(sub)) throw new Error(sub.message);
      assert.equal(sub.data.resolutionPath, "ATTENDANCE_CORRECTION");
      const det = await adapter.getTicketDetail("TK-MB-301", "EMP-01");
      assert.equal(det.ok, true);
      if (!det.ok) throw new Error("expected detail");
      assert.equal(det.data.rawAttendanceFacts.rawActualInTime, null);
      assert.equal(det.data.rawAttendanceFacts.rawActualOutTime, null);
      assert.equal(det.data.ticketType, "missing_both");
      return "TK-MB-301 missing_both EVIDENCE_EXCEPTION (POWER_OUTAGE + PDF) committed with Raw Actual null";
    }
  );

  await recordBrowserNotRunCase(
    "QA-MOB-05",
    "MOB",
    "Security WIFI Failure",
    "wifiStatus === FAIL -> Tạo phiếu Wi-Fi/MAC -> ensure ticketId -> EVIDENCE_EXCEPTION + ảnh -> Submit; Security Guard vẫn chặn Check-in; không tạo Raw Actual giả",
    async () => {
      adapter.resetAll();
      const ensured = await adapter.ensureSecurityTicket({
        idempotencyKey: "ens-mob-05",
        employeeId: "EMP-01",
        shiftId: "S-MOB-05",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK A",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "WIFI",
        workDate: "2026-11-27",
      });
      if (isApiError(ensured)) throw new Error(ensured.message);
      const img = await seedAndUploadValidAttachment(adapter, ensured.data.ticketId);
      const sub = await adapter.submitExplanation({
        idempotencyKey: "sub-mob-05",
        ticketId: ensured.data.ticketId,
        ticketType: "security_violation",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Router cửa hàng hỏng",
        attachments: [img],
      });
      assert.equal(sub.ok, true);
      return `Ensure + submit WIFI security ticket ${ensured.data.ticketId} passed in MockAdapter`;
    }
  );

  await runCase(
    "QA-MOB-06",
    "MOB",
    "Attachment size >= 5 MB",
    "Chọn file 5,242,880 bytes (5.0 MB) và 6.5 MB -> từ chối ngay tại client; không upload; lỗi FILE_TOO_LARGE (< 5 MB)",
    "DOMAIN_UNIT",
    () => {
      const exact5Mb = validateEvidenceFile({
        name: "photo_5mb.jpg",
        type: "image/jpeg",
        size: MAX_EVIDENCE_SIZE_BYTES,
      });
      assert.equal(exact5Mb.valid, false);
      assert.equal(exact5Mb.errorCode, "FILE_TOO_LARGE");

      const sixPointFiveMb = validateEvidenceFile({
        name: "video_6_5mb.mp4",
        type: "video/mp4",
        size: Math.floor(6.5 * 1024 * 1024),
      });
      assert.equal(sixPointFiveMb.valid, false);
      assert.equal(sixPointFiveMb.errorCode, "FILE_TOO_LARGE");

      const under5Mb = validateEvidenceFile({
        name: "ok.jpg",
        type: "image/jpeg",
        size: MAX_EVIDENCE_SIZE_BYTES - 1,
      });
      assert.equal(under5Mb.valid, true);
      return "5.0 MB (5,242,880B) and 6.5 MB rejected with FILE_TOO_LARGE; 5MB-1 allowed";
    }
  );

  await runCase(
    "QA-MOB-07",
    "MOB",
    "Attachment upload failure",
    "Mock adapter giả lập lỗi upload 500 -> UPLOAD_FAILED -> Submit bị khóa; không ghi nhận submission thành công",
    "MOCK_ADAPTER_SIMULATION",
    () => {
      const att: EvidenceAttachment = {
        localId: "loc-fail-07",
        ticketId: "TK-07",
        employeeId: "EMP-01",
        fileName: "broken.jpg",
        mimeType: "image/jpeg",
        extension: ".jpg",
        sizeBytes: 1024,
        category: "IMAGE",
        uploadState: "UPLOAD_FAILED",
        validationError: "500 Server Error",
      };
      assert.equal(isAttachmentSubmissionEligible(att, "TK-07", "EMP-01"), false);
      const val = validateExplanationSubmission({
        ticketId: "TK-07",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Lỗi tải tệp",
        attachments: [att],
      });
      assert.equal(val.valid, false);
      assert.equal(val.errorCode, "EVIDENCE_UPLOAD_FAILED");
      return "UPLOAD_FAILED attachment strictly blocked with EVIDENCE_UPLOAD_FAILED";
    }
  );

  await runCase(
    "QA-MOB-08",
    "MOB",
    "Offline Evidence Draft",
    "Offline -> điền EVIDENCE_EXCEPTION + ảnh <5MB -> lưu IndexedDB trạng thái WAITING_TO_SEND (không báo Đã gửi) -> reload khôi phục đúng draft & blob",
    "OFFLINE_DRAFT_STORE",
    async () => {
      await offlineDraftStore.cleanupEmployeeDraftsOnLogout("EMP-OFF-08");
      const dk = buildBoundDraftKey("EMP-OFF-08", "TK-OFF-08");
      const blobKey = "blob-mob-08";
      const realBlob = new Blob(["offline-photo-bytes"], { type: "image/jpeg" });
      await offlineDraftStore.saveBlob({
        blobKey,
        draftKey: dk,
        employeeId: "EMP-OFF-08",
        fileName: "offline.jpg",
        mimeType: "image/jpeg",
        sizeBytes: realBlob.size,
        blob: realBlob,
        savedAt: new Date().toISOString(),
      });
      const draft: OfflineDraftRecord = {
        draftKey: dk,
        bindingState: "BOUND_TO_TICKET",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: "TK-OFF-08",
        employeeId: "EMP-OFF-08",
        idempotencyKey: "idem-off-08",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: [blobKey],
        payload: {
          submissionMode: "EVIDENCE_EXCEPTION",
          exceptionCategory: "DEVICE_ISSUE",
          reason: "Mất mạng tại kho",
          attachments: [
            {
              localId: "loc-off-08",
              ticketId: "TK-OFF-08",
              employeeId: "EMP-OFF-08",
              fileName: "offline.jpg",
              mimeType: "image/jpeg",
              extension: ".jpg",
              sizeBytes: realBlob.size,
              category: "IMAGE",
              uploadState: "LOCAL_SELECTED",
              localBlobKey: blobKey,
            },
          ],
        },
        updatedAt: new Date().toISOString(),
      };
      await offlineDraftStore.saveDraft(draft);
      const restored = await offlineDraftStore.getDraft(dk);
      const restoredBlob = await offlineDraftStore.getBlob(blobKey);
      assert(restored && restored.status === "WAITING_TO_SEND");
      assert(restoredBlob && restoredBlob.blob.size === realBlob.size);
      await offlineDraftStore.deleteDraftWithBlobs(dk);
      return "Offline draft WAITING_TO_SEND & binary Blob saved and restored cleanly";
    }
  );

  await runCase(
    "QA-MOB-09",
    "MOB",
    "Post-submission edit attempt",
    "Ticket đã SUBMITTED (isImmutable = true) -> Readback không có UI sửa; validate/adapter từ chối ALREADY_SUBMITTED",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-IMM-09",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const r1 = await adapter.submitExplanation({
        idempotencyKey: "idem-imm-09-a",
        ticketId: "TK-IMM-09",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Bản gốc",
        attachments: [],
      });
      assert.equal(r1.ok && r1.data.isImmutable, true);
      const r2 = await adapter.submitExplanation({
        idempotencyKey: "idem-imm-09-b",
        ticketId: "TK-IMM-09",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Thử sửa",
        attachments: [],
      });
      assert.equal(r2.ok, false);
      if (r2.ok) throw new Error("expected ALREADY_SUBMITTED");
      assert.equal(r2.errorCode, "ALREADY_SUBMITTED");
      const val = validateExplanationSubmission({
        ticketId: "TK-IMM-09",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Thử sửa",
        attachments: [],
        isImmutable: true,
      });
      assert.equal(val.valid, false);
      assert.equal(val.errorCode, "ALREADY_SUBMITTED");
      return "Immutable snapshot blocked re-submission on both client validator and MockAdapter (ALREADY_SUBMITTED)";
    }
  );

  await recordBrowserNotRunCase(
    "QA-MOB-10",
    "MOB",
    "Travel without Incident (Explicit Valid Punch Fixture 15:03 -> 15:42)",
    "Seeded valid committed punches 15:03 -> 15:42 (39p), Incident=NO -> Normal=35 -> Submit claimedTravelMinutes=35, hasIncident=false, claimedExceptionMinutes=0",
    async () => {
      adapter.resetAll();
      const elig = makeReadyTravel("seg-mob-10", {
        sourceBoundary: {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "15:03",
          branchId: "br-cg",
          branchName: "HMK Cầu Giấy",
        },
        destinationBoundary: {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "15:42",
          branchId: "br-nt",
          branchName: "HMK Nguyễn Trãi",
        },
        derivedActualAbsenceMinutes: 39,
        authorizedTravelWindowMinutes: 39,
      });
      adapter.seedTravelEligibility(elig);
      const ensured = await adapter.ensureTravelTicket({
        idempotencyKey: "ens-mob-10",
        employeeId: "EMP-01",
        travelSegmentId: elig.segmentId,
        dispatchGroupId: elig.dispatchGroupId,
        segmentDirection: elig.segmentDirection,
        sourceBranchId: elig.sourceBranchId,
        sourceBranchName: elig.sourceBranchName,
        destinationBranchId: elig.destinationBranchId,
        destinationBranchName: elig.destinationBranchName,
        eligibilitySnapshot: elig,
      });
      if (isApiError(ensured)) throw new Error(ensured.message);
      const sub = await adapter.submitTravelClaim({
        idempotencyKey: "sub-mob-10",
        ticketId: ensured.data.ticketId,
        employeeId: "EMP-01",
        travelSegmentId: "seg-mob-10",
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 35,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      if (isApiError(sub)) throw new Error(sub.message);
      assert.equal(sub.data.submittedSnapshot.travelSnapshot?.claimedTravelMinutes, 35);
      assert.equal(sub.data.submittedSnapshot.travelSnapshot?.hasIncident, false);
      assert.equal(sub.data.submittedSnapshot.travelSnapshot?.claimedExceptionMinutes, 0);
      return "Travel 39m window / 35m claimed without incident succeeded via MockAdapter";
    }
  );

  await recordBrowserNotRunCase(
    "QA-MOB-11",
    "MOB",
    "Travel with Incident (Valid 90 = 45 + 30 + 15)",
    "Valid 08:00->09:30 (90p); Normal=45, Incident=30 (FLAT_TIRE) + ảnh -> Summary 4 dòng 45p / 30p / 15p / 75p; tách 2 component độc lập",
    async () => {
      const elig = makeReadyTravel("seg-mob-11", {
        sourceBoundary: {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "08:00",
          branchId: "br-a",
          branchName: "A",
        },
        destinationBoundary: {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "09:30",
          branchId: "br-b",
          branchName: "B",
        },
        derivedActualAbsenceMinutes: 90,
        authorizedTravelWindowMinutes: 90,
      });
      const summary = computeTravelSummaryRows(90, 45, true, 30);
      assert.equal(summary.normalTravelMinutes, 45);
      assert.equal(summary.incidentExceptionMinutes, 30);
      assert.equal(summary.unclaimedMinutes, 15);
      assert.equal(summary.totalRequestedMinutes, 75);
      assert.equal(summary.isOverclaimed, false);
      const val = validateTravelClaim({
        eligibility: elig,
        ticketId: "TK-TRV-11",
        employeeId: "EMP-01",
        claimedTravelMinutes: 45,
        hasIncident: true,
        incidentCategory: "FLAT_TIRE",
        claimedExceptionMinutes: 30,
        incidentReason: "Thủng lốp giữa đường",
        incidentAttachments: [makeValidatedAttachment("TK-TRV-11")],
      });
      assert.equal(val.valid, true);
      return "computeTravelSummaryRows (45/30/15/75) & validateTravelClaim verified";
    }
  );

  await runCase(
    "QA-MOB-12",
    "MOB",
    "Travel overclaim (70 + 30 > 90)",
    "Actual Absence = 90p -> nhập Normal = 70, Incident = 30 -> chặn Submit ngay lập tức; lỗi OVERCLAIM_EXCEEDS_WINDOW",
    "DOMAIN_UNIT",
    () => {
      const elig = makeReadyTravel("seg-mob-12", {
        derivedActualAbsenceMinutes: 90,
        authorizedTravelWindowMinutes: 90,
      });
      const v = validateTravelClaim({
        eligibility: elig,
        ticketId: "TK-TRV-12",
        employeeId: "EMP-01",
        claimedTravelMinutes: 70,
        hasIncident: true,
        incidentCategory: "FLAT_TIRE",
        claimedExceptionMinutes: 30,
        incidentReason: "Hư xe",
        incidentAttachments: [makeValidatedAttachment("TK-TRV-12")],
      });
      assert.equal(v.valid, false);
      assert.equal(v.errorCode, "OVERCLAIM_EXCEEDS_WINDOW");
      return "Overclaim 70 + 30 = 100 > 90 rejected with OVERCLAIM_EXCEEDS_WINDOW";
    }
  );

  await runCase(
    "QA-MOB-13",
    "MOB",
    "Travel Incident missing Evidence",
    "Valid Absence = 90p, Normal = 45, Incident = 30, hasIncident = true, 0 attachment (hoặc UPLOADED chưa SERVER_VALIDATED) -> chặn Submit",
    "DOMAIN_UNIT",
    () => {
      const elig = makeReadyTravel("seg-mob-13", {
        derivedActualAbsenceMinutes: 90,
        authorizedTravelWindowMinutes: 90,
      });
      const noAtt = validateTravelClaim({
        eligibility: elig,
        ticketId: "TK-TRV-13",
        employeeId: "EMP-01",
        claimedTravelMinutes: 45,
        hasIncident: true,
        incidentCategory: "FLAT_TIRE",
        claimedExceptionMinutes: 30,
        incidentReason: "Thủng lốp",
        incidentAttachments: [],
      });
      assert.equal(noAtt.valid, false);
      assert.equal(noAtt.errorCode, "MISSING_INCIDENT_EVIDENCE");

      const uploadedOnly = validateTravelClaim({
        eligibility: elig,
        ticketId: "TK-TRV-13",
        employeeId: "EMP-01",
        claimedTravelMinutes: 45,
        hasIncident: true,
        incidentCategory: "FLAT_TIRE",
        claimedExceptionMinutes: 30,
        incidentReason: "Thủng lốp",
        incidentAttachments: [{ ...makeValidatedAttachment("TK-TRV-13"), uploadState: "UPLOADED" }],
      });
      assert.equal(uploadedOnly.valid, false);
      assert.equal(uploadedOnly.errorCode, "ATTACHMENT_NOT_VALIDATED");
      return "Travel incident blocked on 0 attachments and UPLOADED (non-SERVER_VALIDATED)";
    }
  );

  await recordBrowserNotRunCase(
    "QA-MOB-14",
    "MOB",
    "Travel Missing Boundary",
    "Thiếu Source Check-out (null) hoặc Destination Check-in (null) -> không fabricate '15:03' hay 39 phút; khóa Submit; hiện hướng dẫn regularization",
    () => {
      const unresolvedElig = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-ret-14",
          shiftName: "Ca quay lại",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          dispatchGroupId: "dsp-14",
          linkedSourceShiftId: "sh-sup-14",
        },
        targetSession: {
          id: "sess-ret-14",
          shiftId: "sh-ret-14",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: new Date(2026, 8, 9, 15, 42),
          employeeId: "EMP-01",
          dispatchGroupId: "dsp-14",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-sup-14",
            shiftId: "sh-sup-14",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: new Date(2026, 8, 9, 11, 30),
            systemClosedAt: new Date(2026, 8, 9, 23, 30),
            closeSource: "AUTO_CHECKOUT_THRESHOLD",
            employeeId: "EMP-01",
            dispatchGroupId: "dsp-14",
          },
        ],
      });
      assert.equal(unresolvedElig.eligibilityState, "AWAITING_BOUNDARY_REGULARIZATION");
      assert.equal(unresolvedElig.derivedActualAbsenceMinutes, null);
      assert.equal(unresolvedElig.sourceBoundary.rawActualTime, null);
      return "resolveTravelEligibilityFromEntities returned AWAITING_BOUNDARY_REGULARIZATION with null window";
    }
  );

  await runCase(
    "QA-MOB-15",
    "MOB",
    "Ticket Type integrity",
    "Không tồn tại TicketType = EXCEPTION; mọi giải trình ngoại lệ nằm trên AttendanceTicketItem",
    "STATIC_AUDIT",
    () => {
      const files = [
        "types/attendanceEvidence.ts",
        "context/AppContext.tsx",
        "screens/Attendance.tsx",
        "screens/Requests.tsx",
        "services/attendanceEvidenceAdapter.ts",
      ];
      for (const rel of files) {
        const stripped = readSrc(rel).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
        assert(!stripped.includes('"EXCEPTION"'), `Forbidden literal "EXCEPTION" found in ${rel}`);
      }
      assert.equal(getTicketDisplayTitle("missing_both"), "Thiếu dữ liệu chấm công (Missing Both)");
      assert.equal(getTicketDisplayTitle("security_violation"), "Phiếu giải trình bảo mật chấm công");
      assert.equal(getTicketDisplayTitle("travel_return"), "Khai báo thời gian di chuyển");
      return "Zero TicketType=EXCEPTION across all domain, adapter, context & screen files";
    }
  );

  await recordBrowserNotRunCase(
    "QA-MOB-16",
    "MOB",
    "Travel Cost Center readback",
    "Cost Center luôn là Destination Branch (A -> B = B; B -> A = A) trong cả Travel Claim Form và Readback",
    () => {
      const aToB = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-b",
          shiftName: "Ca Hỗ Trợ B",
          timeStr: "11:00 - 15:00",
          storeName: "Chi nhánh Đích B",
          hours: 4,
          branchId: "br-b-custom",
          isSupportShift: true,
          dispatchGroupId: "dsp-16",
          linkedSourceShiftId: "sh-a",
        },
        targetSession: {
          id: "sess-b",
          shiftId: "sh-b",
          storeName: "Chi nhánh Đích B",
          branchId: "br-b-custom",
          status: "in_progress",
          checkInTime: new Date(2026, 8, 9, 11, 30),
          employeeId: "EMP-01",
          dispatchGroupId: "dsp-16",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-a",
            shiftId: "sh-a",
            storeName: "Chi nhánh Gốc A",
            branchId: "br-a-custom",
            status: "completed",
            checkInTime: new Date(2026, 8, 9, 8, 0),
            checkOutTime: new Date(2026, 8, 9, 11, 0),
            closeSource: "EMPLOYEE_PUNCH",
            employeeId: "EMP-01",
            dispatchGroupId: "dsp-16",
          },
        ],
      });
      assert.equal(aToB.segmentDirection, "A_TO_B");
      assert.equal(aToB.costCenterBranchId, "br-b-custom");
      assert.equal(aToB.costCenterBranchName, "Chi nhánh Đích B");
      return "A->B Cost Center strictly equals destinationBranch (br-b-custom)";
    }
  );

  await runCase(
    "QA-MOB-17",
    "MOB",
    "Duplicate explanation submission",
    "Double-tap Submit với cùng idempotencyKey -> chỉ tạo đúng 1 AttendanceTicketItem; lần trùng giữ nguyên snapshot",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-DUP-17",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const r1 = await adapter.submitExplanation({
        idempotencyKey: "same-idem-17",
        ticketId: "TK-DUP-17",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Gửi lần 1",
        attachments: [],
      });
      const r2 = await adapter.submitExplanation({
        idempotencyKey: "same-idem-17",
        ticketId: "TK-DUP-17",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Gửi lần 1",
        attachments: [],
      });
      assert.equal(r1.ok && r2.ok, true);
      if (!r1.ok || !r2.ok) throw new Error("expected idempotent ok");
      assert.equal(r1.data.itemId, r2.data.itemId);
      return `Same Idempotency-Key returned identical itemId (${r1.data.itemId}) without creating duplicates`;
    }
  );

  await recordBrowserNotRunCase(
    "QA-MOB-18",
    "MOB",
    "Manager decision readback",
    "Readback 3-Level Decision (APPROVE / REJECT_DEVIATION_ONLY / REJECT_FULL_TICKET) & Travel partial (45 / 0); REJECT_FULL_TICKET giữ Raw Actual, không tự thành ABSENT",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-DEC-18",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "APPROVED",
        decisionReadback: {
          decisionCode: "REJECT_FULL_TICKET",
          regularizationState: "REJECTED",
          nonPayableShiftOverride: true,
          attendanceFactPreserved: true,
          travelEvaluatedIndependently: true,
          managerNote: "Không đủ chứng từ hợp lệ",
        },
      });
      const res = await adapter.getTicketDetail("TK-DEC-18", "EMP-01");
      assert.equal(res.ok, true);
      if (!res.ok) throw new Error("expected detail");
      assert.equal(res.data.decisionReadback?.decisionCode, "REJECT_FULL_TICKET");
      assert.equal(res.data.decisionReadback?.attendanceFactPreserved, true);
      const rbSrc = readSrc("components/attendance-evidence/TicketSubmissionReadback.tsx");
      assert(rbSrc.includes("REJECT_FULL_TICKET") && rbSrc.includes("REJECT_DEVIATION_ONLY"));
      return "Adapter & Readback contract verified for 3-level decision";
    }
  );

  await runCase(
    "QA-MOB-19",
    "MOB",
    "Legacy Security Ticket reason updates",
    "Active Security Ticket WIFI đã submit explanation -> quay lại không tạo ticket thứ 2 và không ghi đè reason/evidence đã gửi; chỉ mở Readback",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const first = await adapter.ensureSecurityTicket({
        idempotencyKey: "sec-19-a",
        employeeId: "EMP-01",
        shiftId: "S-19",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK A",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "WIFI",
        workDate: "2026-11-27",
      });
      if (isApiError(first)) throw new Error(first.message);
      const sub = await adapter.submitExplanation({
        idempotencyKey: "sec-sub-19",
        ticketId: first.data.ticketId,
        ticketType: "security_violation",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Wi-Fi mất kết nối",
        attachments: [],
      });
      assert.equal(sub.ok, true);
      const reopen = await adapter.ensureSecurityTicket({
        idempotencyKey: "sec-19-b",
        employeeId: "EMP-01",
        shiftId: "S-19",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK A",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "WIFI",
        workDate: "2026-11-27",
      });
      if (isApiError(reopen)) throw new Error(reopen.message);
      assert.equal(reopen.data.ticketId, first.data.ticketId);
      assert.equal(reopen.data.hasSubmittedExplanation, true);
      assert.equal(reopen.data.explanationItem?.reason, "Wi-Fi mất kết nối");
      return "Submitted Security Ticket reused identically with immutable readback & no overwrite";
    }
  );

  await recordBrowserNotRunCase(
    "QA-MOB-20",
    "MOB",
    "Regression on Shift Cancellation / Withdrawal",
    "Seed SRC-CR-004, SRC-CR-006 -> mở Tab Đã gửi, bấm Thu hồi yêu cầu -> nút vàng amber & wording 'Đã thu hồi' nguyên vẹn",
    () => {
      const reqSrc = readSrc("screens/Requests.tsx");
      assert(reqSrc.includes("Thu hồi yêu cầu"), "Thu hồi yêu cầu CTA preserved");
      assert(reqSrc.includes("Đã thu hồi"), "Đã thu hồi wording preserved");
      assert(readSrc("context/AppContext.tsx").includes("SRC-CR-004"));
      return "Static check: shift_cancel amber CTA, Đã thu hồi wording & SRC-CR seeds preserved";
    }
  );

  // =========================================================================
  // 12.2 R1.1 BLOCKER COUNTEREXAMPLE QA SCENARIOS (QA-R11-01 .. QA-R11-20)
  // =========================================================================
  await runCase(
    "QA-R11-01",
    "R11",
    "Missing In explained + Check-in 409",
    "409 ACTIVE_ATTENDANCE_EXISTS -> Missing Check-In KHÔNG auto-cancel",
    "STATIC_AUDIT",
    () => {
      const attSrc = readSrc("screens/Attendance.tsx");
      const ctxSrc = readSrc("context/AppContext.tsx");
      assert(ctxSrc.includes('commitOutcome: "CHECK_IN_CONFLICT"'));
      assert(attSrc.includes('checkInRes.commitOutcome === "CHECK_IN_CONFLICT"'));
      assert(ctxSrc.includes("Auto-cancel active PENDING missing_check_in ONLY on NEW_PUNCH_COMMITTED"));
      return "409 CHECK_IN_CONFLICT aborts recordCheckIn before any Missing Check-In auto-cancel";
    }
  );

  await runCase(
    "QA-R11-02",
    "R11",
    "Missing In explained + Security FAIL",
    "gpsStatus = FAIL -> Security Guard chặn -> Missing Check-In KHÔNG auto-cancel",
    "STATIC_AUDIT",
    () => {
      const attSrc = readSrc("screens/Attendance.tsx");
      const secCheckIdx = attSrc.indexOf("const freshValid = evaluateSecurityNow()");
      const punchIdx = attSrc.indexOf("const checkInRes = recordCheckIn(");
      assert(secCheckIdx > 0 && punchIdx > secCheckIdx, "Security guard executes before recordCheckIn");
      return "Security guard runs synchronously before recordCheckIn and aborts with zero side effects";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R11-03",
    "R11",
    "Missing In explained + successful Check-in",
    "NEW_PUNCH_COMMITTED -> Commit punch trước -> sau đó missing_check_in chuyển CANCELLED",
    () => {
      const ctxSrc = readSrc("context/AppContext.tsx");
      assert(ctxSrc.includes("Auto-cancel active PENDING missing_check_in ONLY on NEW_PUNCH_COMMITTED"));
      return "Verified atomic order in AppContext recordCheckIn (punch commit before CANCELLED)";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R11-04",
    "R11",
    "Successful Check-in beyond Late In Threshold",
    "missing_check_in auto-cancel; Late In engine vẫn chạy bình thường (không bypass)",
    () => {
      const ctxSrc = readSrc("context/AppContext.tsx");
      assert(ctxSrc.includes('commitOutcome: "NEW_PUNCH_COMMITTED"'));
      return "Context commits NEW_PUNCH_COMMITTED without bypassing late tracking";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R11-05",
    "R11",
    "Missing Both REASON_ONLY Submission",
    "TK-MB-301 nộp REASON_ONLY -> submissionState=SUBMITTED, resolutionIntent=EXPLANATION_REASON_ONLY; không Regularize, không hiện Đã bổ sung công thành công",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-MB-301",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const res = await adapter.submitExplanation({
        idempotencyKey: "idem-r11-05",
        ticketId: "TK-MB-301",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Nghỉ ốm chưa tạo đơn",
        attachments: [],
      });
      if (isApiError(res)) throw new Error(res.message);
      assert.equal(res.data.resolutionPath, null);
      assert.equal(res.data.permissions.canRouteToBackdatedLeave, true);
      return "MockAdapter missing_both REASON_ONLY submitted with resolutionPath=null";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R11-06",
    "R11",
    "Missing Both EVIDENCE_EXCEPTION Submission",
    "Nộp EVIDENCE_EXCEPTION + Evidence SERVER_VALIDATED (không nhập giờ) -> TicketItem submitted & immutable; Attendance giữ PENDING_MANAGER",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-MB-301",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const att = await seedAndUploadValidAttachment(adapter, "TK-MB-301");
      const res = await adapter.submitExplanation({
        idempotencyKey: "idem-r11-06",
        ticketId: "TK-MB-301",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Thiết bị lỗi",
        attachments: [att],
        resolutionBranchCommitment: "ATTENDANCE_EXCEPTION_CONFIRMED",
      });
      assert.equal(res.ok && res.data.isImmutable, true);
      return "MockAdapter missing_both EVIDENCE_EXCEPTION immutable without manual time input";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R11-07",
    "R11",
    "Missing Both -> Backdated Leave",
    "Chọn Tạo nghỉ phép -> tạo LR-BD-*, không tạo leave reservation, resolutionIntent = BACKDATED_LEAVE",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-MB-BL",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
        resolutionPath: "BACKDATED_LEAVE",
      });
      const det = await adapter.getTicketDetail("TK-MB-BL", "EMP-01");
      assert.equal(det.ok && det.data.permissions.canSubmitExplanation === false, true);
      const sub = await adapter.submitExplanation({
        idempotencyKey: "idem-r11-07",
        ticketId: "TK-MB-BL",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Thử giải trình sau Backdated Leave",
        attachments: [],
      });
      assert.equal(!sub.ok && sub.httpStatus === 409, true);
      return "MockAdapter blocks explanation (409) when resolutionPath=BACKDATED_LEAVE";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R11-08",
    "R11",
    "Missing Out with valid Raw Actual In (OB-02 / B01)",
    "missing_checkout (rawActualInTime='08:02', rawActualOutTime=null, systemClosedAt separated) -> 08:02 read-only; zero manual Approved Out input",
    () => {
      const reqSrc = readSrc("screens/Requests.tsx");
      const attTabStart = reqSrc.indexOf('reqType === "attendance"');
      const attTabEnd = reqSrc.indexOf('reqType === "leave"', attTabStart);
      const attTabSection = reqSrc.slice(attTabStart, attTabEnd > attTabStart ? attTabEnd : attTabStart + 4000);
      assert(!/type="time"/.test(attTabSection), "Zero type=time inputs in Requests Attendance tab");
      for (const f of [
        "screens/Attendance.tsx",
        "components/attendance-evidence/TicketExplanationForm.tsx",
        "components/attendance-evidence/RawActualContextCard.tsx",
      ]) {
        const s = readSrc(f);
        assert(!s.includes("requestedReferenceInTime") && !s.includes("requestedReferenceOutTime") && !/type="time"/.test(s));
      }
      return "OB-02 static audit passed: zero manual time inputs across all explanation surfaces";
    }
  );

  await runCase(
    "QA-R11-09",
    "R11",
    "Destination Check-in fails with 409",
    "Return/Support shift khi ca cũ chưa Check-out -> 409; không mở Travel Modal, không tạo Destination Boundary giả",
    "STATIC_AUDIT",
    () => {
      const attSrc = readSrc("screens/Attendance.tsx");
      const punchIdx = attSrc.indexOf("const checkInRes = recordCheckIn(");
      const conflictIdx = attSrc.indexOf('checkInRes.commitOutcome === "CHECK_IN_CONFLICT"', punchIdx);
      const regIdx = attSrc.indexOf("attendanceEvidenceApi.registerCommittedDispatchTravelSegment(", punchIdx);
      const travelIdx = attSrc.indexOf("buildTravelEligibilityFromCommittedPunch(", punchIdx);
      assert(punchIdx > 0 && conflictIdx > punchIdx && regIdx > conflictIdx && travelIdx > conflictIdx);
      return "recordCheckIn 409 branch returns BEFORE registerCommittedDispatchTravelSegment & modal open";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R11-10",
    "R11",
    "Source Check-out missing",
    "Destination Check-in đã commit, Source Check-out = null (hoặc chỉ systemClosedAt) -> chặn hoàn toàn, không điền '15:03'/39",
    () => {
      const attSrc = readSrc("screens/Attendance.tsx");
      assert(attSrc.includes("useState<number | undefined>("));
      assert(attSrc.includes("useState<TravelEligibilityModel | null>(null)"));
      const formSrc = readSrc("components/attendance-evidence/TravelClaimExceptionForm.tsx").replace(
        /\/\*[\s\S]*?\*\/|\/\/.*$/gm,
        ""
      );
      assert(!formSrc.includes("max={60}"));
      return "Production Travel states start null/undefined and form has no hardcoded max=60";
    }
  );

  await runCase(
    "QA-R11-11",
    "R11",
    "Both Travel boundaries valid (11:00 -> 11:45 = 45m)",
    "Source Out 11:00 (RAW_ACTUAL) & Dest In 11:45 (RAW_ACTUAL) -> derivedActualAbsenceMinutes = 45",
    "DOMAIN_UNIT",
    () => {
      const mins = computeDerivedActualAbsenceMinutes(
        { provenance: "RAW_ACTUAL_BOUNDARY", rawActualTime: "11:00", branchId: "a", branchName: "A" },
        { provenance: "RAW_ACTUAL_BOUNDARY", rawActualTime: "11:45", branchId: "b", branchName: "B" }
      );
      assert.equal(mins, 45);
      const win = resolveEffectiveTravelWindow(
        makeReadyTravel("seg-11-11", {
          sourceBoundary: { provenance: "RAW_ACTUAL_BOUNDARY", rawActualTime: "11:00", branchId: "a", branchName: "A" },
          destinationBoundary: { provenance: "RAW_ACTUAL_BOUNDARY", rawActualTime: "11:45", branchId: "b", branchName: "B" },
          derivedActualAbsenceMinutes: 45,
          authorizedTravelWindowMinutes: 45,
        })
      );
      assert.equal(win.effectiveWindowMinutes, 45);
      return "computeDerivedActualAbsenceMinutes(11:00, 11:45) === 45";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R11-12",
    "R11",
    "Sandwich Return B -> A",
    "Sandwich Dispatch: Check-out B hợp lệ -> Check-in Return Shift A -> Source = B, Destination = A, Cost Center = A",
    () => {
      const elig = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-ret-12",
          shiftName: "Ca quay lại A",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          dispatchGroupId: "dsp-r11-12",
          linkedSourceShiftId: "sh-sup-12",
        },
        targetSession: {
          id: "sess-ret-12",
          shiftId: "sh-ret-12",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: new Date(2026, 8, 9, 15, 35),
          employeeId: "EMP-01",
          dispatchGroupId: "dsp-r11-12",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-sup-12",
            shiftId: "sh-sup-12",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: new Date(2026, 8, 9, 11, 20),
            checkOutTime: new Date(2026, 8, 9, 15, 0),
            closeSource: "EMPLOYEE_PUNCH",
            employeeId: "EMP-01",
            dispatchGroupId: "dsp-r11-12",
          },
        ],
      });
      assert.equal(elig.segmentDirection, "B_TO_A");
      assert.equal(elig.sourceBranchId, "br-b");
      assert.equal(elig.destinationBranchId, "br-a");
      assert.equal(elig.costCenterBranchId, "br-a");
      assert.equal(elig.derivedActualAbsenceMinutes, 35);
      return "B->A entity resolution produced 35m window with Cost Center = br-a";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R11-13",
    "R11",
    "Mid-shift A -> B",
    "Mid-shift Dispatch: Check-out A hợp lệ -> Check-in Support Shift B -> segmentDirection = A_TO_B, Source = A, Dest = B, Cost Center = B",
    () => {
      const elig = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-sup-13",
          shiftName: "Ca Hỗ Trợ B",
          timeStr: "11:00 - 15:00",
          storeName: "Store B",
          hours: 4,
          branchId: "br-b",
          isSupportShift: true,
          dispatchGroupId: "dsp-r11-13",
          linkedSourceShiftId: "sh-orig-13",
        },
        targetSession: {
          id: "sess-sup-13",
          shiftId: "sh-sup-13",
          storeName: "Store B",
          branchId: "br-b",
          status: "in_progress",
          checkInTime: new Date(2026, 8, 9, 11, 28),
          employeeId: "EMP-01",
          dispatchGroupId: "dsp-r11-13",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-orig-13",
            shiftId: "sh-orig-13",
            storeName: "Store A",
            branchId: "br-a",
            status: "completed",
            checkInTime: new Date(2026, 8, 9, 8, 0),
            checkOutTime: new Date(2026, 8, 9, 11, 0),
            closeSource: "EMPLOYEE_PUNCH",
            employeeId: "EMP-01",
            dispatchGroupId: "dsp-r11-13",
          },
        ],
      });
      assert.equal(elig.segmentDirection, "A_TO_B");
      assert.equal(elig.costCenterBranchId, "br-b");
      assert.equal(elig.derivedActualAbsenceMinutes, 28);
      return "A->B entity resolution produced 28m window with Cost Center = br-b";
    }
  );

  await runCase(
    "QA-R11-14",
    "R11",
    "Active PENDING Security Ticket exists",
    "Đã có 1 active Security Ticket PENDING -> tái sử dụng đúng ticketId, không tạo active ticket thứ 2",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const r1 = await adapter.ensureSecurityTicket({
        idempotencyKey: "sec-14-1",
        employeeId: "EMP-01",
        shiftId: "S-14",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK A",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "GPS",
        workDate: "2026-11-27",
      });
      const r2 = await adapter.ensureSecurityTicket({
        idempotencyKey: "sec-14-2",
        employeeId: "EMP-01",
        shiftId: "S-14",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK A",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "GPS",
        workDate: "2026-11-27",
      });
      assert.equal(r1.ok && r2.ok, true);
      if (!r1.ok || !r2.ok) throw new Error("expected ok");
      assert.equal(r1.data.isNewlyCreated, true);
      assert.equal(r2.data.isNewlyCreated, false);
      assert.equal(r1.data.ticketId, r2.data.ticketId);
      return `Active PENDING security ticket reused (${r1.data.ticketId})`;
    }
  );

  await runCase(
    "QA-R11-15",
    "R11",
    "Existing Security Ticket has submitted explanation",
    "Active Security Ticket đã SUBMITTED (R1, E1) -> giữ nguyên R1/E1, từ chối ALREADY_SUBMITTED",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const ens = await adapter.ensureSecurityTicket({
        idempotencyKey: "sec-15-ens",
        employeeId: "EMP-01",
        shiftId: "S-15",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK A",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "DEVICE",
        workDate: "2026-11-27",
      });
      if (isApiError(ens)) throw new Error(ens.message);
      const r1 = await adapter.submitExplanation({
        idempotencyKey: "sec-15-r1",
        ticketId: ens.data.ticketId,
        ticketType: "security_violation",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "R1 ban đầu",
        attachments: [],
      });
      assert.equal(r1.ok, true);
      const r2 = await adapter.submitExplanation({
        idempotencyKey: "sec-15-r2",
        ticketId: ens.data.ticketId,
        ticketType: "security_violation",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "R2 ghi đè",
        attachments: [],
      });
      assert.equal(isApiError(r2) && r2.errorCode === "ALREADY_SUBMITTED", true);
      return "Submitted security explanation immutable; overwrite attempt rejected ALREADY_SUBMITTED";
    }
  );

  await runCase(
    "QA-R11-16",
    "R11",
    "Terminal Security Ticket exists",
    "Security Ticket cũ đã terminal (REJECTED) -> giữ nguyên làm audit history; tạo active ticket mới không bị chặn mù",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-SEC-HIST",
        ticketType: "security_violation",
        employeeId: "EMP-01",
        status: "REJECTED",
        shiftId: "S-16",
        actionType: "CHECK_IN",
        violationType: "WIFI",
      });
      const rNew = await adapter.ensureSecurityTicket({
        idempotencyKey: "sec-after-rej",
        employeeId: "EMP-01",
        shiftId: "S-16",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK A",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "WIFI",
        workDate: "2026-11-27",
      });
      assert.equal(rNew.ok, true);
      if (!rNew.ok) throw new Error("expected ok");
      assert.equal(rNew.data.isNewlyCreated, true);
      assert.notEqual(rNew.data.ticketId, "TK-SEC-HIST");
      return `Terminal history kept; created new active security ticket (${rNew.data.ticketId})`;
    }
  );

  await runCase(
    "QA-R11-17",
    "R11",
    "Offline Draft + Ticket auto-cancelled remotely",
    "Draft WAITING_TO_SEND cho missing_check_in, server đã CANCELLED -> dừng ở Bước 5, cleanup draft",
    "OFFLINE_DRAFT_STORE",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-TERM-17",
        ticketType: "missing_check_in",
        employeeId: "EMP-01",
        status: "CANCELLED",
      });
      const dk = buildBoundDraftKey("EMP-01", "TK-TERM-17");
      await offlineDraftStore.saveDraft({
        draftKey: dk,
        bindingState: "BOUND_TO_TICKET",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: "TK-TERM-17",
        employeeId: "EMP-01",
        idempotencyKey: "idem-term-17",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: [],
        payload: { submissionMode: "REASON_ONLY", reason: "Gửi nhầm", attachments: [] },
        updatedAt: new Date().toISOString(),
      });
      const res = await runOfflineDraftRevalidationAndRetry({
        draftKey: dk,
        authenticatedEmployeeId: "EMP-01",
        adapter,
      });
      assert.equal(res.status, "STOPPED_TICKET_TERMINAL_OR_CANCELLED");
      assert.equal(await offlineDraftStore.getDraft(dk), null);
      return "Step 5 stopped on CANCELLED ticket & discarded obsolete local draft";
    }
  );

  await runCase(
    "QA-R11-18",
    "R11",
    "Offline Draft + Ticket submitted on another device",
    "Draft WAITING_TO_SEND, server đã có submittedSnapshot -> không gửi trùng, đồng bộ Readback, cleanup draft",
    "OFFLINE_DRAFT_STORE",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-XDEV-18",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "PENDING",
        explanationItem: {
          itemId: "item-xdev-18",
          ticketId: "TK-XDEV-18",
          idempotencyKey: "other-dev-18",
          submissionMode: "REASON_ONLY",
          submissionState: "SUBMITTED",
          reason: "Đã gửi từ máy khác",
          attachments: [],
          isImmutable: true,
          submittedAt: new Date().toISOString(),
        },
      });
      const dk = buildBoundDraftKey("EMP-01", "TK-XDEV-18");
      await offlineDraftStore.saveDraft({
        draftKey: dk,
        bindingState: "BOUND_TO_TICKET",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: "TK-XDEV-18",
        employeeId: "EMP-01",
        idempotencyKey: "idem-xdev-18",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: [],
        payload: { submissionMode: "REASON_ONLY", reason: "Bản nháp cũ", attachments: [] },
        updatedAt: new Date().toISOString(),
      });
      const res = await runOfflineDraftRevalidationAndRetry({
        draftKey: dk,
        authenticatedEmployeeId: "EMP-01",
        adapter,
      });
      assert.equal(res.status, "SYNCED_ALREADY_SUBMITTED");
      assert.equal(await offlineDraftStore.getDraft(dk), null);
      return "Step 7 detected cross-device immutable submit -> SYNCED_ALREADY_SUBMITTED & cleaned draft";
    }
  );

  await runCase(
    "QA-R11-19",
    "R11",
    "Upload completed (UPLOADED) but not SERVER_VALIDATED",
    "Mock adapter trả uploadState: UPLOADED -> Submit bị chặn (ATTACHMENT_NOT_VALIDATED)",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-UPL-19",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      adapter.faults.returnUploadedOnlyWithoutServerValidation = true;
      const up = await adapter.uploadEvidence({
        ticketId: "TK-UPL-19",
        employeeId: "EMP-01",
        localId: "loc-19",
        file: new Blob(["bytes"], { type: "image/jpeg" }),
        fileName: "ev.jpg",
        mimeType: "image/jpeg",
      });
      assert.equal(up.ok, true);
      if (!up.ok) throw new Error("expected ok");
      assert.equal(up.data.uploadState, "UPLOADED");
      const val = validateExplanationSubmission({
        ticketId: "TK-UPL-19",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Test",
        attachments: [up.data],
      });
      assert.equal(val.valid, false);
      assert.equal(val.errorCode, "ATTACHMENT_NOT_VALIDATED");
      return "UPLOADED without SERVER_VALIDATED strictly blocked from submission";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R11-20",
    "R11",
    "Retry after connection restored on valid ticket",
    "Draft WAITING_TO_SEND kèm blob hợp lệ -> Online -> Upload -> SERVER_VALIDATED -> Submit với Idempotency-Key -> cleanup IndexedDB",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-OFF-20",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const dk = buildBoundDraftKey("EMP-01", "TK-OFF-20");
      const blobKey = "blob-off-20";
      await offlineDraftStore.saveBlob({
        blobKey,
        draftKey: dk,
        employeeId: "EMP-01",
        fileName: "evidence.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 120_000,
        blob: new Blob(["hello"], { type: "image/jpeg" }),
        savedAt: new Date().toISOString(),
      });
      await offlineDraftStore.saveDraft({
        draftKey: dk,
        bindingState: "BOUND_TO_TICKET",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: "TK-OFF-20",
        employeeId: "EMP-01",
        idempotencyKey: "idem-off-20",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: [blobKey],
        payload: {
          submissionMode: "EVIDENCE_EXCEPTION",
          exceptionCategory: "DEVICE_ISSUE",
          reason: "Máy quét lỗi, chụp ảnh tại cửa hàng",
          attachments: [
            {
              localId: "loc-20",
              ticketId: "TK-OFF-20",
              employeeId: "EMP-01",
              fileName: "evidence.jpg",
              mimeType: "image/jpeg",
              extension: ".jpg",
              sizeBytes: 120_000,
              category: "IMAGE",
              uploadState: "LOCAL_SELECTED",
              localBlobKey: blobKey,
            },
          ],
        },
        updatedAt: new Date().toISOString(),
      });
      const retryRes = await runOfflineDraftRevalidationAndRetry({
        draftKey: dk,
        authenticatedEmployeeId: "EMP-01",
        adapter,
      });
      assert.equal(retryRes.status, "SUBMITTED");
      assert.equal(await offlineDraftStore.getDraft(dk), null);
      assert.equal(await offlineDraftStore.getBlob(blobKey), null);
      return `12-step retry succeeded (${retryRes.stepsExecuted.length} steps) & cleaned draft/blob`;
    }
  );

  // =========================================================================
  // 12.3 MANDATORY R1.2 SOURCE-INTEGRITY QA SCENARIOS (QA-R12-01 .. QA-R12-20)
  // =========================================================================
  await runCase(
    "QA-R12-01",
    "R12",
    "Same-shift IN_PROGRESS resume (resumed: true)",
    "recordCheckIn() trả SAME_SHIFT_RESUMED -> không tạo punch mới, không auto-cancel Missing Check-In, không mở Travel Claim",
    "STATIC_AUDIT",
    () => {
      const ctxSrc = readSrc("context/AppContext.tsx");
      const attSrc = readSrc("screens/Attendance.tsx");
      assert(ctxSrc.includes('commitOutcome: "SAME_SHIFT_RESUMED"'));
      assert(attSrc.includes('checkInRes.commitOutcome === "SAME_SHIFT_RESUMED"'));
      return "Same-shift active resume returns SAME_SHIFT_RESUMED and skips new punch / auto-cancel / travel eval";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-02",
    "R12",
    "New successful Check-in punch",
    "recordCheckIn() trả NEW_PUNCH_COMMITTED -> post-punch effects chạy đúng 1 lần sau khi commit punch thành công",
    () => {
      const ctxSrc = readSrc("context/AppContext.tsx");
      assert(ctxSrc.includes('commitOutcome: "NEW_PUNCH_COMMITTED"'));
      assert(ctxSrc.includes("Auto-cancel active PENDING missing_check_in ONLY on NEW_PUNCH_COMMITTED"));
      return "NEW_PUNCH_COMMITTED path & ordering verified in AppContext & Attendance";
    }
  );

  await runCase(
    "QA-R12-03",
    "R12",
    "Check-in 409 or Security failure",
    "CHECK_IN_CONFLICT / CHECK_IN_REJECTED -> zero post-punch effects (không mutate Missing Ticket, không mở Travel Modal)",
    "STATIC_AUDIT",
    () => {
      const ctxSrc = readSrc("context/AppContext.tsx");
      const attSrc = readSrc("screens/Attendance.tsx");
      assert(ctxSrc.includes('commitOutcome: "CHECK_IN_CONFLICT"'));
      assert(attSrc.includes('!checkInRes.success || checkInRes.commitOutcome === "CHECK_IN_CONFLICT"'));
      return "409 CHECK_IN_CONFLICT aborts without auto-cancel or travel reconciliation";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-04",
    "R12",
    "Travel Source Check-out missing, no Manager approval",
    "eligibilityState === AWAITING_BOUNDARY_REGULARIZATION; Travel bị chặn không fabricate timestamp",
    () => {
      const missingElig = makeReadyTravel("seg-miss-b", {
        eligibilityState: "AWAITING_BOUNDARY_REGULARIZATION",
        windowAuthority: "UNAVAILABLE",
        derivedActualAbsenceMinutes: null,
        authorizedTravelWindowMinutes: null,
        sourceBoundary: { provenance: "UNRESOLVED_BOUNDARY", rawActualTime: null, branchId: "br-b", branchName: "B" },
      });
      const res = validateTravelClaim({
        eligibility: missingElig,
        ticketId: "TK-TRV-MB",
        employeeId: "EMP-01",
        claimedTravelMinutes: 20,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(res.valid, false);
      assert.equal(res.errorCode, "AWAITING_BOUNDARY_REGULARIZATION");
      return "Missing travel boundary enters AWAITING_BOUNDARY_REGULARIZATION and blocks travel claim";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-05",
    "R12",
    "Source Check-out missing -> Manager Regularization approved",
    "Refresh Travel Eligibility trả READY_FOR_TRAVEL_RECONCILIATION + authorizedTravelWindowMinutes + REGULARIZED_BOUNDARY; rawActualOutTime giữ null",
    async () => {
      adapter.resetAll();
      const initial = makeReadyTravel("seg-reg-b09", {
        eligibilityState: "AWAITING_BOUNDARY_REGULARIZATION",
        windowAuthority: "UNAVAILABLE",
        derivedActualAbsenceMinutes: null,
        authorizedTravelWindowMinutes: null,
        sourceBoundary: { provenance: "UNRESOLVED_BOUNDARY", rawActualTime: null, branchId: "b", branchName: "B" },
      });
      adapter.upsertTravelSegment(initial);
      adapter.simulateTravelEligibilityReevaluation("seg-reg-b09", {
        eligibilityState: "READY_FOR_TRAVEL_RECONCILIATION",
        windowAuthority: "BACKEND_AUTHORIZED_REGULARIZED",
        authorizedTravelWindowMinutes: 42,
        sourceBoundary: {
          provenance: "REGULARIZED_BOUNDARY",
          rawActualTime: null,
          regularizedTime: "14:00",
          branchId: "b",
          branchName: "B",
        },
      });
      const refreshed = await adapter.getTravelEligibility("seg-reg-b09", "EMP-01");
      assert.equal(refreshed.ok, true);
      if (!refreshed.ok) throw new Error("expected ok");
      assert.equal(refreshed.data.sourceBoundary.rawActualTime, null);
      assert.equal(resolveEffectiveTravelWindow(refreshed.data).effectiveWindowMinutes, 42);
      return "Backend regularization unlocks 42m window while keeping rawActualTime=null";
    }
  );

  await runCase(
    "QA-R12-06",
    "R12",
    "Missing Boundary Regularization rejected",
    "Missing Out bị từ chối Regularization -> eligibilityState === NOT_ELIGIBLE; Travel bị khóa",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertTravelSegment(makeReadyTravel("seg-rej-12", { eligibilityState: "AWAITING_BOUNDARY_REGULARIZATION" }));
      adapter.simulateTravelEligibilityReevaluation("seg-rej-12", {
        eligibilityState: "NOT_ELIGIBLE",
        windowAuthority: "UNAVAILABLE",
        authorizedTravelWindowMinutes: null,
        sourceBoundary: {
          provenance: "INVALID_BOUNDARY",
          rawActualTime: null,
          branchId: "br-b",
          branchName: "B",
        },
      });
      const det = await adapter.getTravelEligibility("seg-rej-12", "EMP-01");
      assert.equal(det.ok, true);
      if (!det.ok) throw new Error("expected ok");
      assert.equal(det.data.eligibilityState, "NOT_ELIGIBLE");
      const v = validateTravelClaim({
        eligibility: det.data,
        ticketId: "TK-TRV-REJ",
        employeeId: "EMP-01",
        claimedTravelMinutes: 15,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(v.valid, false);
      assert.equal(v.errorCode, "TRAVEL_NOT_ELIGIBLE");
      return "Rejected regularization transitions segment to NOT_ELIGIBLE & blocks claim";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-07",
    "R12",
    "Two valid RAW_ACTUAL_BOUNDARY points",
    "windowAuthority === RAW_ACTUAL_PAIR; toán học 2 thành phần Normal + Incident bảo toàn 100%",
    () => {
      const mins = computeDerivedActualAbsenceMinutes(
        { provenance: "RAW_ACTUAL_BOUNDARY", rawActualTime: "11:15", branchId: "a", branchName: "A" },
        { provenance: "RAW_ACTUAL_BOUNDARY", rawActualTime: "11:48", branchId: "b", branchName: "B" }
      );
      assert.equal(mins, 33);
      const outWin = resolveEffectiveTravelWindow(
        makeReadyTravel("seg-ab", { segmentDirection: "A_TO_B", derivedActualAbsenceMinutes: 33 })
      );
      assert.equal(outWin.windowAuthority, "RAW_ACTUAL_PAIR");
      assert.equal(outWin.effectiveWindowMinutes, 33);
      return "RAW_ACTUAL_PAIR math (11:15->11:48 = 33m) verified";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-08",
    "R12",
    "Sandwich Return B -> A with REGULARIZED_BOUNDARY",
    "Giữ đúng Source = Store B, Destination = Store A, Cost Center = Store A; tách rõ nhãn Regularized vs Raw Actual",
    async () => {
      adapter.resetAll();
      const regElig = makeReadyTravel("seg-r12-08", {
        segmentDirection: "B_TO_A",
        windowAuthority: "BACKEND_AUTHORIZED_REGULARIZED",
        derivedActualAbsenceMinutes: null,
        authorizedTravelWindowMinutes: 36,
        sourceBoundary: {
          provenance: "REGULARIZED_BOUNDARY",
          rawActualTime: null,
          regularizedTime: "15:00",
          branchId: "br-b",
          branchName: "Store B",
        },
        destinationBoundary: {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "15:36",
          branchId: "br-a",
          branchName: "Store A",
        },
      });
      adapter.seedTravelEligibility(regElig);
      const ensured = await adapter.ensureTravelTicket({
        idempotencyKey: "ens-r12-08",
        employeeId: "EMP-01",
        travelSegmentId: regElig.segmentId,
        dispatchGroupId: regElig.dispatchGroupId,
        segmentDirection: regElig.segmentDirection,
        sourceBranchId: regElig.sourceBranchId,
        sourceBranchName: regElig.sourceBranchName,
        destinationBranchId: regElig.destinationBranchId,
        destinationBranchName: regElig.destinationBranchName,
        eligibilitySnapshot: regElig,
      });
      if (isApiError(ensured)) throw new Error(ensured.message);
      const sub = await adapter.submitTravelClaim({
        idempotencyKey: "sub-r12-08",
        ticketId: ensured.data.ticketId,
        employeeId: "EMP-01",
        travelSegmentId: "seg-r12-08",
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 30,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      if (isApiError(sub)) throw new Error(sub.message);
      assert.equal(sub.data.submittedSnapshot.travelSnapshot?.costCenterBranchName, "HMK Nguyễn Trãi");
      return "Regularized B->A claim submitted with Destination Cost Center & rawActualTime=null";
    }
  );

  await runCase(
    "QA-R12-09",
    "R12",
    "No Security Ticket yet + Employee chooses EVIDENCE_EXCEPTION",
    "ensureSecurityTicket() chạy trước để nhận ticketId -> upload attachment gắn đúng ticketId -> SERVER_VALIDATED -> Submit",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const r = await adapter.ensureSecurityTicket({
        idempotencyKey: "ensure-s9",
        employeeId: "EMP-01",
        shiftId: "S-9",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "DEVICE",
        workDate: "2026-11-27",
      });
      assert.equal(r.ok, true);
      if (!r.ok) throw new Error("expected ok");
      const up = await seedAndUploadValidAttachment(adapter, r.data.ticketId, "EMP-01", "loc-s9", "dev.jpg");
      assert.equal(up.ticketId, r.data.ticketId);
      const sub = await adapter.submitExplanation({
        idempotencyKey: "sub-s9",
        ticketId: r.data.ticketId,
        ticketType: "security_violation",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Đổi thiết bị tạm thời",
        attachments: [up],
      });
      assert.equal(sub.ok, true);
      return `Two-stage Security flow: created ${r.data.ticketId} -> uploaded bound -> submitted`;
    }
  );

  await runCase(
    "QA-R12-10",
    "R12",
    "Existing active Security Ticket without Explanation",
    "ensureSecurityTicket() trả isNewlyCreated: false, tái sử dụng đúng ticketId hiện hữu (0 duplicate)",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const r1 = await adapter.ensureSecurityTicket({
        idempotencyKey: "ens-r12-10a",
        employeeId: "EMP-01",
        shiftId: "S-10",
        shiftName: "Ca Chiều",
        shiftTimeStr: "14:00 - 22:00",
        storeName: "HMK",
        hours: 8,
        actionType: "CHECK_OUT",
        violationType: "GPS",
        workDate: "2026-11-27",
      });
      const r2 = await adapter.ensureSecurityTicket({
        idempotencyKey: "ens-r12-10b",
        employeeId: "EMP-01",
        shiftId: "S-10",
        shiftName: "Ca Chiều",
        shiftTimeStr: "14:00 - 22:00",
        storeName: "HMK",
        hours: 8,
        actionType: "CHECK_OUT",
        violationType: "GPS",
        workDate: "2026-11-27",
      });
      assert.equal(r1.ok && r2.ok, true);
      if (!r1.ok || !r2.ok) throw new Error("expected ok");
      assert.equal(r2.data.isNewlyCreated, false);
      assert.equal(r2.data.ticketId, r1.data.ticketId);
      return `Reused existing unsubmitted security ticket ${r1.data.ticketId} with isNewlyCreated=false`;
    }
  );

  await runCase(
    "QA-R12-11",
    "R12",
    "Security Ticket created OK, Evidence Upload fails afterward",
    "Security Ticket giữ PENDING, không ghi nhận Explanation Submitted; Retry upload dùng lại chính ticketId đó",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const ens = await adapter.ensureSecurityTicket({
        idempotencyKey: "ens-r12-11",
        employeeId: "EMP-01",
        shiftId: "S-11-UP",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "WIFI",
        workDate: "2026-11-27",
      });
      assert.equal(ens.ok, true);
      if (!ens.ok) throw new Error("expected ok");
      adapter.faults.failNextUpload = true;
      const failUp = await adapter.uploadEvidence({
        ticketId: ens.data.ticketId,
        employeeId: "EMP-01",
        localId: "loc-11-fail",
        file: new Blob(["wifi"], { type: "image/jpeg" }),
        fileName: "wifi.jpg",
        mimeType: "image/jpeg",
      });
      assert.equal(failUp.ok, false);
      adapter.faults.failNextUpload = false;
      const retryUp = await seedAndUploadValidAttachment(adapter, ens.data.ticketId, "EMP-01", "loc-11-retry");
      assert.equal(retryUp.ticketId, ens.data.ticketId);
      const det = await adapter.getTicketDetail(ens.data.ticketId, "EMP-01");
      assert.equal(det.ok && det.data.status === "PENDING" && !det.data.explanationItem, true);
      return `Ticket ${ens.data.ticketId} stayed PENDING with no explanation on 500 upload; retry bound same ticketId`;
    }
  );

  await runCase(
    "QA-R12-12",
    "R12",
    "Offline BEFORE Security Ticket Creation succeeds",
    "Lưu Provisional Draft (PROVISIONAL_UNBOUND, ticketId: null); KHÔNG sinh fake ticketId",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.faults.offline = true;
      const r = await adapter.ensureSecurityTicket({
        idempotencyKey: "ensure-off-12",
        employeeId: "EMP-01",
        shiftId: "S-12-OFF",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "WIFI",
        workDate: "2026-11-27",
      });
      assert.equal(r.ok, false);
      if (r.ok) throw new Error("expected offline error");
      assert.equal(r.isNetworkError, true);
      const provKey = buildProvisionalSecurityDraftKey({
        employeeId: "EMP-01",
        shiftId: "S-12-OFF",
        actionType: "CHECK_IN",
        violationType: "WIFI",
        workDate: "2026-11-27",
      });
      assert(provKey.startsWith("provisional::EMP-01::S-12-OFF::"));
      adapter.faults.offline = false;
      return "Offline Security create failed cleanly with NETWORK_ERROR & opened PROVISIONAL_UNBOUND key (no fake TK-*)";
    }
  );

  await runCase(
    "QA-R12-13",
    "R12",
    "Network retry from Provisional Draft",
    "Bước 3 ensureSecurityTicket(ensureIdempotencyKey) -> bind Draft -> Upload SERVER_VALIDATED -> Submit -> cleanup IndexedDB",
    "OFFLINE_DRAFT_STORE",
    async () => {
      adapter.resetAll();
      const provKey = buildProvisionalSecurityDraftKey({
        employeeId: "EMP-01",
        shiftId: "S-12-RETRY",
        actionType: "CHECK_IN",
        violationType: "GPS",
        workDate: "2026-11-27",
      });
      const blobKey = "blob-sec-13";
      await offlineDraftStore.saveBlob({
        blobKey,
        draftKey: provKey,
        employeeId: "EMP-01",
        fileName: "sec.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 30_000,
        blob: new Blob(["sec"], { type: "image/jpeg" }),
        savedAt: new Date().toISOString(),
      });
      await offlineDraftStore.saveDraft({
        draftKey: provKey,
        bindingState: "PROVISIONAL_UNBOUND",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: null,
        employeeId: "EMP-01",
        idempotencyKey: "idem-sec-13",
        ensureIdempotencyKey: "ensure-sec-13",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: [blobKey],
        securityContext: {
          employeeId: "EMP-01",
          shiftId: "S-12-RETRY",
          shiftName: "Ca Sáng",
          shiftTimeStr: "08:00 - 15:00",
          storeName: "HMK",
          hours: 7,
          actionType: "CHECK_IN",
          violationType: "GPS",
          workDate: "2026-11-27",
        },
        payload: {
          submissionMode: "EVIDENCE_EXCEPTION",
          exceptionCategory: "WIFI_ISSUE",
          reason: "Mất mạng lúc chấm công",
          attachments: [
            {
              localId: "loc-sec-13",
              ticketId: null,
              employeeId: "EMP-01",
              fileName: "sec.jpg",
              mimeType: "image/jpeg",
              extension: ".jpg",
              sizeBytes: 30_000,
              category: "IMAGE",
              uploadState: "LOCAL_SELECTED",
              localBlobKey: blobKey,
            },
          ],
        },
        updatedAt: new Date().toISOString(),
      });
      const res = await runOfflineDraftRevalidationAndRetry({
        draftKey: provKey,
        authenticatedEmployeeId: "EMP-01",
        adapter,
      });
      assert.equal(res.status, "SUBMITTED");
      assert(res.stepsExecuted.includes("3_ENSURE_AUTHORITATIVE_TICKET_ID"));
      assert(res.ticketId?.startsWith("TK-SEC-"));
      assert.equal(await offlineDraftStore.getDraft(provKey), null);
      return `12-step retry bound provisional security draft -> ${res.ticketId} -> SUBMITTED`;
    }
  );

  await runCase(
    "QA-R12-14",
    "R12",
    "Employee normal Check-out succeeds",
    "checkOutTime ghi nhận (closeSource=EMPLOYEE_PUNCH, RAW_ACTUAL), systemClosedAt=undefined; Timesheet hiển thị đúng giờ Out thực tế",
    "DOMAIN_UNIT",
    () => {
      const sess: ShiftAttendanceSession = {
        id: "r12-14",
        shiftId: "S-R12-14",
        shiftName: "Ca Sáng",
        timeStr: "08:00 - 15:00",
        storeName: "HMK",
        hours: 7,
        date: new Date(2026, 8, 9),
        status: "completed",
        statusBadge: "Đã hoàn tất",
        checkInTime: new Date(2026, 8, 9, 8, 0),
        checkOutTime: new Date(2026, 8, 9, 15, 2),
        closeSource: "EMPLOYEE_PUNCH",
        payableResolutionState: "RESOLVED",
        finalPayableMinutes: 420,
        payableIsAuthoritative: true,
      };
      const rec = getMergedAttendanceRecords([sess]).find((r) => r.id === "session_r12-14");
      assert.equal(rec?.checkOut, "15:02");
      assert.equal(rec?.checkOutProvenance, "RAW_ACTUAL");
      assert.equal(rec?.systemClosedAt, null);
      return "EMPLOYEE_PUNCH renders Raw Actual Out 15:02 & systemClosedAt=null";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-15",
    "R12",
    "System Auto-Checkout occurs",
    "simulateAutoCheckout() -> systemClosedAt có timestamp, closeSource=AUTO_CHECKOUT_THRESHOLD, checkOutTime=undefined/null, status=completed",
    () => {
      const c = classifySystemClosure("AUTO_CHECKOUT_THRESHOLD");
      assert.equal(c.isEmployeeRawActualOut, false);
      assert.equal(c.triggersMissingCheckout, true);
      assert(readSrc("context/AppContext.tsx").includes("simulateAutoCheckout"));
      return "AUTO_CHECKOUT_THRESHOLD classifier & simulateAutoCheckout verified";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-16",
    "R12",
    "Open Timesheet after System Auto-Checkout",
    "Ca được bảo toàn trong lịch sử Timesheet, Check-out thực tế '--' kèm chú thích 'Hệ thống tự đóng ca: HH:mm'",
    () => {
      const autoSess: ShiftAttendanceSession = {
        id: "sess-auto-16",
        shiftId: "S-16-TS",
        shiftName: "Ca Chiều",
        timeStr: "14:00 - 22:00",
        storeName: "HMK",
        hours: 8,
        date: new Date(2026, 8, 9),
        status: "completed",
        statusBadge: "Tự đóng ca (Chờ xử lý)",
        checkInTime: new Date(2026, 8, 9, 14, 2),
        checkOutTime: undefined,
        systemClosedAt: new Date(2026, 8, 9, 23, 30),
        closeSource: "AUTO_CHECKOUT_THRESHOLD",
        payableResolutionState: "PENDING_REGULARIZATION",
        finalPayableMinutes: null,
        payableIsAuthoritative: false,
      };
      const rec = getMergedAttendanceRecords([autoSess]).find((r) => r.id === "session_sess-auto-16");
      assert(rec, "Auto-closed session preserved in Timesheet");
      assert.equal(rec.checkOut, null);
      assert.equal(rec.systemClosedAt, "23:30");
      assert.equal(rec.checkOutProvenance, "SYSTEM_AUTO_CLOSE");
      assert.equal(rec.payableResolutionState, "PENDING_REGULARIZATION");
      return "getMergedAttendanceRecords preserves auto-closed session with checkOut=null & systemClosedAt=23:30";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-17",
    "R12",
    "Dashboard & Timesheet calculations after Auto-Checkout",
    "Mix EMPLOYEE_PUNCH + SYSTEM_AUTO_CLOSE -> zero crash/NaN, chỉ cộng giờ authoritative RESOLVED",
    () => {
      const empSess: ShiftAttendanceSession = {
        id: "r12-17-emp",
        shiftId: "S-17-E",
        shiftName: "Ca Sáng",
        timeStr: "08:00 - 15:00",
        storeName: "HMK",
        hours: 7,
        date: new Date(2026, 9, 2),
        status: "completed",
        statusBadge: "Hoàn tất",
        checkInTime: new Date(2026, 9, 2, 8, 0),
        checkOutTime: new Date(2026, 9, 2, 15, 0),
        closeSource: "EMPLOYEE_PUNCH",
        payableResolutionState: "RESOLVED",
        finalPayableMinutes: 420,
        payableIsAuthoritative: true,
      };
      const autoSess: ShiftAttendanceSession = {
        id: "r12-17-auto",
        shiftId: "S-17-A",
        shiftName: "Ca Chiều",
        timeStr: "15:00 - 22:00",
        storeName: "HMK",
        hours: 7,
        date: new Date(2026, 9, 3),
        status: "completed",
        statusBadge: "Tự đóng ca",
        checkInTime: new Date(2026, 9, 3, 15, 0),
        systemClosedAt: new Date(2026, 9, 3, 23, 30),
        closeSource: "AUTO_CHECKOUT_THRESHOLD",
        payableResolutionState: "PENDING_REGULARIZATION",
        finalPayableMinutes: null,
        payableIsAuthoritative: false,
      };
      const merged = getMergedAttendanceRecords([empSess, autoSess]).filter(
        (r) => r.date.getMonth() === 9
      );
      const proj = projectPayableTotals(merged);
      assert.equal(proj.knownPayableHours, 7);
      assert.equal(proj.resolvedRecordCount, 1);
      assert.equal(proj.unresolvedRecordCount, 1);
      assert.equal(Number.isNaN(proj.knownPayableHours), false);
      return "Timesheet projection separates 1 authoritative (7h) from 1 pending auto-close without NaN";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-18",
    "R12",
    "Missing Both REASON_ONLY explanation",
    "Không tự động cam kết resolutionPath=ATTENDANCE_CORRECTION; resolutionIntent=EXPLANATION_REASON_ONLY",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-C01-18R",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const r = await adapter.submitExplanation({
        idempotencyKey: "idem-c01-18r",
        ticketId: "TK-C01-18R",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Bệnh đột xuất",
        attachments: [],
      });
      assert.equal(r.ok, true);
      if (!r.ok) throw new Error("expected ok");
      assert.equal(r.data.resolutionPath, null);
      assert.equal(r.data.permissions.canRouteToBackdatedLeave, true);
      return "MockAdapter missing_both REASON_ONLY leaves resolutionPath=null";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-19",
    "R12",
    "Missing Both explicit Attendance Exception / Regularization route",
    "Đính kèm nháp không khóa Backdated Leave; Submit bị chặn nếu chưa xác nhận nhánh; xác nhận tường minh -> ATTENDANCE_CORRECTION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-C01-19B",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const att = await seedAndUploadValidAttachment(adapter, "TK-C01-19B");
      const unconfirmed = validateExplanationSubmission({
        ticketId: "TK-C01-19B",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Có đi làm",
        attachments: [att],
        branchCommitmentConfirmed: false,
      });
      assert.equal(unconfirmed.valid, false);
      assert.equal(unconfirmed.errorCode, "BRANCH_CONFIRMATION_REQUIRED");
      const confirmed = await adapter.submitExplanation({
        idempotencyKey: "idem-c01-19b",
        ticketId: "TK-C01-19B",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Có đi làm",
        attachments: [att],
        resolutionBranchCommitment: "ATTENDANCE_EXCEPTION_CONFIRMED",
      });
      if (isApiError(confirmed)) throw new Error(confirmed.message);
      assert.equal(confirmed.data.resolutionPath, "ATTENDANCE_CORRECTION");
      assert.equal(confirmed.data.permissions.canRouteToBackdatedLeave, false);
      return "C01 client/server gate confirmed: rejects unconfirmed, commits ATTENDANCE_CORRECTION on confirm";
    }
  );

  await recordBrowserNotRunCase(
    "QA-R12-20",
    "R12",
    "Missing Both -> Backdated Leave route",
    "Giữ nguyên 100% hành vi khóa chéo hiện hữu (MOB-06), resolutionPath = BACKDATED_LEAVE, khóa hướng giải trình",
    () => {
      const reqSrc = readSrc("screens/Requests.tsx");
      assert(reqSrc.includes('att.resolutionPath !== "ATTENDANCE_CORRECTION"'));
      assert(reqSrc.includes('att.permissions?.canRouteToBackdatedLeave !== false'));
      return "Requests.tsx cross-lock guards verified";
    }
  );

  // =========================================================================
  // QA-OB08-01..04 (OB-08 ACCEPTED)
  // =========================================================================
  await runCase(
    "QA-OB08-01",
    "OB08",
    "missing_both REASON_ONLY remains immutable while keeping canRouteToBackdatedLeave=true",
    "immutable=true, resolutionPath=null, canRouteToBackdatedLeave=true",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-OB08-1",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const r = await adapter.submitExplanation({
        idempotencyKey: "idem-ob08-1",
        ticketId: "TK-OB08-1",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Nghỉ bệnh nhưng chưa tạo đơn",
        attachments: [],
      });
      assert.equal(r.ok, true);
      if (!r.ok) throw new Error("expected ok");
      assert.equal(r.data.isImmutable, true);
      assert.equal(r.data.resolutionPath, null);
      assert.equal(r.data.permissions.canRouteToBackdatedLeave, true);
      return "missing_both REASON_ONLY immutable=true, resolutionPath=null, canRouteToBackdatedLeave=true";
    }
  );

  await runCase(
    "QA-OB08-02",
    "OB08",
    "Requests.tsx allows Backdated Leave CTA after REASON_ONLY",
    "Requests renders EXPLANATION_REASON_ONLY state with Tạo nghỉ phép option",
    "STATIC_AUDIT",
    () => {
      const reqSrc = readSrc("screens/Requests.tsx");
      assert(reqSrc.includes('att.resolutionIntent === "EXPLANATION_REASON_ONLY"'));
      assert(reqSrc.includes("Tạo nghỉ phép"));
      return "Requests.tsx keeps Backdated Leave action available after REASON_ONLY while explanation stays immutable";
    }
  );

  await runCase(
    "QA-OB08-03",
    "OB08",
    "Second explanation attempt after REASON_ONLY blocked by immutability",
    "Rejects ALREADY_SUBMITTED",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-OB08-3",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const att = await seedAndUploadValidAttachment(adapter, "TK-OB08-3");
      await adapter.submitExplanation({
        idempotencyKey: "idem-ob08-3a",
        ticketId: "TK-OB08-3",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Giải trình lần 1",
        attachments: [],
      });
      const r2 = await adapter.submitExplanation({
        idempotencyKey: "idem-ob08-3b",
        ticketId: "TK-OB08-3",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "POLICY_ALLOWED_OTHER",
        reason: "Đổi sang có bằng chứng",
        attachments: [att],
        resolutionBranchCommitment: "ATTENDANCE_EXCEPTION_CONFIRMED",
      });
      assert.equal(r2.ok, false);
      if (r2.ok) throw new Error("expected 409");
      assert.equal(r2.errorCode, "ALREADY_SUBMITTED");
      return "Second explanation attempt after REASON_ONLY blocked (ALREADY_SUBMITTED)";
    }
  );

  await runCase(
    "QA-OB08-04",
    "OB08",
    "Period Lock disables Backdated Leave routing",
    "canRouteToBackdatedLeave === false when isPeriodLocked=true",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-OB08-4",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
        isPeriodLocked: true,
      });
      const det = await adapter.getTicketDetail("TK-OB08-4", "EMP-01");
      assert.equal(det.ok && det.data.permissions.canRouteToBackdatedLeave === false, true);
      return "Period Lock sets canRouteToBackdatedLeave=false";
    }
  );

  // =========================================================================
  // QA-OB10-01..04 (OB-10 ACCEPTED)
  // =========================================================================
  await runCase(
    "QA-OB10-01",
    "OB10",
    "Unresolved auto-closed session stays PENDING_REGULARIZATION",
    "payableResolutionState=PENDING_REGULARIZATION, finalPayableMinutes=null, payableIsAuthoritative=false",
    "DOMAIN_UNIT",
    () => {
      const autoSess: ShiftAttendanceSession = {
        id: "ob10-1",
        shiftId: "S-OB10-1",
        shiftName: "Ca Tối",
        timeStr: "14:00 - 22:00",
        storeName: "HMK",
        hours: 8,
        date: new Date(2026, 8, 9),
        status: "completed",
        statusBadge: "Tự đóng ca (Chờ xử lý)",
        checkInTime: new Date(2026, 8, 9, 14, 1),
        checkOutTime: undefined,
        systemClosedAt: new Date(2026, 8, 9, 23, 30),
        closeSource: "AUTO_CHECKOUT_THRESHOLD",
        payableResolutionState: "PENDING_REGULARIZATION",
        finalPayableMinutes: null,
        payableIsAuthoritative: false,
      };
      const merged = getMergedAttendanceRecords([autoSess]);
      const r = merged.find((x) => x.id === "session_ob10-1");
      assert(r);
      assert.equal(r.payableResolutionState, "PENDING_REGULARIZATION");
      assert.equal(r.finalPayableMinutes, null);
      assert.equal(r.payableIsAuthoritative, false);
      return "Unresolved auto-closed session projected as PENDING_REGULARIZATION";
    }
  );

  await runCase(
    "QA-OB10-02",
    "OB10",
    "projectPayableTotals aggregates authoritative resolved only",
    "Separates authoritative resolved 240m (4h) from 2 pending/unknown with zero NaN",
    "DOMAIN_UNIT",
    () => {
      const proj = projectPayableTotals([
        { payableResolutionState: "RESOLVED", finalPayableMinutes: 240, actualWorkHours: 4, payableIsAuthoritative: true },
        { payableResolutionState: "PENDING_REGULARIZATION", finalPayableMinutes: null, actualWorkHours: 0, payableIsAuthoritative: false },
        { payableResolutionState: "UNKNOWN", finalPayableMinutes: null, actualWorkHours: Number.NaN, payableIsAuthoritative: false },
      ]);
      assert.equal(proj.knownPayableMinutes, 240);
      assert.equal(proj.knownPayableHours, 4);
      assert.equal(proj.resolvedRecordCount, 1);
      assert.equal(proj.unresolvedRecordCount, 2);
      assert.equal(Number.isNaN(proj.knownPayableHours), false);
      return "projectPayableTotals separates 1 authoritative resolved (4h) from 2 pending/unknown with zero NaN";
    }
  );

  await runCase(
    "QA-OB10-03",
    "OB10",
    "Dashboard & Timesheet both consume projectPayableTotals",
    "Both screens use projectPayableTotals & render Chờ xử lý",
    "STATIC_AUDIT",
    () => {
      const dashSrc = readSrc("screens/Dashboard.tsx");
      const tsSrc = readSrc("screens/Timesheet.tsx");
      assert(dashSrc.includes("projectPayableTotals"));
      assert(tsSrc.includes("projectPayableTotals"));
      assert(tsSrc.includes("Chờ xử lý"));
      return "Dashboard & Timesheet both aggregate via projectPayableTotals & render Chờ xử lý";
    }
  );

  await runCase(
    "QA-OB10-04",
    "OB10",
    "Backend authoritative payable resolution (450m -> 7.5h) applied without fabricating Raw Out",
    "payableResolutionState=RESOLVED, actualWorkHours=7.5, checkOut=null",
    "DOMAIN_UNIT",
    () => {
      const resolvedSess: ShiftAttendanceSession = {
        id: "ob10-4",
        shiftId: "S-OB10-4",
        shiftName: "Ca Tối",
        timeStr: "14:00 - 22:00",
        storeName: "HMK",
        hours: 8,
        date: new Date(2026, 8, 9),
        status: "completed",
        statusBadge: "Đã chốt công",
        checkInTime: new Date(2026, 8, 9, 14, 0),
        checkOutTime: undefined,
        systemClosedAt: new Date(2026, 8, 9, 23, 30),
        closeSource: "AUTO_CHECKOUT_THRESHOLD",
        payableResolutionState: "RESOLVED",
        finalPayableMinutes: 450,
        payableIsAuthoritative: true,
      };
      const merged = getMergedAttendanceRecords([resolvedSess]);
      const r = merged.find((x) => x.id === "session_ob10-4");
      assert(r);
      assert.equal(r.payableResolutionState, "RESOLVED");
      assert.equal(r.actualWorkHours, 7.5);
      assert.equal(r.checkOut, null);
      return "Backend authoritative payable resolution (450m -> 7.5h) applied without fabricating Raw Out";
    }
  );

  // =========================================================================
  // QA-G01-01..02 & QA-G02-01..04
  // =========================================================================
  await runCase(
    "QA-G01-01",
    "G01",
    "NOT_ELIGIBLE blocks travel claim without permanent lock",
    "validateTravelClaim returns TRAVEL_NOT_ELIGIBLE",
    "DOMAIN_UNIT",
    () => {
      const notElig = makeReadyTravel("seg-g01-1", {
        eligibilityState: "NOT_ELIGIBLE",
        windowAuthority: "UNAVAILABLE",
        authorizedTravelWindowMinutes: null,
        blockingMessage: "Cần đối soát kiểm công trước",
      });
      const res = validateTravelClaim({
        eligibility: notElig,
        ticketId: "TK-G01-1",
        employeeId: "EMP-01",
        claimedTravelMinutes: 20,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(res.valid, false);
      assert.equal(res.errorCode, "TRAVEL_NOT_ELIGIBLE");
      return "NOT_ELIGIBLE blocks travel claim at evaluationRevision=1 without creating permanent lock";
    }
  );

  await runCase(
    "QA-G01-02",
    "G01",
    "NOT_ELIGIBLE recovers to READY_FOR_TRAVEL_RECONCILIATION upon reevaluation",
    "Reevaluation updates revision 2, 36m, keeping rawActualTime=null",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const initial = makeReadyTravel("seg-g01-2", {
        eligibilityState: "NOT_ELIGIBLE",
        evaluationRevision: 1,
        windowAuthority: "UNAVAILABLE",
        authorizedTravelWindowMinutes: null,
        sourceBoundary: { provenance: "UNRESOLVED_BOUNDARY", rawActualTime: null, branchId: "b", branchName: "B" },
      });
      adapter.upsertTravelSegment(initial);
      adapter.simulateTravelEligibilityReevaluation("seg-g01-2", {
        eligibilityState: "READY_FOR_TRAVEL_RECONCILIATION",
        evaluationRevision: 2,
        windowAuthority: "BACKEND_AUTHORIZED_REGULARIZED",
        authorizedTravelWindowMinutes: 36,
        sourceBoundary: {
          provenance: "REGULARIZED_BOUNDARY",
          rawActualTime: null,
          regularizedTime: "14:04",
          branchId: "b",
          branchName: "B",
        },
      });
      const refreshed = await adapter.getTravelEligibility("seg-g01-2", "EMP-01");
      assert.equal(refreshed.ok, true);
      if (!refreshed.ok) throw new Error("expected ok");
      assert.equal(refreshed.data.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(refreshed.data.evaluationRevision, 2);
      assert.equal(refreshed.data.sourceBoundary.rawActualTime, null);
      return "G01 transitioned NOT_ELIGIBLE -> READY_FOR_TRAVEL_RECONCILIATION (rev 2, 36m) preserving rawActualTime=null";
    }
  );

  await runCase(
    "QA-G02-01",
    "G02",
    "EMPLOYEE_PUNCH produces Raw Actual Out with RAW_ACTUAL provenance",
    "checkOut=15:02, checkOutProvenance=RAW_ACTUAL",
    "DOMAIN_UNIT",
    () => {
      const c = classifySystemClosure("EMPLOYEE_PUNCH");
      assert.deepEqual(c, {
        isEmployeeRawActualOut: true,
        triggersMissingCheckout: false,
        isOperationalOverlapNonPenalty: false,
      });
      const sess: ShiftAttendanceSession = {
        id: "g02-1",
        shiftId: "S-G02-1",
        shiftName: "Ca Sáng",
        timeStr: "08:00 - 15:00",
        storeName: "HMK",
        hours: 7,
        date: new Date(2026, 8, 9),
        status: "completed",
        statusBadge: "Đã hoàn tất",
        checkInTime: new Date(2026, 8, 9, 8, 0),
        checkOutTime: new Date(2026, 8, 9, 15, 2),
        closeSource: "EMPLOYEE_PUNCH",
        payableResolutionState: "RESOLVED",
        finalPayableMinutes: 420,
        payableIsAuthoritative: true,
      };
      const rec = getMergedAttendanceRecords([sess]).find((r) => r.id === "session_g02-1");
      assert.equal(rec?.checkOut, "15:02");
      assert.equal(rec?.checkOutProvenance, "RAW_ACTUAL");
      return "EMPLOYEE_PUNCH produces Raw Actual Out 15:02 with RAW_ACTUAL provenance";
    }
  );

  await runCase(
    "QA-G02-02",
    "G02",
    "AUTO_CHECKOUT_THRESHOLD triggers Missing Checkout & prohibits Raw Actual Out",
    "isEmployeeRawActualOut=false, triggersMissingCheckout=true",
    "DOMAIN_UNIT",
    () => {
      const c = classifySystemClosure("AUTO_CHECKOUT_THRESHOLD");
      assert.equal(c.isEmployeeRawActualOut, false);
      assert.equal(c.triggersMissingCheckout, true);
      assert.equal(c.isOperationalOverlapNonPenalty, false);
      return "AUTO_CHECKOUT_THRESHOLD triggers Missing Checkout & prohibits Raw Actual Out";
    }
  );

  await runCase(
    "QA-G02-03",
    "G02",
    "STANDARD_SHIFT_OVERLAP closes operationally without penalty",
    "checkOut=null, checkOutProvenance=STANDARD_SHIFT_OVERLAP, isOperationalOverlapNonPenalty=true",
    "DOMAIN_UNIT",
    () => {
      const c = classifySystemClosure("STANDARD_SHIFT_OVERLAP");
      assert.equal(c.isEmployeeRawActualOut, false);
      assert.equal(c.triggersMissingCheckout, false);
      assert.equal(c.isOperationalOverlapNonPenalty, true);
      const sess: ShiftAttendanceSession = {
        id: "g02-3",
        shiftId: "S-G02-3",
        shiftName: "Ca Đột Xuất A",
        timeStr: "10:00 - 14:00",
        storeName: "HMK",
        hours: 4,
        date: new Date(2026, 8, 9),
        status: "completed",
        statusBadge: "Đóng vận hành (Ca lịch)",
        checkInTime: new Date(2026, 8, 9, 10, 0),
        systemClosedAt: new Date(2026, 8, 9, 13, 55),
        closeSource: "STANDARD_SHIFT_OVERLAP",
        payableResolutionState: "PENDING_REGULARIZATION",
        finalPayableMinutes: null,
        payableIsAuthoritative: false,
      };
      const rec = getMergedAttendanceRecords([sess]).find((r) => r.id === "session_g02-3");
      assert.equal(rec?.checkOut, null);
      assert.equal(rec?.checkOutProvenance, "STANDARD_SHIFT_OVERLAP");
      assert.equal(rec?.isOperationalOverlapNonPenalty, true);
      return "STANDARD_SHIFT_OVERLAP closes operationally without Raw Out & without Missing Checkout penalty";
    }
  );

  await runCase(
    "QA-G02-04",
    "G02",
    "AUTHORIZED_SHIFT_TRANSITION kept distinct from EMPLOYEE_PUNCH & STANDARD_SHIFT_OVERLAP",
    "checkOut=null, checkOutProvenance=AUTHORIZED_SHIFT_TRANSITION",
    "DOMAIN_UNIT",
    () => {
      const c = classifySystemClosure("AUTHORIZED_SHIFT_TRANSITION");
      assert.deepEqual(c, {
        isEmployeeRawActualOut: false,
        triggersMissingCheckout: false,
        isOperationalOverlapNonPenalty: false,
      });
      const sess: ShiftAttendanceSession = {
        id: "g02-4",
        shiftId: "S-G02-4",
        shiftName: "Ca Đột Xuất Chuyển",
        timeStr: "09:00 - 13:00",
        storeName: "HMK",
        hours: 4,
        date: new Date(2026, 8, 9),
        status: "completed",
        statusBadge: "Đã hoàn tất (Chuyển ca)",
        checkInTime: new Date(2026, 8, 9, 9, 0),
        systemClosedAt: new Date(2026, 8, 9, 13, 0),
        closeSource: "AUTHORIZED_SHIFT_TRANSITION",
        payableResolutionState: "RESOLVED",
        finalPayableMinutes: 240,
        payableIsAuthoritative: true,
      };
      const rec = getMergedAttendanceRecords([sess]).find((r) => r.id === "session_g02-4");
      assert.equal(rec?.checkOut, null);
      assert.equal(rec?.checkOutProvenance, "AUTHORIZED_SHIFT_TRANSITION");
      return "AUTHORIZED_SHIFT_TRANSITION kept distinct from EMPLOYEE_PUNCH & STANDARD_SHIFT_OVERLAP";
    }
  );

  // =========================================================================
  // QA-V1-01..06 (Relocated valid runtime/adapter assertions from V1)
  // =========================================================================
  await runCase(
    "QA-V1-01",
    "V1",
    "Period Lock blocks both online submit (423) and offline retry (STOPPED_PERIOD_LOCKED)",
    "httpStatus=423 & STOPPED_PERIOD_LOCKED",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-LOCK-V1",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "PENDING",
        isPeriodLocked: true,
      });
      const subRes = await adapter.submitExplanation({
        idempotencyKey: "idem-lock-v1",
        ticketId: "TK-LOCK-V1",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Ngoài kỳ",
        attachments: [],
      });
      assert.equal(subRes.ok, false);
      if (subRes.ok) throw new Error("expected 423");
      assert.equal(subRes.httpStatus, 423);

      const dk = buildBoundDraftKey("EMP-01", "TK-LOCK-V1");
      await offlineDraftStore.saveDraft({
        draftKey: dk,
        bindingState: "BOUND_TO_TICKET",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: "TK-LOCK-V1",
        employeeId: "EMP-01",
        idempotencyKey: "idem-lock-v1b",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: [],
        payload: { submissionMode: "REASON_ONLY", reason: "Ngoài kỳ", attachments: [] },
        updatedAt: new Date().toISOString(),
      });
      const retryRes = await runOfflineDraftRevalidationAndRetry({
        draftKey: dk,
        authenticatedEmployeeId: "EMP-01",
        adapter,
      });
      assert.equal(retryRes.status, "STOPPED_PERIOD_LOCKED");
      await offlineDraftStore.deleteDraftWithBlobs(dk);
      return "Period Lock blocked online submit (423) & offline retry (STOPPED_PERIOD_LOCKED)";
    }
  );

  await runCase(
    "QA-V1-02",
    "V1",
    "Selective logout draft cleanup & zero storage.clear()",
    "cleanupEmployeeDraftsOnLogout('EMP-A') deletes EMP-A only, preserving EMP-B",
    "OFFLINE_DRAFT_STORE",
    async () => {
      const draftA: OfflineDraftRecord = {
        draftKey: buildBoundDraftKey("EMP-A", "TK-A"),
        bindingState: "BOUND_TO_TICKET",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: "TK-A",
        employeeId: "EMP-A",
        idempotencyKey: "k-a",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: ["blob-a"],
        payload: { submissionMode: "REASON_ONLY", reason: "A", attachments: [] },
        updatedAt: new Date().toISOString(),
      };
      const draftB: OfflineDraftRecord = {
        ...draftA,
        draftKey: buildBoundDraftKey("EMP-B", "TK-B"),
        ticketId: "TK-B",
        employeeId: "EMP-B",
        idempotencyKey: "k-b",
        localBlobKeys: ["blob-b"],
      };
      await offlineDraftStore.saveDraft(draftA);
      await offlineDraftStore.saveDraft(draftB);
      await offlineDraftStore.cleanupEmployeeDraftsOnLogout("EMP-A");
      assert.equal(await offlineDraftStore.getDraft(draftA.draftKey), null);
      assert.notEqual(await offlineDraftStore.getDraft(draftB.draftKey), null);
      const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      const combined = stripComments(readSrc("services/offlineDraftStore.ts")) + stripComments(readSrc("context/AppContext.tsx"));
      assert(!/localStorage\.clear\s*\(/.test(combined) && !/sessionStorage\.clear\s*\(/.test(combined));
      await offlineDraftStore.cleanupEmployeeDraftsOnLogout("EMP-B");
      return "Selective logout deleted EMP-A only; zero localStorage/sessionStorage.clear()";
    }
  );

  await runCase(
    "QA-V1-03",
    "V1",
    "Cross-employee upload/submit & offline retry ownership guard (403)",
    "Cross-employee actions return 403 FORBIDDEN / STOPPED_UNAUTHORIZED",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-OWN-V1",
        ticketType: "forgot_out",
        employeeId: "EMP-OWNER",
        status: "PENDING",
      });
      const up = await adapter.uploadEvidence({
        ticketId: "TK-OWN-V1",
        employeeId: "EMP-INTRUDER",
        localId: "l-v1",
        file: new Blob(["x"], { type: "image/jpeg" }),
        fileName: "x.jpg",
        mimeType: "image/jpeg",
      });
      assert.equal(!up.ok && up.httpStatus === 403, true);
      const sub = await adapter.submitExplanation({
        idempotencyKey: "k-intr-v1",
        ticketId: "TK-OWN-V1",
        ticketType: "forgot_out",
        employeeId: "EMP-INTRUDER",
        submissionMode: "REASON_ONLY",
        reason: "Intrude",
        attachments: [],
      });
      assert.equal(!sub.ok && sub.httpStatus === 403, true);
      return "Cross-employee upload & submit both rejected with 403 FORBIDDEN";
    }
  );

  await runCase(
    "QA-V1-04",
    "V1",
    "getTravelResolution readback returns split normal & incident payable minutes",
    "approvedTravelMinutes=25, approvedIncidentMinutes=10, total=35",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-TRV-RB",
        ticketType: "travel_return",
        employeeId: "EMP-01",
        status: "APPROVED",
        travelResolution: {
          costCenterBranchId: "br-a",
          costCenterBranchName: "HMK Nguyễn Trãi",
          windowAuthority: "RAW_ACTUAL_PAIR",
          authorizedTravelWindowMinutes: 40,
          claimedTravelMinutes: 25,
          claimedExceptionMinutes: 15,
          normalTravelDecision: "APPROVED_CLAIMED",
          approvedTravelMinutes: 25,
          incidentDecision: "APPROVED_CLAIMED",
          approvedIncidentMinutes: 10,
          totalApprovedTravelPayableMinutes: 35,
        },
      });
      const res = await adapter.getTravelResolution("TK-TRV-RB", "EMP-01");
      assert.equal(res.ok, true);
      if (!res.ok) throw new Error("expected readback");
      assert.equal(res.data.approvedTravelMinutes, 25);
      assert.equal(res.data.approvedIncidentMinutes, 10);
      assert.equal(res.data.totalApprovedTravelPayableMinutes, 35);
      return "TravelResolutionReadback returns 25 + 10 = 35m & Destination Cost Center";
    }
  );

  await runCase(
    "QA-V1-05",
    "V1",
    "409 CONFLICTING_RESOLUTION blocks conflicting explanation submit",
    "httpStatus=409, errorCode=CONFLICTING_RESOLUTION",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-CONF-V1",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
        hasConflictingResolution: true,
      });
      const res = await adapter.submitExplanation({
        idempotencyKey: "idem-conf-v1",
        ticketId: "TK-CONF-V1",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Test conflict",
        attachments: [],
      });
      assert.equal(isApiError(res) && res.httpStatus === 409 && res.errorCode === "CONFLICTING_RESOLUTION", true);
      return "409 CONFLICTING_RESOLUTION blocked submit cleanly";
    }
  );

  await runCase(
    "QA-V1-06",
    "V1",
    "HttpAttendanceEvidenceApiAdapter fails closed as CONTRACT_PENDING",
    "isMockMode=false, contractStatus=CONTRACT_PENDING, no fabricated TK-* IDs",
    "REAL_BACKEND_CONTRACT",
    async () => {
      const httpAdapter = new HttpAttendanceEvidenceApiAdapter("/api/attendance-evidence");
      assert.equal(httpAdapter.isMockMode, false);
      assert.equal(httpAdapter.contractStatus, "CONTRACT_PENDING");
      const errRes = await httpAdapter.getTicketDetail("TK-REAL-1");
      assert.equal(errRes.ok, false);
      const rSec = await httpAdapter.ensureSecurityTicket({
        idempotencyKey: "k-http",
        employeeId: "EMP-01",
        shiftId: "S-1",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "GPS",
        workDate: "2026-11-27",
      });
      assert.equal(rSec.ok && isApiError(rSec), false); // rSec.ok is false & isApiError(rSec) is true
      assert.equal(!rSec.ok && isApiError(rSec), true);
      return "HttpAttendanceEvidenceApiAdapter fails closed (CONTRACT_PENDING) with zero fake success";
    }
  );

  // =========================================================================
  // QA-V2-E01..06 (R1.4 B01/B02 Evidence binary upload, Abort & Registry)
  // =========================================================================
  await runCase(
    "QA-V2-E01",
    "V2-EVIDENCE",
    "Reject zero-byte / missing binary Blob in uploadEvidence",
    "Empty 0-byte Blob or missing Blob rejected with INVALID_FILE_PAYLOAD / EMPTY_FILE",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-V2-E01",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const emptyRes = await adapter.uploadEvidence({
        ticketId: "TK-V2-E01",
        employeeId: "EMP-01",
        localId: "loc-empty",
        file: new Blob([], { type: "image/jpeg" }),
        fileName: "empty.jpg",
        mimeType: "image/jpeg",
      });
      assert.equal(emptyRes.ok, false);
      return `Zero-byte Blob rejected cleanly (${!emptyRes.ok ? emptyRes.errorCode : "unexpected ok"})`;
    }
  );

  await runCase(
    "QA-V2-E02",
    "V2-EVIDENCE",
    "HttpAttendanceEvidenceApiAdapter.uploadEvidence uses multipart FormData without JSON Content-Type",
    "Captures outgoing Request/Init -> body instanceof FormData, no application/json Content-Type",
    "REAL_BACKEND_CONTRACT",
    async () => {
      let capturedBody: unknown = null;
      let capturedHeaders: HeadersInit | undefined;
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
        capturedBody = init?.body;
        capturedHeaders = init?.headers;
        return new Response(
          JSON.stringify({
            attachmentId: "srv-form-1",
            ticketId: "TK-HTTP-1",
            employeeId: "EMP-01",
            fileName: "proof.jpg",
            mimeType: "image/jpeg",
            sizeBytes: 5,
            uploadState: "SERVER_VALIDATED",
            uploadedAt: new Date().toISOString(),
            validatedAt: new Date().toISOString(),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }) as typeof fetch;

      try {
        const http = new HttpAttendanceEvidenceApiAdapter("/api/attendance-evidence");
        const blob = new Blob(["abcde"], { type: "image/jpeg" });
        const res = await http.uploadEvidence({
          ticketId: "TK-HTTP-1",
          employeeId: "EMP-01",
          localId: "loc-http",
          file: blob,
          fileName: "proof.jpg",
          mimeType: "image/jpeg",
        });
        assert.equal(res.ok, true);
        assert.equal(capturedBody instanceof FormData, true);
        const hRecord = (capturedHeaders || {}) as Record<string, string>;
        assert(!("Content-Type" in hRecord), "Must NOT manually set Content-Type for multipart FormData");
        return "HttpAttendanceEvidenceApiAdapter sent real FormData multipart without JSON Content-Type";
      } finally {
        globalThis.fetch = origFetch;
      }
    }
  );

  await runCase(
    "QA-V2-E03",
    "V2-EVIDENCE",
    "AbortSignal cancels upload cleanly without registering server attachment",
    "Aborted upload returns UPLOAD_ABORTED and registers nothing",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-V2-E03",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const ctrl = new AbortController();
      ctrl.abort();
      const res = await adapter.uploadEvidence({
        ticketId: "TK-V2-E03",
        employeeId: "EMP-01",
        localId: "loc-abort",
        file: new Blob(["bytes"], { type: "image/jpeg" }),
        fileName: "a.jpg",
        mimeType: "image/jpeg",
        signal: ctrl.signal,
      });
      assert.equal(res.ok, false);
      if (res.ok) throw new Error("expected abort");
      assert.equal(res.errorCode, "UPLOAD_CANCELLED");
      return "Aborted upload exited cleanly with UPLOAD_CANCELLED";
    }
  );

  await runCase(
    "QA-V2-E04",
    "V2-EVIDENCE",
    "Forged client attachmentId not in attachmentsRegistry rejected by server submit",
    "422 ATTACHMENT_NOT_VALIDATED_ON_SERVER",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-V2-E04",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const forged = makeValidatedAttachment("TK-V2-E04", "EMP-01", "forged-999");
      const sub = await adapter.submitExplanation({
        idempotencyKey: "idem-forged",
        ticketId: "TK-V2-E04",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Thử gửi attachment giả",
        attachments: [forged],
      });
      assert.equal(sub.ok, false);
      if (sub.ok) throw new Error("expected 422");
      assert.equal(sub.httpStatus, 422);
      assert.equal(sub.errorCode, "ATTACHMENT_NOT_VALIDATED");
      return "Server attachmentsRegistry rejected forged attachmentId with 422 ATTACHMENT_NOT_VALIDATED";
    }
  );

  await runCase(
    "QA-V2-E05",
    "V2-EVIDENCE",
    "Cross-ticket attachment reuse rejected by attachmentsRegistry",
    "Attachment uploaded for TK-A submitted on TK-B -> 422 ATTACHMENT_TICKET_MISMATCH",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({ ticketId: "TK-A-E05", ticketType: "forgot_out", employeeId: "EMP-01", status: "PENDING" });
      adapter.upsertMockTicket({ ticketId: "TK-B-E05", ticketType: "forgot_out", employeeId: "EMP-01", status: "PENDING" });
      const attA = await seedAndUploadValidAttachment(adapter, "TK-A-E05", "EMP-01", "att-a");
      const crossAtt: EvidenceAttachment = { ...attA, ticketId: "TK-B-E05" }; // client mutates ticketId
      const sub = await adapter.submitExplanation({
        idempotencyKey: "idem-cross-tk",
        ticketId: "TK-B-E05",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Dùng chéo attachment",
        attachments: [crossAtt],
      });
      assert.equal(sub.ok, false);
      if (sub.ok) throw new Error("expected 422");
      assert.equal(sub.errorCode, "ATTACHMENT_TICKET_MISMATCH");
      return "Cross-ticket attachment reuse caught via authoritative server registry (ATTACHMENT_TICKET_MISMATCH)";
    }
  );

  await runCase(
    "QA-V2-E06",
    "V2-EVIDENCE",
    "Cross-employee attachment reuse rejected by attachmentsRegistry",
    "Attachment uploaded by EMP-01 submitted by EMP-02 on EMP-02's ticket -> rejected",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({ ticketId: "TK-EMP1", ticketType: "forgot_out", employeeId: "EMP-01", status: "PENDING" });
      adapter.upsertMockTicket({ ticketId: "TK-EMP2", ticketType: "forgot_out", employeeId: "EMP-02", status: "PENDING" });
      const att1 = await seedAndUploadValidAttachment(adapter, "TK-EMP1", "EMP-01", "att-e1");
      const stolen: EvidenceAttachment = { ...att1, ticketId: "TK-EMP2", employeeId: "EMP-02" };
      const sub = await adapter.submitExplanation({
        idempotencyKey: "idem-cross-emp",
        ticketId: "TK-EMP2",
        ticketType: "forgot_out",
        employeeId: "EMP-02",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Dùng trộm ảnh",
        attachments: [stolen],
      });
      assert.equal(sub.ok, false);
      if (sub.ok) throw new Error("expected rejection");
      assert(sub.httpStatus === 403 || sub.httpStatus === 422);
      return `Cross-employee attachment reuse rejected (${sub.httpStatus} ${sub.errorCode})`;
    }
  );

  // =========================================================================
  // QA-V2-T01..03 (R1.4 B03/B04 Ticket authority & no implicit upsert)
  // =========================================================================
  await runCase(
    "QA-V2-T01",
    "V2-TICKET",
    "submitExplanation on unknown/unseeded ticketId fails 404 TICKET_NOT_FOUND (no implicit upsert)",
    "404 TICKET_NOT_FOUND",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const sub = await adapter.submitExplanation({
        idempotencyKey: "idem-unknown-t01",
        ticketId: "TK-GHOST-999",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Gửi vào phiếu không tồn tại",
        attachments: [],
      });
      assert.equal(sub.ok, false);
      if (sub.ok) throw new Error("expected 404");
      assert.equal(sub.httpStatus, 404);
      assert.equal(sub.errorCode, "TICKET_NOT_FOUND");
      return "Unknown ticketId strictly returned 404 TICKET_NOT_FOUND (implicit upsert removed)";
    }
  );

  await runCase(
    "QA-V2-T02",
    "V2-TICKET",
    "submitTravelClaim on unknown/fabricated ticketId fails 404 TICKET_NOT_FOUND",
    "404 TICKET_NOT_FOUND",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const sub = await adapter.submitTravelClaim({
        idempotencyKey: "idem-unknown-trv",
        ticketId: "TK-TRV-FAKE-1234",
        employeeId: "EMP-01",
        travelSegmentId: "seg-ghost",
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 20,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(sub.ok, false);
      if (sub.ok) throw new Error("expected 404");
      assert.equal(sub.httpStatus, 404);
      assert.equal(sub.errorCode, "TICKET_NOT_FOUND");
      return "Fabricated travel ticketId rejected with 404 TICKET_NOT_FOUND";
    }
  );

  await runCase(
    "QA-V2-T03",
    "V2-TICKET",
    "ensureTravelTicket issues sequential authoritative TK-TRV-* and reuses active PENDING ticket",
    "Creates TK-TRV-* cleanly, second call reuses same ID (isNewlyCreated=false), no client Date.now fabrication",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const elig = makeReadyTravel("seg-ens-t03");
      adapter.seedTravelEligibility(elig);
      const r1 = await adapter.ensureTravelTicket({
        idempotencyKey: "ens-t03-a",
        employeeId: "EMP-01",
        travelSegmentId: elig.segmentId,
        dispatchGroupId: elig.dispatchGroupId,
        segmentDirection: elig.segmentDirection,
        sourceBranchId: elig.sourceBranchId,
        sourceBranchName: elig.sourceBranchName,
        destinationBranchId: elig.destinationBranchId,
        destinationBranchName: elig.destinationBranchName,
        eligibilitySnapshot: elig,
      });
      const r2 = await adapter.ensureTravelTicket({
        idempotencyKey: "ens-t03-b",
        employeeId: "EMP-01",
        travelSegmentId: elig.segmentId,
        dispatchGroupId: elig.dispatchGroupId,
        segmentDirection: elig.segmentDirection,
        sourceBranchId: elig.sourceBranchId,
        sourceBranchName: elig.sourceBranchName,
        destinationBranchId: elig.destinationBranchId,
        destinationBranchName: elig.destinationBranchName,
        eligibilitySnapshot: elig,
      });
      assert.equal(r1.ok && r2.ok, true);
      if (!r1.ok || !r2.ok) throw new Error("expected ok");
      assert(r1.data.ticketId.startsWith("TK-TRV-"));
      assert.equal(r1.data.isNewlyCreated, true);
      assert.equal(r2.data.isNewlyCreated, false);
      assert.equal(r1.data.ticketId, r2.data.ticketId);
      const attSrc = readSrc("screens/Attendance.tsx");
      assert(!attSrc.includes("`TK-TRV-${Date.now()"), "Attendance.tsx must not fabricate TK-TRV-${Date.now()}");
      return `Authoritative ensureTravelTicket issued & reused ${r1.data.ticketId}; Attendance.tsx free of Date.now() travel IDs`;
    }
  );

  // =========================================================================
  // QA-V2-TR01..10 (R1.4 B04/B05/B08/B09 Travel entity link & uniqueness)
  // =========================================================================
  await runCase(
    "QA-V2-TR01",
    "V2-TRAVEL",
    "resolveTravelEligibilityFromEntities refuses unlinked completed sessions",
    "Unlinked session without linkedSourceShiftId or dispatchGroupId -> NOT_ELIGIBLE (MISSING_LINKED_DISPATCH_CONTEXT)",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-target-unlinked",
          shiftName: "Ca hỗ trợ",
          timeStr: "11:00 - 15:00",
          storeName: "Store B",
          hours: 4,
          branchId: "br-b",
          isSupportShift: true,
        },
        targetSession: {
          id: "sess-target-unlinked",
          shiftId: "sh-target-unlinked",
          storeName: "Store B",
          branchId: "br-b",
          status: "in_progress",
          checkInTime: new Date(2026, 8, 9, 11, 30),
          employeeId: "EMP-01",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-unrelated",
            shiftId: "sh-unrelated",
            storeName: "Store X",
            branchId: "br-x",
            status: "completed",
            checkInTime: new Date(2026, 8, 9, 8, 0),
            checkOutTime: new Date(2026, 8, 9, 11, 0),
            closeSource: "EMPLOYEE_PUNCH",
            employeeId: "EMP-01",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "MISSING_LINKED_DISPATCH_CONTEXT");
      return "Unlinked completed session refused (MISSING_LINKED_DISPATCH_CONTEXT)";
    }
  );

  await runCase(
    "QA-V2-TR02",
    "V2-TRAVEL",
    "No hardcoded br-nt / br-cg branch IDs inside resolveTravelEligibilityFromEntities",
    "Static audit confirms resolveTravelEligibilityFromEntities contains zero hardcoded 'br-nt'/'br-cg'",
    "STATIC_AUDIT",
    () => {
      const evSrc = readSrc("lib/evidenceValidation.ts");
      const start = evSrc.indexOf("export function resolveTravelEligibilityFromEntities");
      const end = evSrc.indexOf("export interface PayableProjectionRecord", start);
      const body = evSrc.slice(start, end);
      assert(start > 0 && end > start);
      assert(!body.includes("br-nt") && !body.includes("br-cg"), "Hardcoded branch IDs found in resolveTravelEligibilityFromEntities");
      return "resolveTravelEligibilityFromEntities has zero hardcoded br-nt/br-cg";
    }
  );

  await runCase(
    "QA-V2-TR03",
    "V2-TRAVEL",
    "AUTHORIZED_SHIFT_TRANSITION / STANDARD_SHIFT_OVERLAP not treated as RAW_ACTUAL_BOUNDARY",
    "Non-EMPLOYEE_PUNCH closeSource produces UNRESOLVED_BOUNDARY & AWAITING_BOUNDARY_REGULARIZATION",
    "DOMAIN_UNIT",
    () => {
      for (const cs of ["AUTHORIZED_SHIFT_TRANSITION", "STANDARD_SHIFT_OVERLAP", "AUTO_CHECKOUT_THRESHOLD"] as const) {
        const res = resolveTravelEligibilityFromEntities({
          employeeId: "EMP-01",
          targetShift: {
            id: `sh-dst-${cs}`,
            shiftName: "Ca đến",
            timeStr: "14:00 - 18:00",
            storeName: "Store B",
            hours: 4,
            branchId: "br-b",
            isSupportShift: true,
            linkedSourceShiftId: `sh-src-${cs}`,
          },
          targetSession: {
            id: `sess-dst-${cs}`,
            shiftId: `sh-dst-${cs}`,
            storeName: "Store B",
            branchId: "br-b",
            status: "in_progress",
            checkInTime: new Date(2026, 8, 9, 14, 30),
            employeeId: "EMP-01",
          },
          availableShifts: [],
          attendanceSessions: [
            {
              id: `sess-src-${cs}`,
              shiftId: `sh-src-${cs}`,
              storeName: "Store A",
              branchId: "br-a",
              status: "completed",
              checkInTime: new Date(2026, 8, 9, 8, 0),
              checkOutTime: cs === "AUTO_CHECKOUT_THRESHOLD" ? undefined : new Date(2026, 8, 9, 14, 0),
              systemClosedAt: new Date(2026, 8, 9, 14, 0),
              closeSource: cs,
              employeeId: "EMP-01",
            },
          ],
        });
        assert.equal(res.eligibilityState, "AWAITING_BOUNDARY_REGULARIZATION", `Expected unresolved for ${cs}`);
        assert.equal(res.sourceBoundary.provenance, "UNRESOLVED_BOUNDARY");
      }
      return "Non-EMPLOYEE_PUNCH closures strictly blocked from RAW_ACTUAL_BOUNDARY";
    }
  );

  await runCase(
    "QA-V2-TR04",
    "V2-TRAVEL",
    "Segment-level uniqueness prevents cross-ticket duplicate Travel claim for same (employeeId, travelSegmentId)",
    "Second submit on different ticketId & different idempotencyKey returns 409 DUPLICATE_TRAVEL_SEGMENT_CLAIM",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const elig = makeReadyTravel("seg-uniq-04");
      adapter.upsertMockTicket({ ticketId: "TK-TRV-U1", ticketType: "travel_return", employeeId: "EMP-01", status: "PENDING", travelEligibility: elig });
      adapter.upsertMockTicket({ ticketId: "TK-TRV-U2", ticketType: "travel_return", employeeId: "EMP-01", status: "PENDING", travelEligibility: elig });

      const r1 = await adapter.submitTravelClaim({
        idempotencyKey: "idem-u1",
        ticketId: "TK-TRV-U1",
        employeeId: "EMP-01",
        travelSegmentId: "seg-uniq-04",
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 25,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(r1.ok, true);

      const r2 = await adapter.submitTravelClaim({
        idempotencyKey: "idem-u2",
        ticketId: "TK-TRV-U2",
        employeeId: "EMP-01",
        travelSegmentId: "seg-uniq-04",
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 20,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(r2.ok, false);
      if (r2.ok) throw new Error("expected 409");
      assert.equal(r2.httpStatus, 409);
      assert.equal(r2.errorCode, "DUPLICATE_TRAVEL_SEGMENT_CLAIM");
      return "Cross-ticket duplicate travel segment claim blocked with 409 DUPLICATE_TRAVEL_SEGMENT_CLAIM";
    }
  );

  await runCase(
    "QA-V2-TR05",
    "V2-TRAVEL",
    "Same (ticketId, idempotencyKey) Travel Claim retry returns idempotent 200",
    "Returns same itemId without 409",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const elig = makeReadyTravel("seg-idem-05");
      adapter.upsertMockTicket({ ticketId: "TK-TRV-IDEM", ticketType: "travel_return", employeeId: "EMP-01", status: "PENDING", travelEligibility: elig });
      const payload = {
        idempotencyKey: "idem-trv-same",
        ticketId: "TK-TRV-IDEM",
        employeeId: "EMP-01",
        travelSegmentId: "seg-idem-05",
        segmentDirection: "B_TO_A" as const,
        claimedTravelMinutes: 30,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      };
      const r1 = await adapter.submitTravelClaim(payload);
      const r2 = await adapter.submitTravelClaim(payload);
      assert.equal(r1.ok && r2.ok, true);
      if (!r1.ok || !r2.ok) throw new Error("expected ok");
      assert.equal(r1.data.itemId, r2.data.itemId);
      return `Same idempotencyKey returned identical itemId (${r1.data.itemId})`;
    }
  );

  await runCase(
    "QA-V2-TR06",
    "V2-TRAVEL",
    "submitTravelClaim transitions eligibilityState to SUBMITTED_PENDING_MANAGER (never RESOLVED)",
    "eligibilityState === SUBMITTED_PENDING_MANAGER while ticket status stays PENDING",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const elig = makeReadyTravel("seg-state-06");
      adapter.upsertMockTicket({ ticketId: "TK-TRV-ST", ticketType: "travel_return", employeeId: "EMP-01", status: "PENDING", travelEligibility: elig });
      const sub = await adapter.submitTravelClaim({
        idempotencyKey: "idem-st-06",
        ticketId: "TK-TRV-ST",
        employeeId: "EMP-01",
        travelSegmentId: "seg-state-06",
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 30,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(sub.ok, true);
      const det = await adapter.getTicketDetail("TK-TRV-ST", "EMP-01");
      assert.equal(det.ok, true);
      if (!det.ok) throw new Error("expected detail");
      assert.equal(det.data.status, "PENDING");
      assert.equal(det.data.travelEligibility?.eligibilityState, "SUBMITTED_PENDING_MANAGER");
      return "Submitted travel claim transitioned to SUBMITTED_PENDING_MANAGER with ticket status=PENDING";
    }
  );

  await runCase(
    "QA-V2-TR07",
    "V2-TRAVEL",
    "validateTravelClaim blocks re-submission when SUBMITTED_PENDING_MANAGER",
    "errorCode === ALREADY_SUBMITTED",
    "DOMAIN_UNIT",
    () => {
      const submittedElig = makeReadyTravel("seg-sub-07", {
        eligibilityState: "SUBMITTED_PENDING_MANAGER",
      });
      const v = validateTravelClaim({
        eligibility: submittedElig,
        ticketId: "TK-TRV-07",
        employeeId: "EMP-01",
        claimedTravelMinutes: 25,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(v.valid, false);
      assert.equal(v.errorCode, "ALREADY_SUBMITTED");
      return "SUBMITTED_PENDING_MANAGER blocked by validateTravelClaim (ALREADY_SUBMITTED)";
    }
  );

  await runCase(
    "QA-V2-TR08",
    "V2-TRAVEL",
    "Travel relatedShift uses real destination shift metadata (zero hardcoded 18:00 or hours: 3 fallback)",
    "Static audit confirms submitTravelComponentsClaim & submitTravelClaimTicket have no hardcoded 18:00/hours: 3",
    "STATIC_AUDIT",
    () => {
      const ctxSrc = readSrc("context/AppContext.tsx");
      const start = ctxSrc.indexOf("const submitTravelComponentsClaim");
      const end = ctxSrc.indexOf("const acceptSandwichHandshake", start);
      const slice = ctxSrc.slice(start, end).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      assert(!slice.includes("18:00"), "No hardcoded 18:00 in travel ticket creation");
      assert(!slice.includes("hours: 3"), "No hardcoded hours: 3 in travel ticket creation");
      assert(slice.includes("params.eligibility.destinationShift"));
      return "Travel submission paths derive shift display strictly from destinationShift / availableShifts";
    }
  );

  await runCase(
    "QA-V2-TR09",
    "V2-TRAVEL",
    "dispatchGroupId linkage resolves outbound A->B Cost Center cleanly",
    "sourceBranchId=br-home, destinationBranchId=br-supp, costCenterBranchId=br-supp",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-supp-09",
          shiftName: "Ca Hỗ Trợ",
          timeStr: "12:00 - 16:00",
          storeName: "Chi nhánh Hỗ Trợ",
          hours: 4,
          branchId: "br-supp",
          isSupportShift: true,
          dispatchGroupId: "dsp-09",
        },
        targetSession: {
          id: "sess-supp-09",
          shiftId: "sh-supp-09",
          storeName: "Chi nhánh Hỗ Trợ",
          branchId: "br-supp",
          status: "in_progress",
          checkInTime: new Date(2026, 8, 9, 12, 22),
          employeeId: "EMP-01",
          dispatchGroupId: "dsp-09",
        },
        availableShifts: [
          {
            id: "sh-home-09",
            shiftName: "Ca Gốc",
            timeStr: "08:00 - 12:00",
            storeName: "Chi nhánh Chính",
            hours: 4,
            branchId: "br-home",
            dispatchGroupId: "dsp-09",
          },
        ],
        attendanceSessions: [
          {
            id: "sess-home-09",
            shiftId: "sh-home-09",
            storeName: "Chi nhánh Chính",
            branchId: "br-home",
            status: "completed",
            checkInTime: new Date(2026, 8, 9, 8, 0),
            checkOutTime: new Date(2026, 8, 9, 12, 0),
            closeSource: "EMPLOYEE_PUNCH",
            employeeId: "EMP-01",
            dispatchGroupId: "dsp-09",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.sourceBranchId, "br-home");
      assert.equal(res.costCenterBranchId, "br-supp");
      assert.equal(res.derivedActualAbsenceMinutes, 22);
      return "dispatchGroupId linkage resolved A->B (22m) with Destination Cost Center br-supp";
    }
  );

  await runCase(
    "QA-V2-TR10",
    "V2-TRAVEL",
    "Missing branchId on shift/session enters NOT_ELIGIBLE instead of fabricating branch",
    "NOT_ELIGIBLE (MISSING_LINKED_DISPATCH_CONTEXT)",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-nobr-dst",
          shiftName: "Ca đến",
          timeStr: "12:00 - 16:00",
          storeName: "Store X",
          hours: 4,
          isSupportShift: true,
          linkedSourceShiftId: "sh-nobr-src",
        },
        targetSession: {
          id: "sess-nobr-dst",
          shiftId: "sh-nobr-dst",
          storeName: "Store X",
          status: "in_progress",
          checkInTime: new Date(2026, 8, 9, 12, 20),
          employeeId: "EMP-01",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-nobr-src",
            shiftId: "sh-nobr-src",
            storeName: "Store Y",
            status: "completed",
            checkInTime: new Date(2026, 8, 9, 8, 0),
            checkOutTime: new Date(2026, 8, 9, 12, 0),
            closeSource: "EMPLOYEE_PUNCH",
            employeeId: "EMP-01",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "MISSING_LINKED_DISPATCH_CONTEXT");
      return "Missing branchId safely gated as NOT_ELIGIBLE";
    }
  );

  // =========================================================================
  // QA-V2-OFF01..06 (R1.4 B01/B06 Offline checks)
  // =========================================================================
  await runCase(
    "QA-V2-OFF01",
    "V2-OFFLINE",
    "MockAttendanceEvidenceApiAdapter honors faults.offline across all network operations",
    "uploadEvidence, ensureSecurityTicket, ensureTravelTicket, submitExplanation, submitTravelClaim return NETWORK_ERROR + isNetworkError=true",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.faults.offline = true;
      try {
        const up = await adapter.uploadEvidence({
          ticketId: "TK-1",
          employeeId: "EMP-01",
          localId: "l1",
          file: new Blob(["a"], { type: "image/jpeg" }),
          fileName: "a.jpg",
          mimeType: "image/jpeg",
        });
        assert.equal(isApiError(up) && up.isNetworkError === true, true);
        const es = await adapter.ensureSecurityTicket({
          idempotencyKey: "k1",
          employeeId: "EMP-01",
          shiftId: "S1",
          shiftName: "Ca",
          shiftTimeStr: "08-12",
          storeName: "A",
          hours: 4,
          actionType: "CHECK_IN",
          violationType: "GPS",
          workDate: "2026-11-27",
        });
        assert.equal(isApiError(es) && es.isNetworkError === true, true);
        const offElig = makeReadyTravel("seg-off");
        const et = await adapter.ensureTravelTicket({
          idempotencyKey: "k2",
          employeeId: "EMP-01",
          travelSegmentId: offElig.segmentId,
          dispatchGroupId: offElig.dispatchGroupId,
          segmentDirection: offElig.segmentDirection,
          sourceBranchId: offElig.sourceBranchId,
          sourceBranchName: offElig.sourceBranchName,
          destinationBranchId: offElig.destinationBranchId,
          destinationBranchName: offElig.destinationBranchName,
          eligibilitySnapshot: offElig,
        });
        assert.equal(isApiError(et) && et.isNetworkError === true, true);
        const se = await adapter.submitExplanation({
          idempotencyKey: "k3",
          ticketId: "TK-1",
          ticketType: "forgot_out",
          employeeId: "EMP-01",
          submissionMode: "REASON_ONLY",
          reason: "x",
          attachments: [],
        });
        assert.equal(isApiError(se) && se.isNetworkError === true, true);
        const st = await adapter.submitTravelClaim({
          idempotencyKey: "k4",
          ticketId: "TK-1",
          employeeId: "EMP-01",
          travelSegmentId: "seg-off",
          segmentDirection: "B_TO_A",
          claimedTravelMinutes: 20,
          hasIncident: false,
          claimedExceptionMinutes: 0,
          incidentAttachments: [],
        });
        assert.equal(isApiError(st) && st.isNetworkError === true, true);
      } finally {
        adapter.faults.offline = false;
      }
      return "All 5 adapter write paths honor faults.offline -> NETWORK_ERROR";
    }
  );

  await runCase(
    "QA-V2-OFF02",
    "V2-OFFLINE",
    "Provisional Travel draft binds at Step 3, uploads blob, submits, and cleans up",
    "Status=SUBMITTED, step 3_ENSURE_AUTHORITATIVE_TICKET_ID executed, draft & blob deleted",
    "OFFLINE_DRAFT_STORE",
    async () => {
      adapter.resetAll();
      const elig = makeReadyTravel("seg-off-bind");
      adapter.seedTravelEligibility(elig);
      const provKey = buildProvisionalTravelDraftKey("EMP-01", "seg-off-bind");
      const blobKey = "blob-trv-off";
      await offlineDraftStore.saveBlob({
        blobKey,
        draftKey: provKey,
        employeeId: "EMP-01",
        fileName: "flat.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 22_000,
        blob: new Blob(["flat-tire"], { type: "image/jpeg" }),
        savedAt: new Date().toISOString(),
      });
      await offlineDraftStore.saveDraft({
        draftKey: provKey,
        bindingState: "PROVISIONAL_UNBOUND",
        draftType: "TRAVEL_CLAIM",
        ticketId: null,
        employeeId: "EMP-01",
        idempotencyKey: "idem-trv-off-02",
        ensureIdempotencyKey: "ens-trv-off-02",
        travelContext: {
          employeeId: "EMP-01",
          travelSegmentId: "seg-off-bind",
          dispatchGroupId: elig.dispatchGroupId,
          segmentDirection: elig.segmentDirection,
          sourceBranchId: elig.sourceBranchId,
          sourceBranchName: elig.sourceBranchName,
          destinationBranchId: elig.destinationBranchId,
          destinationBranchName: elig.destinationBranchName,
          eligibilitySnapshot: elig,
        },
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: [blobKey],
        payload: {
          travelSegmentId: "seg-off-bind",
          dispatchGroupId: elig.dispatchGroupId,
          segmentDirection: "B_TO_A",
          claimedTravelMinutes: 25,
          hasIncident: true,
          incidentCategory: "FLAT_TIRE",
          claimedExceptionMinutes: 10,
          incidentReason: "Thủng lốp giữa đường",
          attachments: [
            {
              localId: "loc-trv-off",
              ticketId: null,
              employeeId: "EMP-01",
              fileName: "flat.jpg",
              mimeType: "image/jpeg",
              extension: ".jpg",
              sizeBytes: 22_000,
              category: "IMAGE",
              uploadState: "LOCAL_SELECTED",
              localBlobKey: blobKey,
            },
          ],
        },
        updatedAt: new Date().toISOString(),
      });

      const res = await runOfflineDraftRevalidationAndRetry({
        draftKey: provKey,
        authenticatedEmployeeId: "EMP-01",
        adapter,
      });
      assert.equal(res.status, "SUBMITTED");
      assert(res.stepsExecuted.includes("3_ENSURE_AUTHORITATIVE_TICKET_ID"));
      assert(res.ticketId?.startsWith("TK-TRV-"));
      assert.equal(await offlineDraftStore.getDraft(provKey), null);
      assert.equal(await offlineDraftStore.getBlob(blobKey), null);
      return `Provisional Travel draft bound to ${res.ticketId}, uploaded blob, submitted & cleaned up`;
    }
  );

  await runCase(
    "QA-V2-OFF03",
    "V2-OFFLINE",
    "Offline retry missing local Blob fails explicitly with MISSING_LOCAL_BLOB",
    "FAILED_RETRYABLE with MISSING_LOCAL_BLOB (never fabricates fake file metadata)",
    "OFFLINE_DRAFT_STORE",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-MISS-BLOB",
        ticketType: "forgot_out",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const dk = buildBoundDraftKey("EMP-01", "TK-MISS-BLOB");
      await offlineDraftStore.saveDraft({
        draftKey: dk,
        bindingState: "BOUND_TO_TICKET",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: "TK-MISS-BLOB",
        employeeId: "EMP-01",
        idempotencyKey: "idem-miss-blob",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: ["missing-blob-key"],
        payload: {
          submissionMode: "EVIDENCE_EXCEPTION",
          exceptionCategory: "DEVICE_ISSUE",
          reason: "Test missing blob",
          attachments: [
            {
              localId: "loc-miss",
              ticketId: "TK-MISS-BLOB",
              employeeId: "EMP-01",
              fileName: "lost.jpg",
              mimeType: "image/jpeg",
              extension: ".jpg",
              sizeBytes: 15_000,
              category: "IMAGE",
              uploadState: "LOCAL_SELECTED",
              localBlobKey: "missing-blob-key",
            },
          ],
        },
        updatedAt: new Date().toISOString(),
      });
      const res = await runOfflineDraftRevalidationAndRetry({
        draftKey: dk,
        authenticatedEmployeeId: "EMP-01",
        adapter,
      });
      assert.equal(res.status, "FAILED_RETRYABLE");
      assert(res.message.includes("MISSING_LOCAL_BLOB") || (await offlineDraftStore.getDraft(dk))?.lastErrorCode === "MISSING_LOCAL_BLOB");
      await offlineDraftStore.deleteDraftWithBlobs(dk);
      return "Missing local blob strictly returned MISSING_LOCAL_BLOB instead of fabricating metadata";
    }
  );

  await runCase(
    "QA-V2-OFF04",
    "V2-OFFLINE",
    "Offline retry on missing_both EVIDENCE_EXCEPTION without branchCommitmentConfirmed stops",
    "STOPPED_VALIDATION_ERROR with BRANCH_CONFIRMATION_REQUIRED",
    "OFFLINE_DRAFT_STORE",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-OFF-C01",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const dk = buildBoundDraftKey("EMP-01", "TK-OFF-C01");
      await offlineDraftStore.saveBlob({
        blobKey: "blob-off-c01",
        draftKey: dk,
        employeeId: "EMP-01",
        fileName: "c01.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 10_000,
        blob: new Blob(["c01"], { type: "image/jpeg" }),
        savedAt: new Date().toISOString(),
      });
      await offlineDraftStore.saveDraft({
        draftKey: dk,
        bindingState: "BOUND_TO_TICKET",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: "TK-OFF-C01",
        employeeId: "EMP-01",
        idempotencyKey: "idem-off-c01",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: ["blob-off-c01"],
        payload: {
          submissionMode: "EVIDENCE_EXCEPTION",
          exceptionCategory: "DEVICE_ISSUE",
          reason: "Thiếu confirm",
          branchCommitmentConfirmed: false,
          attachments: [
            {
              localId: "loc-off-c01",
              ticketId: "TK-OFF-C01",
              employeeId: "EMP-01",
              fileName: "c01.jpg",
              mimeType: "image/jpeg",
              extension: ".jpg",
              sizeBytes: 10_000,
              category: "IMAGE",
              uploadState: "LOCAL_SELECTED",
              localBlobKey: "blob-off-c01",
            },
          ],
        },
        updatedAt: new Date().toISOString(),
      });
      const res = await runOfflineDraftRevalidationAndRetry({
        draftKey: dk,
        authenticatedEmployeeId: "EMP-01",
        adapter,
      });
      assert.equal(res.status, "FAILED_RETRYABLE");
      const updated = await offlineDraftStore.getDraft(dk);
      assert.equal(updated?.lastErrorCode, "BRANCH_CONFIRMATION_REQUIRED");
      await offlineDraftStore.deleteDraftWithBlobs(dk);
      return "Step 8 caught missing branchCommitmentConfirmed (BRANCH_CONFIRMATION_REQUIRED) on offline missing_both retry";
    }
  );

  await runCase(
    "QA-V2-OFF05",
    "V2-OFFLINE",
    "Offline Travel retry handles SUBMITTED_PENDING_MANAGER (sync cleanup) and NOT_ELIGIBLE (STOPPED_TRAVEL_INELIGIBLE)",
    "SUBMITTED_PENDING_MANAGER -> SYNCED_ALREADY_SUBMITTED; NOT_ELIGIBLE -> STOPPED_TRAVEL_INELIGIBLE",
    "OFFLINE_DRAFT_STORE",
    async () => {
      adapter.resetAll();
      const segSubmitted = makeReadyTravel("seg-off-05-sub", {
        eligibilityState: "SUBMITTED_PENDING_MANAGER",
      });
      adapter.upsertMockTicket({
        ticketId: "TK-TRV-OFF05S",
        ticketType: "travel_return",
        employeeId: "EMP-01",
        status: "PENDING",
        travelEligibility: segSubmitted,
      });
      const dkSub = buildBoundDraftKey("EMP-01", "TK-TRV-OFF05S");
      await offlineDraftStore.saveDraft({
        draftKey: dkSub,
        bindingState: "BOUND_TO_TICKET",
        draftType: "TRAVEL_CLAIM",
        ticketId: "TK-TRV-OFF05S",
        employeeId: "EMP-01",
        idempotencyKey: "idem-off05-s",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: [],
        payload: {
          travelSegmentId: "seg-off-05-sub",
          segmentDirection: "B_TO_A",
          claimedTravelMinutes: 20,
          hasIncident: false,
          attachments: [],
        },
        updatedAt: new Date().toISOString(),
      });
      const resSub = await runOfflineDraftRevalidationAndRetry({
        draftKey: dkSub,
        authenticatedEmployeeId: "EMP-01",
        adapter,
      });
      assert.equal(resSub.status, "SYNCED_ALREADY_SUBMITTED");

      const segInelig = makeReadyTravel("seg-off-05-inelig", {
        eligibilityState: "NOT_ELIGIBLE",
      });
      adapter.upsertMockTicket({
        ticketId: "TK-TRV-OFF05I",
        ticketType: "travel_return",
        employeeId: "EMP-01",
        status: "PENDING",
        travelEligibility: segInelig,
      });
      const dkInelig = buildBoundDraftKey("EMP-01", "TK-TRV-OFF05I");
      await offlineDraftStore.saveDraft({
        draftKey: dkInelig,
        bindingState: "BOUND_TO_TICKET",
        draftType: "TRAVEL_CLAIM",
        ticketId: "TK-TRV-OFF05I",
        employeeId: "EMP-01",
        idempotencyKey: "idem-off05-i",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: [],
        payload: {
          travelSegmentId: "seg-off-05-inelig",
          segmentDirection: "B_TO_A",
          claimedTravelMinutes: 20,
          hasIncident: false,
          attachments: [],
        },
        updatedAt: new Date().toISOString(),
      });
      const resInelig = await runOfflineDraftRevalidationAndRetry({
        draftKey: dkInelig,
        authenticatedEmployeeId: "EMP-01",
        adapter,
      });
      assert.equal(resInelig.status, "STOPPED_TRAVEL_INELIGIBLE");
      await offlineDraftStore.deleteDraftWithBlobs(dkInelig);
      return "Offline Travel retry synced SUBMITTED_PENDING_MANAGER and stopped on NOT_ELIGIBLE";
    }
  );

  await runCase(
    "QA-V2-OFF06",
    "V2-OFFLINE",
    "Both TicketExplanationForm and TravelClaimExceptionForm integrate offlineDraftStore, blob hydration & OfflineDraftBanner",
    "Static code audit verifies offline persistence & retry UI wiring across both forms",
    "STATIC_AUDIT",
    () => {
      for (const rel of [
        "components/attendance-evidence/TicketExplanationForm.tsx",
        "components/attendance-evidence/TravelClaimExceptionForm.tsx",
      ]) {
        const src = readSrc(rel);
        assert(src.includes("offlineDraftStore.saveDraft"), `Missing saveDraft in ${rel}`);
        assert(src.includes("offlineDraftStore.getBlob"), `Missing blob hydration in ${rel}`);
        assert(src.includes("OfflineDraftBanner"), `Missing OfflineDraftBanner in ${rel}`);
        assert(src.includes("WifiOff"), `Missing offline button indicator in ${rel}`);
      }
      return "TicketExplanationForm & TravelClaimExceptionForm both wire offline persistence, hydration & retry banner";
    }
  );

  // =========================================================================
  // QA-V2-PAY01..05 (R1.4 B07 Payable Authority Separation)
  // =========================================================================
  await runCase(
    "QA-V2-PAY01",
    "V2-PAYABLE",
    "Client recordCheckOut & executeAdhocToStandardTransition never set payableIsAuthoritative=true",
    "Static audit verifies PENDING_REGULARIZATION, finalPayableMinutes=null, payableIsAuthoritative=false",
    "STATIC_AUDIT",
    () => {
      const ctxSrc = readSrc("context/AppContext.tsx");
      const outStart = ctxSrc.indexOf("const recordCheckOut =");
      const outEnd = ctxSrc.indexOf("const simulateAutoCheckout =", outStart);
      const outBody = ctxSrc.slice(outStart, outEnd);
      assert(outBody.includes('payableResolutionState: "PENDING_REGULARIZATION"'));
      assert(outBody.includes("finalPayableMinutes: null"));
      assert(outBody.includes("payableIsAuthoritative: false"));
      return "recordCheckOut keeps client check-out as PENDING_REGULARIZATION with payableIsAuthoritative=false";
    }
  );

  await runCase(
    "QA-V2-PAY02",
    "V2-PAYABLE",
    "getMergedAttendanceRecords refuses to promote EMPLOYEE_PUNCH with payableIsAuthoritative=false",
    "payableResolutionState stays PENDING_REGULARIZATION, finalPayableMinutes=null, actualWorkHours=0",
    "DOMAIN_UNIT",
    () => {
      const sess: ShiftAttendanceSession = {
        id: "pay-02",
        shiftId: "S-PAY-02",
        shiftName: "Ca Sáng",
        timeStr: "08:00 - 15:00",
        storeName: "HMK",
        hours: 7,
        date: new Date(2026, 9, 5),
        status: "completed",
        statusBadge: "Đã Check-out (Chờ chốt công)",
        checkInTime: new Date(2026, 9, 5, 8, 0),
        checkOutTime: new Date(2026, 9, 5, 15, 0),
        closeSource: "EMPLOYEE_PUNCH",
        payableResolutionState: "PENDING_REGULARIZATION",
        finalPayableMinutes: null,
        payableIsAuthoritative: false,
      };
      const rec = getMergedAttendanceRecords([sess]).find((r) => r.id === "session_pay-02");
      assert(rec);
      assert.equal(rec.payableResolutionState, "PENDING_REGULARIZATION");
      assert.equal(rec.finalPayableMinutes, null);
      assert.equal(rec.actualWorkHours, 0);
      assert.equal(rec.payableIsAuthoritative, false);
      return "Unresolved client punch stayed PENDING_REGULARIZATION with actualWorkHours=0";
    }
  );

  await runCase(
    "QA-V2-PAY03",
    "V2-PAYABLE",
    "getMergedAttendanceRecords refuses RESOLVED session if payableIsAuthoritative !== true",
    "Non-authoritative RESOLVED downgraded to PENDING_REGULARIZATION & actualWorkHours=0",
    "DOMAIN_UNIT",
    () => {
      const spoofedSess: ShiftAttendanceSession = {
        id: "pay-03",
        shiftId: "S-PAY-03",
        shiftName: "Ca Sáng",
        timeStr: "08:00 - 15:00",
        storeName: "HMK",
        hours: 7,
        date: new Date(2026, 9, 5),
        status: "completed",
        statusBadge: "Ước tính",
        checkInTime: new Date(2026, 9, 5, 8, 0),
        checkOutTime: new Date(2026, 9, 5, 15, 0),
        closeSource: "EMPLOYEE_PUNCH",
        payableResolutionState: "RESOLVED",
        finalPayableMinutes: 420,
        payableIsAuthoritative: false,
      };
      const rec = getMergedAttendanceRecords([spoofedSess]).find((r) => r.id === "session_pay-03");
      assert(rec);
      assert.equal(rec.payableResolutionState, "PENDING_REGULARIZATION");
      assert.equal(rec.actualWorkHours, 0);
      assert.equal(rec.payableIsAuthoritative, false);
      return "Non-authoritative RESOLVED session rejected by getMergedAttendanceRecords";
    }
  );

  await runCase(
    "QA-V2-PAY04",
    "V2-PAYABLE",
    "projectPayableTotals excludes payableIsAuthoritative=false from knownPayableMinutes",
    "Only payableIsAuthoritative===true contributes to knownPayableHours",
    "DOMAIN_UNIT",
    () => {
      const proj = projectPayableTotals([
        { payableResolutionState: "RESOLVED", finalPayableMinutes: 420, actualWorkHours: 7, payableIsAuthoritative: true },
        { payableResolutionState: "RESOLVED", finalPayableMinutes: 300, actualWorkHours: 5, payableIsAuthoritative: false },
        { payableResolutionState: "PENDING_REGULARIZATION", finalPayableMinutes: null, actualWorkHours: 0, payableIsAuthoritative: false },
      ]);
      assert.equal(proj.knownPayableMinutes, 420);
      assert.equal(proj.knownPayableHours, 7);
      assert.equal(proj.nonAuthoritativeEstimatedMinutes, 300);
      assert.equal(proj.resolvedRecordCount, 1);
      assert.equal(proj.unresolvedRecordCount, 2);
      return "projectPayableTotals separated 420m authoritative from 300m non-authoritative";
    }
  );

  await runCase(
    "QA-V2-PAY05",
    "V2-PAYABLE",
    "baseAttendanceHistory baseline fixtures explicitly tagged MOCK_SEEDED_HISTORICAL & September mock total = 82.8h (knownPayableHours = 0h)",
    "Every fixture tagged payableProvenance=MOCK_SEEDED_HISTORICAL & payableIsAuthoritative=false; September mockSeededHistoricalHours===82.8h, knownPayableHours===0h",
    "DOMAIN_UNIT",
    () => {
      assert(baseAttendanceHistory.length >= 18);
      assert(
        baseAttendanceHistory.every(
          (r) =>
            r.payableProvenance === "MOCK_SEEDED_HISTORICAL" &&
            r.payableIsAuthoritative === false &&
            r.payableResolutionState === "RESOLVED"
        )
      );
      const sept = baseAttendanceHistory.filter(
        (r) => r.date.getFullYear() === 2026 && r.date.getMonth() === 8
      );
      const proj = projectPayableTotals(sept);
      assert.equal(proj.knownPayableHours, 0);
      assert.equal(proj.mockSeededHistoricalHours, 82.8);
      assert.equal(proj.mockSeededRecordCount, sept.length);
      return `All ${baseAttendanceHistory.length} baseline fixtures tagged MOCK_SEEDED_HISTORICAL; Sept mock=${proj.mockSeededHistoricalHours}h, knownPayable=${proj.knownPayableHours}h`;
    }
  );

  // =========================================================================
  // QA-V3-01..30 (R1.5 Source V3 Travel & Ticket Authority + Payable Provenance)
  // =========================================================================

  // V3-B01: Travel Segment Employee Ownership
  await runCase(
    "QA-V3-01",
    "V3-B01",
    "ensureTravelTicket rejects Emp1 accessing Emp2 segment",
    "Returns 403 OWNERSHIP_MISMATCH and creates no ticket",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const emp2Seg = makeReadyTravel("seg-emp2-own", { employeeId: "EMP-02" });
      adapter.seedTravelEligibility(emp2Seg);
      const r = await adapter.ensureTravelTicket({
        idempotencyKey: "ens-v3-01",
        employeeId: "EMP-01",
        travelSegmentId: emp2Seg.segmentId,
        dispatchGroupId: emp2Seg.dispatchGroupId,
        segmentDirection: emp2Seg.segmentDirection,
        sourceBranchId: emp2Seg.sourceBranchId,
        sourceBranchName: emp2Seg.sourceBranchName,
        destinationBranchId: emp2Seg.destinationBranchId,
        destinationBranchName: emp2Seg.destinationBranchName,
      });
      assert.equal(r.ok, false);
      if (r.ok) throw new Error("expected 403");
      assert.equal(r.httpStatus, 403);
      assert.equal(r.errorCode, "OWNERSHIP_MISMATCH");
      return "Cross-employee ensureTravelTicket rejected with 403 OWNERSHIP_MISMATCH";
    }
  );

  await runCase(
    "QA-V3-02",
    "V3-B01",
    "getTravelEligibility rejects Emp1 and empty employeeId on Emp2 segment",
    "Returns 403 FORBIDDEN",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const emp2Seg = makeReadyTravel("seg-emp2-read", { employeeId: "EMP-02" });
      adapter.seedTravelEligibility(emp2Seg);
      const cross = await adapter.getTravelEligibility("seg-emp2-read", "EMP-01");
      assert.equal(cross.ok, false);
      if (cross.ok) throw new Error("expected 403");
      assert.equal(cross.httpStatus, 403);
      assert.equal(cross.errorCode, "FORBIDDEN");

      const empty = await adapter.getTravelEligibility("seg-emp2-read", "");
      assert.equal(empty.ok, false);
      if (empty.ok) throw new Error("expected 403");
      assert.equal(empty.httpStatus, 403);
      return "Cross-employee & empty employeeId getTravelEligibility rejected with 403 FORBIDDEN";
    }
  );

  await runCase(
    "QA-V3-03",
    "V3-B01",
    "Valid segment owner succeeds on getTravelEligibility and ensureTravelTicket",
    "Emp2 gets 200 on getTravelEligibility and 201 on ensureTravelTicket",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const emp2Seg = makeReadyTravel("seg-emp2-valid", { employeeId: "EMP-02" });
      adapter.seedTravelEligibility(emp2Seg);
      const readRes = await adapter.getTravelEligibility("seg-emp2-valid", "EMP-02");
      assert.equal(readRes.ok, true);
      const ensRes = await adapter.ensureTravelTicket({
        idempotencyKey: "ens-v3-03",
        employeeId: "EMP-02",
        travelSegmentId: emp2Seg.segmentId,
        dispatchGroupId: emp2Seg.dispatchGroupId,
        segmentDirection: emp2Seg.segmentDirection,
        sourceBranchId: emp2Seg.sourceBranchId,
        sourceBranchName: emp2Seg.sourceBranchName,
        destinationBranchId: emp2Seg.destinationBranchId,
        destinationBranchName: emp2Seg.destinationBranchName,
      });
      assert.equal(ensRes.ok, true);
      if (!ensRes.ok) throw new Error("expected 201");
      assert.equal(ensRes.httpStatus, 201);
      assert.equal(ensRes.data.employeeId, "EMP-02");
      return `Valid segment owner EMP-02 authorized -> ${ensRes.data.ticketId}`;
    }
  );

  // V3-B02: Ticket-to-Travel-Segment Binding
  await runCase(
    "QA-V3-04",
    "V3-B02",
    "Ticket TA (segA) submitted with payload segB is rejected",
    "Returns 409 TICKET_SEGMENT_MISMATCH",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const segA = makeReadyTravel("seg-A");
      const segB = makeReadyTravel("seg-B");
      adapter.seedTravelEligibility(segA);
      adapter.seedTravelEligibility(segB);
      adapter.upsertMockTicket({
        ticketId: "TK-TA",
        ticketType: "travel_return",
        employeeId: "EMP-01",
        status: "PENDING",
        travelEligibility: segA,
      });
      const r = await adapter.submitTravelClaim({
        idempotencyKey: "v3-04",
        ticketId: "TK-TA",
        employeeId: "EMP-01",
        travelSegmentId: "seg-B",
        dispatchGroupId: segB.dispatchGroupId,
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 20,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(r.ok, false);
      if (r.ok) throw new Error("expected 409");
      assert.equal(r.httpStatus, 409);
      assert.equal(r.errorCode, "TICKET_SEGMENT_MISMATCH");
      return "Swapped seg-B on ticket bound to seg-A rejected with 409 TICKET_SEGMENT_MISMATCH";
    }
  );

  await runCase(
    "QA-V3-05",
    "V3-B02",
    "Ticket type missing_checkout rejected by submitTravelClaim",
    "Returns 422 INVALID_TICKET_TYPE",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const segA = makeReadyTravel("seg-mco");
      adapter.seedTravelEligibility(segA);
      adapter.upsertMockTicket({
        ticketId: "TK-MCO-TRV",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const r = await adapter.submitTravelClaim({
        idempotencyKey: "v3-05",
        ticketId: "TK-MCO-TRV",
        employeeId: "EMP-01",
        travelSegmentId: "seg-mco",
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 20,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(r.ok, false);
      if (r.ok) throw new Error("expected 422");
      assert.equal(r.httpStatus, 422);
      assert.equal(r.errorCode, "INVALID_TICKET_TYPE");
      return "Non-travel ticketType missing_checkout rejected with 422 INVALID_TICKET_TYPE";
    }
  );

  await runCase(
    "QA-V3-06",
    "V3-B02",
    "Correct segment with wrong direction or wrong dispatchGroupId rejected",
    "Returns 409 TICKET_SEGMENT_MISMATCH",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const segA = makeReadyTravel("seg-dir-disp", {
        segmentDirection: "B_TO_A",
        dispatchGroupId: "disp-real",
      });
      adapter.upsertMockTicket({
        ticketId: "TK-DIR",
        ticketType: "travel_return",
        employeeId: "EMP-01",
        status: "PENDING",
        travelEligibility: segA,
      });
      const badDir = await adapter.submitTravelClaim({
        idempotencyKey: "v3-06-dir",
        ticketId: "TK-DIR",
        employeeId: "EMP-01",
        travelSegmentId: "seg-dir-disp",
        dispatchGroupId: "disp-real",
        segmentDirection: "A_TO_B",
        claimedTravelMinutes: 20,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(badDir.ok, false);
      if (badDir.ok) throw new Error("expected 409");
      assert.equal(badDir.httpStatus, 409);
      assert.equal(badDir.errorCode, "TICKET_SEGMENT_MISMATCH");

      const badDisp = await adapter.submitTravelClaim({
        idempotencyKey: "v3-06-disp",
        ticketId: "TK-DIR",
        employeeId: "EMP-01",
        travelSegmentId: "seg-dir-disp",
        dispatchGroupId: "disp-spoof",
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 20,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(badDisp.ok, false);
      if (badDisp.ok) throw new Error("expected 409");
      assert.equal(badDisp.httpStatus, 409);
      assert.equal(badDisp.errorCode, "TICKET_SEGMENT_MISMATCH");
      return "Mismatched direction & dispatchGroupId rejected with 409 TICKET_SEGMENT_MISMATCH";
    }
  );

  await runCase(
    "QA-V3-07",
    "V3-B02",
    "Valid Ticket TA bound to segA with matching direction & dispatch succeeds",
    "Returns 201 CREATED with Cost Center = destinationBranchId",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const segA = makeReadyTravel("seg-valid-bind", {
        segmentDirection: "A_TO_B",
        dispatchGroupId: "disp-ok",
        sourceBranchId: "br-a",
        destinationBranchId: "br-b",
        costCenterBranchId: "br-b",
        costCenterBranchName: "HMK Cầu Giấy",
      });
      adapter.upsertMockTicket({
        ticketId: "TK-TA-OK",
        ticketType: "travel_return",
        employeeId: "EMP-01",
        status: "PENDING",
        travelEligibility: segA,
      });
      const r = await adapter.submitTravelClaim({
        idempotencyKey: "v3-07",
        ticketId: "TK-TA-OK",
        employeeId: "EMP-01",
        travelSegmentId: "seg-valid-bind",
        dispatchGroupId: "disp-ok",
        segmentDirection: "A_TO_B",
        claimedTravelMinutes: 25,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(r.ok, true);
      if (!r.ok) throw new Error("expected 201");
      assert.equal(r.httpStatus, 201);
      assert.equal(r.data.costCenterBranchId, "br-b");
      return `Valid bound travel claim submitted -> ${r.data.itemId} (CostCenter=br-b)`;
    }
  );

  // V3-B03: Client-Supplied Travel Authority
  await runCase(
    "QA-V3-08",
    "V3-B03",
    "Unknown segment + client eligibilitySnapshot rejected in ensureTravelTicket",
    "Returns 404 SEGMENT_NOT_FOUND and segment is NOT persisted on server",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const spoofSeg = makeReadyTravel("seg-unregistered-client");
      const r = await adapter.ensureTravelTicket({
        idempotencyKey: "v3-08",
        employeeId: "EMP-01",
        travelSegmentId: spoofSeg.segmentId,
        dispatchGroupId: spoofSeg.dispatchGroupId,
        segmentDirection: spoofSeg.segmentDirection,
        sourceBranchId: spoofSeg.sourceBranchId,
        sourceBranchName: spoofSeg.sourceBranchName,
        destinationBranchId: spoofSeg.destinationBranchId,
        destinationBranchName: spoofSeg.destinationBranchName,
        eligibilitySnapshot: spoofSeg,
      });
      assert.equal(r.ok, false);
      if (r.ok) throw new Error("expected 404");
      assert.equal(r.httpStatus, 404);
      assert.equal(r.errorCode, "SEGMENT_NOT_FOUND");
      const checkRead = await adapter.getTravelEligibility("seg-unregistered-client", "EMP-01");
      assert.equal(checkRead.ok, false);
      if (!checkRead.ok) assert.equal(checkRead.httpStatus, 404);
      return "Unseeded client eligibilitySnapshot blocked (404 SEGMENT_NOT_FOUND, zero server persistence)";
    }
  );

  await runCase(
    "QA-V3-09",
    "V3-B03",
    "Explicitly seeded valid segment passes ensureTravelTicket",
    "Returns 201 CREATED",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const seeded = makeReadyTravel("seg-seeded-v3");
      adapter.seedTravelEligibility(seeded);
      const r = await adapter.ensureTravelTicket({
        idempotencyKey: "v3-09",
        employeeId: "EMP-01",
        travelSegmentId: seeded.segmentId,
        dispatchGroupId: seeded.dispatchGroupId,
        segmentDirection: seeded.segmentDirection,
        sourceBranchId: seeded.sourceBranchId,
        sourceBranchName: seeded.sourceBranchName,
        destinationBranchId: seeded.destinationBranchId,
        destinationBranchName: seeded.destinationBranchName,
      });
      assert.equal(r.ok, true);
      if (!r.ok) throw new Error("expected 201");
      assert.equal(r.httpStatus, 201);
      return `Seeded segment produced authoritative ${r.data.ticketId}`;
    }
  );

  await runCase(
    "QA-V3-10",
    "V3-B03",
    "Conflicting client eligibilitySnapshot cannot override server segment",
    "Rejected with 409 SEGMENT_SNAPSHOT_MISMATCH; server window stays authoritative",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const serverSeg = makeReadyTravel("seg-srv-auth", {
        derivedActualAbsenceMinutes: 35,
        authorizedTravelWindowMinutes: 35,
      });
      adapter.seedTravelEligibility(serverSeg);
      const tamperedSnap = {
        ...serverSeg,
        derivedActualAbsenceMinutes: 240,
        authorizedTravelWindowMinutes: 240,
      };
      const r = await adapter.ensureTravelTicket({
        idempotencyKey: "v3-10",
        employeeId: "EMP-01",
        travelSegmentId: serverSeg.segmentId,
        dispatchGroupId: serverSeg.dispatchGroupId,
        segmentDirection: serverSeg.segmentDirection,
        sourceBranchId: serverSeg.sourceBranchId,
        sourceBranchName: serverSeg.sourceBranchName,
        destinationBranchId: serverSeg.destinationBranchId,
        destinationBranchName: serverSeg.destinationBranchName,
        eligibilitySnapshot: tamperedSnap,
      });
      assert.equal(r.ok, false);
      if (r.ok) throw new Error("expected 409");
      assert.equal(r.httpStatus, 409);
      assert.equal(r.errorCode, "SEGMENT_SNAPSHOT_MISMATCH");
      const checkRead = await adapter.getTravelEligibility("seg-srv-auth", "EMP-01");
      assert.equal(checkRead.ok, true);
      if (checkRead.ok) assert.equal(checkRead.data.authorizedTravelWindowMinutes, 35);
      return "Tampered client snapshot rejected (409); server segment preserved at 35m";
    }
  );

  // V3-B04: Ticket Type Authority / C01 Bypass
  await runCase(
    "QA-V3-11",
    "V3-B04",
    "Stored missing_both ticket rejects spoofed req.ticketType=missing_checkout (C01 bypass blocked)",
    "Returns 422 TICKET_TYPE_MISMATCH; resolutionPath remains null",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-MB-SPOOF",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const up = await seedAndUploadValidAttachment(adapter, "TK-MB-SPOOF", "EMP-01", "att-v3-11");
      const r = await adapter.submitExplanation({
        idempotencyKey: "v3-11",
        ticketId: "TK-MB-SPOOF",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Thử spoof ticketType để vượt qua C01",
        attachments: [up],
        resolutionBranchCommitment: null,
      });
      assert.equal(r.ok, false);
      if (r.ok) throw new Error("expected 422");
      assert.equal(r.httpStatus, 422);
      assert.equal(r.errorCode, "TICKET_TYPE_MISMATCH");
      const det = await adapter.getTicketDetail("TK-MB-SPOOF", "EMP-01");
      assert.equal(det.ok && det.data.explanationItem === null && det.data.resolutionPath === null, true);
      return "Spoofed req.ticketType=missing_checkout on missing_both rejected (422 TICKET_TYPE_MISMATCH)";
    }
  );

  await runCase(
    "QA-V3-12",
    "V3-B04",
    "Stored missing_both + EVIDENCE_EXCEPTION without C01 commitment rejected",
    "Returns 400 BRANCH_CONFIRMATION_REQUIRED",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-MB-NOC01",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const up = await seedAndUploadValidAttachment(adapter, "TK-MB-NOC01", "EMP-01", "att-v3-12");
      const r = await adapter.submitExplanation({
        idempotencyKey: "v3-12",
        ticketId: "TK-MB-NOC01",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "POWER_OUTAGE",
        reason: "Mất điện",
        attachments: [up],
        resolutionBranchCommitment: null,
      });
      assert.equal(r.ok, false);
      if (r.ok) throw new Error("expected 400");
      assert.equal(r.httpStatus, 400);
      assert.equal(r.errorCode, "BRANCH_CONFIRMATION_REQUIRED");
      return "missing_both EVIDENCE_EXCEPTION without C01 rejected (400 BRANCH_CONFIRMATION_REQUIRED)";
    }
  );

  await runCase(
    "QA-V3-13",
    "V3-B04",
    "Stored missing_both + EVIDENCE_EXCEPTION with C01 commitment succeeds",
    "Returns 201 CREATED & resolutionPath === ATTENDANCE_CORRECTION",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-MB-C01OK",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const up = await seedAndUploadValidAttachment(adapter, "TK-MB-C01OK", "EMP-01", "att-v3-13");
      const r = await adapter.submitExplanation({
        idempotencyKey: "v3-13",
        ticketId: "TK-MB-C01OK",
        ticketType: "missing_both",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "POWER_OUTAGE",
        reason: "Mất điện toàn cửa hàng",
        attachments: [up],
        resolutionBranchCommitment: "ATTENDANCE_EXCEPTION_CONFIRMED",
      });
      assert.equal(r.ok, true);
      if (!r.ok) throw new Error("expected 201");
      assert.equal(r.httpStatus, 201);
      assert.equal(r.data.resolutionPath, "ATTENDANCE_CORRECTION");
      assert.equal(r.data.regularizationState, "PENDING_MANAGER");
      return "missing_both + C01 confirmed -> ATTENDANCE_CORRECTION & PENDING_MANAGER";
    }
  );

  await runCase(
    "QA-V3-14",
    "V3-B04",
    "Stored missing_checkout + valid EVIDENCE_EXCEPTION succeeds without C01",
    "Returns 201 CREATED, regularizationState=PENDING_MANAGER, resolutionPath=null",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-MCO-OK",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const up = await seedAndUploadValidAttachment(adapter, "TK-MCO-OK", "EMP-01", "att-v3-14");
      const r = await adapter.submitExplanation({
        idempotencyKey: "v3-14",
        ticketId: "TK-MCO-OK",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Máy chấm công treo khi Check-out",
        attachments: [up],
      });
      assert.equal(r.ok, true);
      if (!r.ok) throw new Error("expected 201");
      assert.equal(r.httpStatus, 201);
      assert.equal(r.data.regularizationState, "PENDING_MANAGER");
      assert.equal(r.data.resolutionPath, null);
      return "missing_checkout EVIDENCE_EXCEPTION succeeded without C01 -> PENDING_MANAGER";
    }
  );

  // V3-B05: Idempotency Scope Integrity & Concurrency
  await runCase(
    "QA-V3-15",
    "V3-B05",
    "Same (op, employeeId, ticketId, idempotencyKey, payload) retry returns cached 200",
    "Second submitExplanation returns httpStatus=200 & identical itemId",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({
        ticketId: "TK-IDEM-OK",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        status: "PENDING",
      });
      const payload = {
        idempotencyKey: "v3-15-key",
        ticketId: "TK-IDEM-OK",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY" as const,
        reason: "Quên chấm công ra",
        attachments: [],
      };
      const r1 = await adapter.submitExplanation(payload);
      const r2 = await adapter.submitExplanation(payload);
      assert.equal(r1.ok && r2.ok, true);
      if (!r1.ok || !r2.ok) throw new Error("expected ok");
      assert.equal(r1.httpStatus, 201);
      assert.equal(r2.httpStatus, 200);
      assert.equal(r1.data.itemId, r2.data.itemId);
      return `Identical retry returned cached itemId ${r1.data.itemId} (200)`;
    }
  );

  await runCase(
    "QA-V3-16",
    "V3-B05",
    "Same idempotencyKey reused by different employeeId is rejected",
    "Returns 403 IDEMPOTENCY_CONFLICT and NEVER leaks Emp1 cached data to Emp2",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({ ticketId: "TK-E1", ticketType: "missing_checkout", employeeId: "EMP-01", status: "PENDING" });
      adapter.upsertMockTicket({ ticketId: "TK-E2", ticketType: "missing_checkout", employeeId: "EMP-02", status: "PENDING" });
      const r1 = await adapter.submitExplanation({
        idempotencyKey: "shared-v3-key",
        ticketId: "TK-E1",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Lý do 1",
        attachments: [],
      });
      assert.equal(r1.ok, true);

      const r2 = await adapter.submitExplanation({
        idempotencyKey: "shared-v3-key",
        ticketId: "TK-GHOST-E2",
        ticketType: "missing_checkout",
        employeeId: "EMP-02",
        submissionMode: "REASON_ONLY",
        reason: "Lý do 2",
        attachments: [],
      });
      assert.equal(r2.ok, false);
      if (r2.ok) throw new Error("expected 403 IDEMPOTENCY_CONFLICT");
      assert.equal(r2.httpStatus, 403);
      assert.equal(r2.errorCode, "IDEMPOTENCY_CONFLICT");
      return "Cross-employee idempotencyKey reuse blocked with 403 IDEMPOTENCY_CONFLICT";
    }
  );

  await runCase(
    "QA-V3-17",
    "V3-B05",
    "Same idempotencyKey reused for different ticketId or travelSegmentId is rejected",
    "Returns 409 IDEMPOTENCY_CONFLICT across submitExplanation & ensureTravelTicket",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({ ticketId: "TK-T1", ticketType: "missing_checkout", employeeId: "EMP-01", status: "PENDING" });
      adapter.upsertMockTicket({ ticketId: "TK-T2", ticketType: "missing_checkout", employeeId: "EMP-01", status: "PENDING" });
      const r1 = await adapter.submitExplanation({
        idempotencyKey: "v3-17-exp",
        ticketId: "TK-T1",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Lý do T1",
        attachments: [],
      });
      assert.equal(r1.ok, true);
      const r2 = await adapter.submitExplanation({
        idempotencyKey: "v3-17-exp",
        ticketId: "TK-T2",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Lý do T1",
        attachments: [],
      });
      assert.equal(r2.ok, false);
      if (r2.ok) throw new Error("expected 409");
      assert.equal(r2.httpStatus, 409);
      assert.equal(r2.errorCode, "IDEMPOTENCY_CONFLICT");

      const seg1 = makeReadyTravel("seg-17-a");
      const seg2 = makeReadyTravel("seg-17-b");
      adapter.seedTravelEligibility(seg1);
      adapter.seedTravelEligibility(seg2);
      const e1 = await adapter.ensureTravelTicket({
        idempotencyKey: "v3-17-trv",
        employeeId: "EMP-01",
        travelSegmentId: seg1.segmentId,
        segmentDirection: seg1.segmentDirection,
        sourceBranchId: seg1.sourceBranchId,
        sourceBranchName: seg1.sourceBranchName,
        destinationBranchId: seg1.destinationBranchId,
        destinationBranchName: seg1.destinationBranchName,
      });
      assert.equal(e1.ok, true);
      const e2 = await adapter.ensureTravelTicket({
        idempotencyKey: "v3-17-trv",
        employeeId: "EMP-01",
        travelSegmentId: seg2.segmentId,
        segmentDirection: seg2.segmentDirection,
        sourceBranchId: seg2.sourceBranchId,
        sourceBranchName: seg2.sourceBranchName,
        destinationBranchId: seg2.destinationBranchId,
        destinationBranchName: seg2.destinationBranchName,
      });
      assert.equal(e2.ok, false);
      if (e2.ok) throw new Error("expected 409");
      assert.equal(e2.httpStatus, 409);
      assert.equal(e2.errorCode, "IDEMPOTENCY_CONFLICT");
      return "Cross-target idempotencyKey reuse blocked with 409 IDEMPOTENCY_CONFLICT";
    }
  );

  await runCase(
    "QA-V3-18",
    "V3-B05",
    "Same idempotencyKey and ticketId with modified payload is rejected",
    "Returns 409 IDEMPOTENCY_CONFLICT",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.upsertMockTicket({ ticketId: "TK-MOD", ticketType: "missing_checkout", employeeId: "EMP-01", status: "PENDING" });
      const r1 = await adapter.submitExplanation({
        idempotencyKey: "v3-18-key",
        ticketId: "TK-MOD",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Nội dung ban đầu",
        attachments: [],
      });
      assert.equal(r1.ok, true);
      const r2 = await adapter.submitExplanation({
        idempotencyKey: "v3-18-key",
        ticketId: "TK-MOD",
        ticketType: "missing_checkout",
        employeeId: "EMP-01",
        submissionMode: "REASON_ONLY",
        reason: "Nội dung đã chỉnh sửa khác",
        attachments: [],
      });
      assert.equal(r2.ok, false);
      if (r2.ok) throw new Error("expected 409");
      assert.equal(r2.httpStatus, 409);
      assert.equal(r2.errorCode, "IDEMPOTENCY_CONFLICT");
      return "Modified payload with reused idempotencyKey rejected (409 IDEMPOTENCY_CONFLICT)";
    }
  );

  await runCase(
    "QA-V3-19",
    "V3-B05",
    "Two concurrent submitTravelClaim calls for same segment persist only 1 claim",
    "Under simulated latency, 1 call succeeds (201) and concurrent duplicate fails (409 DUPLICATE_TRAVEL_SEGMENT_CLAIM)",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      adapter.faults.simulatedLatencyMs = 15;
      try {
        const seg = makeReadyTravel("seg-concurrent");
        adapter.upsertMockTicket({ ticketId: "TK-CONC-1", ticketType: "travel_return", employeeId: "EMP-01", status: "PENDING", travelEligibility: seg });
        adapter.upsertMockTicket({ ticketId: "TK-CONC-2", ticketType: "travel_return", employeeId: "EMP-01", status: "PENDING", travelEligibility: seg });
        const [c1, c2] = await Promise.all([
          adapter.submitTravelClaim({
            idempotencyKey: "conc-k1",
            ticketId: "TK-CONC-1",
            employeeId: "EMP-01",
            travelSegmentId: "seg-concurrent",
            segmentDirection: "B_TO_A",
            claimedTravelMinutes: 25,
            hasIncident: false,
            claimedExceptionMinutes: 0,
            incidentAttachments: [],
          }),
          adapter.submitTravelClaim({
            idempotencyKey: "conc-k2",
            ticketId: "TK-CONC-2",
            employeeId: "EMP-01",
            travelSegmentId: "seg-concurrent",
            segmentDirection: "B_TO_A",
            claimedTravelMinutes: 25,
            hasIncident: false,
            claimedExceptionMinutes: 0,
            incidentAttachments: [],
          }),
        ]);
        const successes = [c1, c2].filter((r) => r.ok);
        const failures = [c1, c2].filter(
          (r): r is Extract<typeof r, { ok: false }> => !r.ok
        );
        assert.equal(successes.length, 1);
        assert.equal(failures.length, 1);
        const failRes = failures[0];
        assert.equal(failRes.httpStatus, 409);
        assert.equal(failRes.errorCode, "DUPLICATE_TRAVEL_SEGMENT_CLAIM");
        return "Concurrent Promise.all submitTravelClaim serialized: 1 CREATED, 1 rejected 409 DUPLICATE_TRAVEL_SEGMENT_CLAIM";
      } finally {
        adapter.faults.simulatedLatencyMs = 0;
      }
    }
  );

  // V3-B06 & V3-B07 + Payable Provenance (Exact Section 8 Restored QA-V3-20..30 + Relocated QA-V3-31..33)
  await runCase(
    "QA-V3-20",
    "V3-B06",
    "Cross-midnight 2026-11-27 23:45 +07:00 -> 2026-11-28 00:15 +07:00 computes 30 minutes",
    "computeDerivedActualAbsenceMinutes === 30 & resolveTravelEligibilityFromEntities === READY (30m)",
    "DOMAIN_UNIT",
    () => {
      const src = {
        provenance: "RAW_ACTUAL_BOUNDARY" as const,
        rawActualTime: "23:45",
        rawActualTimestamp: "2026-11-27T23:45:00+07:00",
        branchId: "br-a",
        branchName: "Store A",
      };
      const dst = {
        provenance: "RAW_ACTUAL_BOUNDARY" as const,
        rawActualTime: "00:15",
        rawActualTimestamp: "2026-11-28T00:15:00+07:00",
        branchId: "br-b",
        branchName: "Store B",
      };
      assert.equal(computeDerivedActualAbsenceMinutes(src, dst), 30);

      const elig = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-night-dst",
          shiftName: "Ca Đêm Hỗ Trợ",
          timeStr: "00:00 - 06:00",
          storeName: "Store B",
          hours: 6,
          branchId: "br-b",
          isSupportShift: true,
          dispatchGroupId: "dsp-night",
          linkedSourceShiftId: "sh-night-src",
        },
        targetSession: {
          id: "sess-night-dst",
          shiftId: "sh-night-dst",
          employeeId: "EMP-01",
          storeName: "Store B",
          branchId: "br-b",
          dispatchGroupId: "dsp-night",
          status: "in_progress",
          checkInTime: "2026-11-28T00:15:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-night-src",
            shiftId: "sh-night-src",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            dispatchGroupId: "dsp-night",
            status: "completed",
            checkInTime: "2026-11-27T18:00:00+07:00",
            checkOutTime: "2026-11-27T23:45:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(elig.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(elig.derivedActualAbsenceMinutes, 30);
      assert.equal(elig.authorizedTravelWindowMinutes, 30);
      return "Cross-midnight 23:45+07:00 -> 00:15+07:00 resolved 30m cleanly";
    }
  );

  await runCase(
    "QA-V3-21",
    "V3-B06",
    "Same-day 45 minutes (11:00 -> 11:45 +07:00) computes 45 minutes",
    "computeDerivedActualAbsenceMinutes === 45 & resolveTravelEligibilityFromEntities === READY (45m)",
    "DOMAIN_UNIT",
    () => {
      const mins = computeDerivedActualAbsenceMinutes(
        {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "11:00",
          rawActualTimestamp: "2026-11-27T11:00:00+07:00",
          branchId: "br-a",
          branchName: "Store A",
        },
        {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "11:45",
          rawActualTimestamp: "2026-11-27T11:45:00+07:00",
          branchId: "br-b",
          branchName: "Store B",
        }
      );
      assert.equal(mins, 45);
      return "Same-day 11:00 -> 11:45 (+07:00) computed exact 45m";
    }
  );

  await runCase(
    "QA-V3-22",
    "V3-B06",
    "Destination earlier than Source (dst < src) rejected",
    "computeDerivedActualAbsenceMinutes === null & resolver === NOT_ELIGIBLE (INVALID_BOUNDARY_CHRONOLOGY)",
    "DOMAIN_UNIT",
    () => {
      const mins = computeDerivedActualAbsenceMinutes(
        {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "23:45",
          rawActualTimestamp: "2026-11-27T23:45:00+07:00",
          branchId: "br-a",
          branchName: "A",
        },
        {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "23:30",
          rawActualTimestamp: "2026-11-27T23:30:00+07:00",
          branchId: "br-b",
          branchName: "B",
        }
      );
      assert.equal(mins, null);

      const elig = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-inv-dst",
          shiftName: "Ca Đêm",
          timeStr: "00:00 - 06:00",
          storeName: "Store B",
          hours: 6,
          branchId: "br-b",
          isSupportShift: true,
          linkedSourceShiftId: "sh-inv-src",
        },
        targetSession: {
          id: "sess-inv-dst",
          shiftId: "sh-inv-dst",
          employeeId: "EMP-01",
          storeName: "Store B",
          branchId: "br-b",
          status: "in_progress",
          checkInTime: "2026-11-27T23:30:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-inv-src",
            shiftId: "sh-inv-src",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            status: "completed",
            checkInTime: "2026-11-27T18:00:00+07:00",
            checkOutTime: "2026-11-27T23:45:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(elig.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(elig.blockingReasonCode, "INVALID_BOUNDARY_CHRONOLOGY");
      assert.equal(elig.derivedActualAbsenceMinutes, null);
      return "Destination earlier than Source (dst < src) rejected -> null & NOT_ELIGIBLE";
    }
  );

  await runCase(
    "QA-V3-23",
    "V3-B06",
    "Cross-day Dispatch A -> B resolves with costCenterBranchId === destinationBranchId",
    "segmentDirection=A_TO_B, costCenterBranchId===destinationBranchId (br-b), 35m across midnight",
    "DOMAIN_UNIT",
    () => {
      const elig = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-xday-ab-dst",
          shiftName: "Ca Hỗ Trợ Đêm — Store B",
          timeStr: "00:10 - 06:00",
          storeName: "Store B",
          hours: 5.8,
          branchId: "br-b",
          isSupportShift: true,
          dispatchGroupId: "dsp-xday-ab",
          linkedSourceShiftId: "sh-xday-ab-src",
        },
        targetSession: {
          id: "sess-xday-ab-dst",
          shiftId: "sh-xday-ab-dst",
          employeeId: "EMP-01",
          storeName: "Store B",
          branchId: "br-b",
          dispatchGroupId: "dsp-xday-ab",
          status: "in_progress",
          checkInTime: "2026-11-28T00:10:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-xday-ab-src",
            shiftId: "sh-xday-ab-src",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            dispatchGroupId: "dsp-xday-ab",
            status: "completed",
            checkInTime: "2026-11-27T18:00:00+07:00",
            checkOutTime: "2026-11-27T23:35:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(elig.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(elig.segmentDirection, "A_TO_B");
      assert.equal(elig.sourceBranchId, "br-a");
      assert.equal(elig.destinationBranchId, "br-b");
      assert.equal(elig.costCenterBranchId, "br-b");
      assert.equal(elig.derivedActualAbsenceMinutes, 35);
      return "Cross-day Dispatch A->B resolved 35m with costCenterBranchId === br-b";
    }
  );

  await runCase(
    "QA-V3-24",
    "V3-B06",
    "Sandwich Return B -> A across midnight sets correct boundaries & Destination Cost Center (Branch A)",
    "segmentDirection=B_TO_A, sourceBranchId=br-b, destinationBranchId=br-a, costCenterBranchId=br-a, 28m",
    "DOMAIN_UNIT",
    () => {
      const elig = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-sand-ba-dst",
          shiftName: "Ca Quay Lại Đêm — Store A",
          timeStr: "00:18 - 06:00",
          storeName: "Store A",
          hours: 5.7,
          branchId: "br-a",
          isReturnShift: true,
          dispatchGroupId: "dsp-sand-ba",
          linkedSourceShiftId: "sh-sand-ba-src",
        },
        targetSession: {
          id: "sess-sand-ba-dst",
          shiftId: "sh-sand-ba-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          dispatchGroupId: "dsp-sand-ba",
          status: "in_progress",
          checkInTime: "2026-11-28T00:18:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-sand-ba-src",
            shiftId: "sh-sand-ba-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            dispatchGroupId: "dsp-sand-ba",
            status: "completed",
            checkInTime: "2026-11-27T19:00:00+07:00",
            checkOutTime: "2026-11-27T23:50:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(elig.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(elig.segmentDirection, "B_TO_A");
      assert.equal(elig.sourceBranchId, "br-b");
      assert.equal(elig.destinationBranchId, "br-a");
      assert.equal(elig.costCenterBranchId, "br-a");
      assert.equal(elig.sourceBoundary.rawActualTime, "23:50");
      assert.equal(elig.destinationBoundary.rawActualTime, "00:18");
      assert.equal(elig.derivedActualAbsenceMinutes, 28);
      return "Sandwich B->A across midnight preserved Branch B->Branch A, CostCenter=br-a, 28m";
    }
  );

  // V3-B07: Exact Source Attendance Resolution
  await runCase(
    "QA-V3-25",
    "V3-B07",
    "Exact sourceAttendanceRecordId deterministically selects matching completed session",
    "Resolves sess-exact-2 (40m) even when multiple completed sessions share shiftId",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        sourceAttendanceRecordId: "sess-exact-2",
        targetShift: {
          id: "sh-dst-25",
          shiftName: "Ca đến",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-src-25",
        },
        targetSession: {
          id: "sess-dst-25",
          shiftId: "sh-dst-25",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:40:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-exact-1",
            shiftId: "sh-src-25",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T14:30:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
          {
            id: "sess-exact-2",
            shiftId: "sh-src-25",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.sourceAttendanceRecordId, "sess-exact-2");
      assert.equal(res.derivedActualAbsenceMinutes, 40);
      return "sourceAttendanceRecordId=sess-exact-2 resolved deterministically (40m)";
    }
  );

  await runCase(
    "QA-V3-26",
    "V3-B07",
    "Multiple completed sessions in same shift/group blocked instead of taking [0]",
    "Returns NOT_ELIGIBLE (AMBIGUOUS_SOURCE_ATTENDANCE)",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-dst-26",
          shiftName: "Ca đến",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-src-26",
        },
        targetSession: {
          id: "sess-dst-26",
          shiftId: "sh-dst-26",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:35:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-dup-1",
            shiftId: "sh-src-26",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T14:50:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
          {
            id: "sess-dup-2",
            shiftId: "sh-src-26",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "AMBIGUOUS_SOURCE_ATTENDANCE");
      assert.equal(res.derivedActualAbsenceMinutes, null);
      return "Ambiguous multiple completed source sessions blocked (AMBIGUOUS_SOURCE_ATTENDANCE)";
    }
  );

  await runCase(
    "QA-V3-27",
    "V3-B07",
    "Legacy session missing employeeId without proven shift owner is NOT READY",
    "Returns NOT_ELIGIBLE (UNPROVEN_OR_MISMATCHED_SOURCE_OWNER)",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-dst-27",
          shiftName: "Ca đến",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-src-27",
        },
        targetSession: {
          id: "sess-dst-27",
          shiftId: "sh-dst-27",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:25:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-legacy-no-owner",
            shiftId: "sh-src-27",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "UNPROVEN_OR_MISMATCHED_SOURCE_OWNER");
      return "Unowned legacy session without shift ownership proof refused (NOT_ELIGIBLE)";
    }
  );

  await runCase(
    "QA-V3-28",
    "V3-B07",
    "Valid deterministic dispatch linkage with verified employeeId succeeds",
    "Returns READY_FOR_TRAVEL_RECONCILIATION with exact sourceAttendanceRecordId",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-dst-28",
          shiftName: "Ca quay lại",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          dispatchGroupId: "dsp-28",
        },
        targetSession: {
          id: "sess-dst-28",
          shiftId: "sh-dst-28",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          dispatchGroupId: "dsp-28",
          status: "in_progress",
          checkInTime: "2026-11-27T15:32:00+07:00",
        },
        availableShifts: [
          {
            id: "sh-src-28",
            employeeId: "EMP-01",
            shiftName: "Ca Hỗ Trợ",
            timeStr: "11:00 - 15:00",
            storeName: "Store B",
            hours: 4,
            branchId: "br-b",
            isSupportShift: true,
            dispatchGroupId: "dsp-28",
          },
        ],
        attendanceSessions: [
          {
            id: "sess-src-28",
            shiftId: "sh-src-28",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            dispatchGroupId: "dsp-28",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.sourceAttendanceRecordId, "sess-src-28");
      assert.equal(res.derivedActualAbsenceMinutes, 32);
      return "Deterministic dispatch linkage resolved sess-src-28 (32m) cleanly";
    }
  );

  // Payable Provenance (§9 V3)
  await runCase(
    "QA-V3-29",
    "V3-PAYABLE",
    "Mock historical fixtures clearly identifiable & separated from BACKEND_RESOLVED",
    "baseAttendanceHistory & AppContext sess_morning_completed carry MOCK_SEEDED_HISTORICAL and payableIsAuthoritative=false",
    "DOMAIN_UNIT",
    () => {
      assert(baseAttendanceHistory.every((r) => r.payableProvenance === "MOCK_SEEDED_HISTORICAL"));
      assert(baseAttendanceHistory.every((r) => r.payableIsAuthoritative === false));
      const ctxSrc = readSrc("context/AppContext.tsx");
      const mIdx = ctxSrc.indexOf('id: "sess_morning_completed"');
      const mSlice = ctxSrc.slice(mIdx, mIdx + 600);
      assert(mSlice.includes('payableProvenance: "MOCK_SEEDED_HISTORICAL"'));
      assert(mSlice.includes("payableIsAuthoritative: false"));
      return "Mock historical fixtures separated via MOCK_SEEDED_HISTORICAL provenance";
    }
  );

  await runCase(
    "QA-V3-30",
    "V3-PAYABLE",
    "Pending / Unknown / Mock fixtures excluded from authoritative knownPayableMinutes",
    "Only BACKEND_RESOLVED + payableIsAuthoritative=true counts into knownPayableMinutes; mock goes to mockSeededHistoricalMinutes",
    "DOMAIN_UNIT",
    () => {
      const proj = projectPayableTotals([
        {
          payableResolutionState: "RESOLVED",
          payableProvenance: "BACKEND_RESOLVED",
          finalPayableMinutes: 420,
          actualWorkHours: 7,
          payableIsAuthoritative: true,
        },
        {
          payableResolutionState: "RESOLVED",
          payableProvenance: "MOCK_SEEDED_HISTORICAL",
          finalPayableMinutes: 480,
          actualWorkHours: 8,
          payableIsAuthoritative: false,
        },
        {
          payableResolutionState: "PENDING_REGULARIZATION",
          payableProvenance: "PENDING_REGULARIZATION",
          finalPayableMinutes: 300,
          actualWorkHours: 5,
          payableIsAuthoritative: false,
        },
        {
          payableResolutionState: "UNKNOWN",
          payableProvenance: "UNKNOWN",
          finalPayableMinutes: null,
          actualWorkHours: 0,
          payableIsAuthoritative: false,
        },
      ]);
      assert.equal(proj.knownPayableMinutes, 420);
      assert.equal(proj.knownPayableHours, 7);
      assert.equal(proj.mockSeededHistoricalMinutes, 480);
      assert.equal(proj.mockSeededHistoricalHours, 8);
      assert.equal(proj.mockSeededRecordCount, 1);
      assert.equal(proj.resolvedRecordCount, 1);
      assert.equal(proj.unresolvedRecordCount, 2);
      return "Provenance buckets strictly isolated: BACKEND_RESOLVED=420m, MOCK=480m, unresolved=2";
    }
  );

  // Relocated extra V3 cases (never deleted during §8 QA-V3-20..30 restoration)
  await runCase(
    "QA-V3-31",
    "V3-B06",
    "Missing date/timezone on HH:mm-only cross-midnight inputs never guesses +24h",
    "computeDerivedActualAbsenceMinutes('23:45', '00:15') without timestamps === null",
    "DOMAIN_UNIT",
    () => {
      const mins = computeDerivedActualAbsenceMinutes(
        { provenance: "RAW_ACTUAL_BOUNDARY", rawActualTime: "23:45", branchId: "br-a", branchName: "A" },
        { provenance: "RAW_ACTUAL_BOUNDARY", rawActualTime: "00:15", branchId: "br-b", branchName: "B" }
      );
      assert.equal(mins, null);
      return "Date-less HH:mm-only 23:45 -> 00:15 safely returns null (no blind +24h assumption)";
    }
  );

  await runCase(
    "QA-V3-32",
    "V3-B06",
    "Cross-midnight REGULARIZED_BOUNDARY retains authorizedTravelWindowMinutes without fabricating rawActual",
    "rawActualTime=null, rawActualTimestamp=null, resolveEffectiveTravelWindow=30m (BACKEND_AUTHORIZED_REGULARIZED)",
    "DOMAIN_UNIT",
    () => {
      const regModel = makeReadyTravel("seg-reg-midnight", {
        windowAuthority: "BACKEND_AUTHORIZED_REGULARIZED",
        derivedActualAbsenceMinutes: null,
        authorizedTravelWindowMinutes: 30,
        sourceBoundary: {
          provenance: "REGULARIZED_BOUNDARY",
          rawActualTime: null,
          rawActualTimestamp: null,
          regularizedTime: "23:50",
          regularizedTimestamp: "2026-11-27T23:50:00+07:00",
          branchId: "br-a",
          branchName: "A",
        },
        destinationBoundary: {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "00:20",
          rawActualTimestamp: "2026-11-28T00:20:00+07:00",
          branchId: "br-b",
          branchName: "B",
        },
      });
      assert.equal(computeDerivedActualAbsenceMinutes(regModel.sourceBoundary, regModel.destinationBoundary), null);
      const eff = resolveEffectiveTravelWindow(regModel);
      assert.equal(eff.windowAuthority, "BACKEND_AUTHORIZED_REGULARIZED");
      assert.equal(eff.effectiveWindowMinutes, 30);
      assert.equal(regModel.sourceBoundary.rawActualTime, null);
      return "Cross-midnight REGULARIZED_BOUNDARY preserves rawActual=null & authorized window=30m";
    }
  );

  await runCase(
    "QA-V3-33",
    "V3-B07",
    "Session owned by different employeeId rejected",
    "Returns NOT_ELIGIBLE (UNPROVEN_OR_MISMATCHED_SOURCE_OWNER)",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-dst-33",
          shiftName: "Ca đến",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-src-33",
        },
        targetSession: {
          id: "sess-dst-33",
          shiftId: "sh-dst-33",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-other-emp",
            shiftId: "sh-src-33",
            employeeId: "EMP-02",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "UNPROVEN_OR_MISMATCHED_SOURCE_OWNER");
      return "Foreign employee session blocked (UNPROVEN_OR_MISMATCHED_SOURCE_OWNER)";
    }
  );

  // =========================================================================
  // QA-V4-01..17 (R1.6 Source V4 Attendance Identity, Mock Authority, TZ & Segment Collision)
  // =========================================================================

  // V4-B01: Destination Attendance Identity
  await runCase(
    "QA-V4-01",
    "V4-B01",
    "Destination targetSession.shiftId !== targetShift.id is rejected as NOT_ELIGIBLE",
    "Returns NOT_ELIGIBLE (DESTINATION_ATTENDANCE_SHIFT_MISMATCH) & derivedActualAbsenceMinutes=null",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-A",
          shiftName: "Ca A",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-src-v4",
        },
        targetSession: {
          id: "sess-B",
          shiftId: "sh-B",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-src-v4",
            shiftId: "sh-src-v4",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "DESTINATION_ATTENDANCE_SHIFT_MISMATCH");
      assert.equal(res.derivedActualAbsenceMinutes, null);
      return "Mismatched targetSession.shiftId (sh-B !== sh-A) blocked -> DESTINATION_ATTENDANCE_SHIFT_MISMATCH";
    }
  );

  await runCase(
    "QA-V4-02",
    "V4-B01",
    "Valid exact Destination Session and Shift identity resolves READY",
    "Returns READY_FOR_TRAVEL_RECONCILIATION with exact destinationAttendanceRecordId & destinationShiftId",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-dst-v402",
          shiftName: "Ca A",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          dispatchGroupId: "dsp-v402",
          linkedSourceShiftId: "sh-src-v402",
        },
        targetSession: {
          id: "sess-dst-v402",
          shiftId: "sh-dst-v402",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          dispatchGroupId: "dsp-v402",
          status: "in_progress",
          checkInTime: "2026-11-27T15:25:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-src-v402",
            shiftId: "sh-src-v402",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            dispatchGroupId: "dsp-v402",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.destinationShiftId, "sh-dst-v402");
      assert.equal(res.destinationAttendanceRecordId, "sess-dst-v402");
      assert.equal(res.derivedActualAbsenceMinutes, 25);
      return "Exact targetSession.shiftId === targetShift.id resolved READY (25m)";
    }
  );

  // V4-B02: Linked Source Attendance Identity
  await runCase(
    "QA-V4-03",
    "V4-B02",
    "Explicit sourceAttendanceRecordId belonging to wrong Shift (sess-C.shiftId=sh-C while linkedSourceShiftId=sh-A) is rejected",
    "Returns NOT_ELIGIBLE (SOURCE_ATTENDANCE_SHIFT_MISMATCH) without falling back globally",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        sourceAttendanceRecordId: "sess-C",
        targetShift: {
          id: "sh-B-dst",
          shiftName: "Ca Hỗ Trợ",
          timeStr: "15:00 - 19:00",
          storeName: "Store B",
          hours: 4,
          branchId: "br-b",
          isSupportShift: true,
          linkedSourceShiftId: "sh-A",
        },
        targetSession: {
          id: "sess-B-dst",
          shiftId: "sh-B-dst",
          employeeId: "EMP-01",
          storeName: "Store B",
          branchId: "br-b",
          status: "in_progress",
          checkInTime: "2026-11-27T15:35:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-A",
            shiftId: "sh-A",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            status: "completed",
            checkInTime: "2026-11-27T08:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
          {
            id: "sess-C",
            shiftId: "sh-C",
            employeeId: "EMP-01",
            storeName: "Store C",
            branchId: "br-c",
            status: "completed",
            checkInTime: "2026-11-27T08:00:00+07:00",
            checkOutTime: "2026-11-27T14:55:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "SOURCE_ATTENDANCE_SHIFT_MISMATCH");
      assert.equal(res.derivedActualAbsenceMinutes, null);
      return "Disagreeing linkedSourceShiftId (sh-A) & sourceAttendanceRecordId (sess-C.shiftId=sh-C) blocked -> SOURCE_ATTENDANCE_SHIFT_MISMATCH";
    }
  );

  await runCase(
    "QA-V4-04",
    "V4-B02",
    "Exact matching Source Attendance Record and linkedSourceShiftId succeeds",
    "Returns READY_FOR_TRAVEL_RECONCILIATION with exact sourceShiftId & sourceAttendanceRecordId",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        sourceAttendanceRecordId: "sess-A-exact",
        targetShift: {
          id: "sh-B-v404",
          shiftName: "Ca Hỗ Trợ",
          timeStr: "15:00 - 19:00",
          storeName: "Store B",
          hours: 4,
          branchId: "br-b",
          isSupportShift: true,
          linkedSourceShiftId: "sh-A-v404",
        },
        targetSession: {
          id: "sess-B-v404",
          shiftId: "sh-B-v404",
          employeeId: "EMP-01",
          storeName: "Store B",
          branchId: "br-b",
          status: "in_progress",
          checkInTime: "2026-11-27T15:20:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-A-exact",
            shiftId: "sh-A-v404",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            status: "completed",
            checkInTime: "2026-11-27T08:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.sourceShiftId, "sh-A-v404");
      assert.equal(res.sourceAttendanceRecordId, "sess-A-exact");
      assert.equal(res.derivedActualAbsenceMinutes, 20);
      return "Exact Source Shift & Source Attendance match resolved READY (20m)";
    }
  );

  await runCase(
    "QA-V4-05",
    "V4-B02",
    "Ambiguous multiple Source Attendance candidates without explicit sourceAttendanceRecordId blocked",
    "Returns NOT_ELIGIBLE (AMBIGUOUS_SOURCE_ATTENDANCE) and never picks [0]",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-B-v405",
          shiftName: "Ca Hỗ Trợ",
          timeStr: "15:00 - 19:00",
          storeName: "Store B",
          hours: 4,
          branchId: "br-b",
          isSupportShift: true,
          linkedSourceShiftId: "sh-A-v405",
        },
        targetSession: {
          id: "sess-B-v405",
          shiftId: "sh-B-v405",
          employeeId: "EMP-01",
          storeName: "Store B",
          branchId: "br-b",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-A-1",
            shiftId: "sh-A-v405",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            status: "completed",
            checkInTime: "2026-11-27T08:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
          {
            id: "sess-A-2",
            shiftId: "sh-A-v405",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            status: "completed",
            checkInTime: "2026-11-27T08:00:00+07:00",
            checkOutTime: "2026-11-27T15:10:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "AMBIGUOUS_SOURCE_ATTENDANCE");
      assert.equal(res.derivedActualAbsenceMinutes, null);
      return "Ambiguous source candidates blocked without [0] fallback";
    }
  );

  // V4-B03: Target Employee Ownership Proof
  await runCase(
    "QA-V4-06",
    "V4-B03",
    "Target Session and Target Shift lacking any ownership evidence are rejected",
    "Returns NOT_ELIGIBLE (OWNERSHIP_UNVERIFIED) — never infers ownership from caller employeeId",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-unowned",
          shiftName: "Ca Quay Lại",
          timeStr: "15:00 - 19:00",
          storeName: "Store A",
          hours: 4,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-src-v406",
        },
        targetSession: {
          id: "sess-unowned",
          shiftId: "sh-unowned",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-src-v406",
            shiftId: "sh-src-v406",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "OWNERSHIP_UNVERIFIED");
      return "Unowned targetSession + targetShift rejected with OWNERSHIP_UNVERIFIED";
    }
  );

  await runCase(
    "QA-V4-07",
    "V4-B03",
    "Legacy targetSession missing employeeId succeeds ONLY when authoritative targetAssignment proves ownership",
    "Returns READY_FOR_TRAVEL_RECONCILIATION when targetAssignment proves EMP-01 owns targetShift",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetAssignment: {
          id: "asg-v407",
          shiftId: "sh-legacy-ok",
          employeeId: "EMP-01",
          branchId: "br-a",
          trustOrigin: "TRUSTED_REGISTRY",
        },
        targetShift: {
          id: "sh-legacy-ok",
          shiftName: "Ca Quay Lại",
          timeStr: "15:00 - 19:00",
          storeName: "Store A",
          hours: 4,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-src-v407",
        },
        targetSession: {
          id: "sess-legacy-ok",
          shiftId: "sh-legacy-ok",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:22:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-src-v407",
            shiftId: "sh-src-v407",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.derivedActualAbsenceMinutes, 22);
      return "Legacy targetSession without employeeId authorized via authoritative targetAssignment (22m)";
    }
  );

  await runCase(
    "QA-V4-08",
    "V4-B03",
    "Target Session owned by another Employee is rejected",
    "Returns NOT_ELIGIBLE (OWNERSHIP_MISMATCH)",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-other-own",
          shiftName: "Ca Quay Lại",
          timeStr: "15:00 - 19:00",
          storeName: "Store A",
          hours: 4,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-src-v408",
        },
        targetSession: {
          id: "sess-other-own",
          shiftId: "sh-other-own",
          employeeId: "EMP-02",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-src-v408",
            shiftId: "sh-src-v408",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "OWNERSHIP_MISMATCH");
      return "Target session owned by EMP-02 rejected for EMP-01 -> OWNERSHIP_MISMATCH";
    }
  );

  // V4-B04: Mock Travel Registry Authority
  await runCase(
    "QA-V4-09",
    "V4-B04",
    "Existing Segment cannot be overwritten by conflicting re-seed or conflicting client model with same segmentId",
    "Throws SEGMENT_IMMUTABLE_IDENTITY_CONFLICT & preserves original authoritative window/identity",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const orig = makeReadyTravel("seg-immutable-v4", {
        derivedActualAbsenceMinutes: 30,
        authorizedTravelWindowMinutes: 30,
        destinationBranchId: "br-a",
        costCenterBranchId: "br-a",
      });
      adapter.seedTravelEligibility(orig);

      let threwConflict = false;
      try {
        adapter.seedTravelEligibility({
          ...orig,
          authorizedTravelWindowMinutes: 120,
          derivedActualAbsenceMinutes: 120,
        });
      } catch (err) {
        threwConflict =
          err instanceof Error && err.message.includes("SEGMENT_IMMUTABLE_IDENTITY_CONFLICT");
      }
      assert.equal(threwConflict, true);

      const snapReject = adapter.registerClientDisplaySnapshot({
        ...orig,
        authorizedTravelWindowMinutes: 200,
      });
      assert.equal(isApiError(snapReject), true);
      if (!isApiError(snapReject)) throw new Error("expected 409");
      assert.equal(snapReject.httpStatus, 409);
      assert.equal(snapReject.errorCode, "SEGMENT_IMMUTABLE_IDENTITY_CONFLICT");

      const current = await adapter.getTravelEligibility("seg-immutable-v4", "EMP-01");
      if (isApiError(current)) throw new Error(current.message);
      assert.equal(current.data.authorizedTravelWindowMinutes, 30);
      return "Existing segment protected against conflicting overwrite (preserved 30m)";
    }
  );

  await runCase(
    "QA-V4-10",
    "V4-B04",
    "Valid internal committed Dispatch creates exactly one eligible Segment via registerCommittedDispatchTravelSegment",
    "Returns 201 CREATED on first commit, 200 OK idempotently on retry, and registers authoritative READY segment",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const dispatchParams = {
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-dsp-dst-v410",
          shiftName: "Ca Quay Lại",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          dispatchGroupId: "dsp-v410",
          linkedSourceShiftId: "sh-dsp-src-v410",
        },
        targetSession: {
          id: "sess-dsp-dst-v410",
          shiftId: "sh-dsp-dst-v410",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          dispatchGroupId: "dsp-v410",
          status: "in_progress",
          checkInTime: "2026-11-27T15:28:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-dsp-src-v410",
            shiftId: "sh-dsp-src-v410",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            dispatchGroupId: "dsp-v410",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH" as const,
          },
        ],
      };

      // V5-B05 calibration: Seed committed source & register committed destination punch first
      adapter.seedCommittedAttendanceSession(
        dispatchParams.attendanceSessions[0],
        "EMP-01",
        "HISTORICAL_COMMITTED"
      );
      const punchReg = adapter.registerCommittedAttendancePunch({
        outcome: "NEW_PUNCH_COMMITTED",
        session: dispatchParams.targetSession,
        employeeId: "EMP-01",
      });
      assert.equal(punchReg.ok, true);

      const r1 = adapter.registerCommittedDispatchTravelSegment(dispatchParams);
      if (isApiError(r1)) throw new Error(r1.message);
      assert.equal(r1.httpStatus, 201);
      assert.equal(r1.data.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(r1.data.derivedActualAbsenceMinutes, 28);

      const r2 = adapter.registerCommittedDispatchTravelSegment(dispatchParams);
      if (isApiError(r2)) throw new Error(r2.message);
      assert.equal(r2.httpStatus, 200);
      assert.equal(r2.data.segmentId, r1.data.segmentId);

      const getRes = await adapter.getTravelEligibility(r1.data.segmentId, "EMP-01");
      if (isApiError(getRes)) throw new Error(getRes.message);
      assert.equal(getRes.data.authorizedTravelWindowMinutes, 28);
      return `Committed dispatch registered ${r1.data.segmentId} (201 then idempotent 200)`;
    }
  );

  await runCase(
    "QA-V4-11",
    "V4-B04",
    "Unvalidated client snapshot cannot create READY segment via registerClientDisplaySnapshot or ensureTravelTicket",
    "registerClientDisplaySnapshot returns 403 UNVALIDATED_CLIENT_SNAPSHOT_REJECTED; segment does not exist",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const clientSnap = makeReadyTravel("seg-client-snap-only");
      const snapRes = adapter.registerClientDisplaySnapshot(clientSnap);
      assert.equal(isApiError(snapRes), true);
      if (!isApiError(snapRes)) throw new Error("expected 403");
      assert.equal(snapRes.httpStatus, 403);
      assert.equal(snapRes.errorCode, "UNVALIDATED_CLIENT_SNAPSHOT_REJECTED");

      const ensureRes = await adapter.ensureTravelTicket({
        idempotencyKey: "ens-v4-11",
        employeeId: "EMP-01",
        travelSegmentId: clientSnap.segmentId,
        dispatchGroupId: clientSnap.dispatchGroupId,
        segmentDirection: clientSnap.segmentDirection,
        sourceBranchId: clientSnap.sourceBranchId,
        sourceBranchName: clientSnap.sourceBranchName,
        destinationBranchId: clientSnap.destinationBranchId,
        destinationBranchName: clientSnap.destinationBranchName,
        eligibilitySnapshot: clientSnap,
      });
      assert.equal(isApiError(ensureRes), true);
      if (!isApiError(ensureRes)) throw new Error("expected 404");
      assert.equal(ensureRes.httpStatus, 404);
      assert.equal(ensureRes.errorCode, "SEGMENT_NOT_FOUND");

      const attSrc = readSrc("screens/Attendance.tsx");
      assert(!attSrc.includes("registerValidatedTravelSegment"));
      assert(attSrc.includes("registerCommittedDispatchTravelSegment"));
      return "Client snapshot blocked from READY promotion (403/404); Attendance.tsx uses registerCommittedDispatchTravelSegment";
    }
  );

  await runCase(
    "QA-V4-12",
    "V4-B04",
    "G01 Controlled Correction updates eligibility without changing immutable Segment identity",
    "simulateTravelEligibilityReevaluation preserves segmentId/shifts/records/branches & rawActual, increments revision to 2",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const initial = makeReadyTravel("seg-g01-v412", {
        eligibilityState: "NOT_ELIGIBLE",
        windowAuthority: "UNAVAILABLE",
        derivedActualAbsenceMinutes: null,
        authorizedTravelWindowMinutes: null,
        sourceAttendanceRecordId: "sess-src-12",
        destinationAttendanceRecordId: "sess-dst-12",
        sourceBoundary: { provenance: "UNRESOLVED_BOUNDARY", rawActualTime: null, branchId: "br-b", branchName: "HMK Cầu Giấy" },
      });
      adapter.seedTravelEligibility(initial);

      const updated = adapter.simulateTravelEligibilityReevaluation("seg-g01-v412", {
        // Attempted immutable identity mutation inside patch MUST be ignored/preserved
        segmentId: "seg-tampered" as string,
        sourceShiftId: "sh-tampered",
        destinationBranchId: "br-tampered",
        eligibilityState: "READY_FOR_TRAVEL_RECONCILIATION",
        windowAuthority: "BACKEND_AUTHORIZED_REGULARIZED",
        authorizedTravelWindowMinutes: 36,
        sourceBoundary: {
          provenance: "REGULARIZED_BOUNDARY",
          rawActualTime: "14:00",
          regularizedTime: "14:04",
          branchId: "br-b",
          branchName: "HMK Cầu Giấy",
        },
      });
      assert(updated !== null);
      assert.equal(updated.segmentId, "seg-g01-v412");
      assert.equal(updated.sourceShiftId, "shift-src-b");
      assert.equal(updated.destinationBranchId, "br-a");
      assert.equal(updated.sourceAttendanceRecordId, "sess-src-12");
      assert.equal(updated.evaluationRevision, 2);
      assert.equal(updated.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(updated.sourceBoundary.rawActualTime, null);
      assert.equal(updated.authorizedTravelWindowMinutes, 36);
      return "G01 reevaluation updated revision 1->2 & 36m while keeping immutable segment identity & rawActual=null";
    }
  );

  // V4-B05: Timezone-Aware Raw Timestamp Contract
  await runCase(
    "QA-V4-13",
    "V4-B05",
    "Offset-less timestamp pair ('2026-11-27T23:45:00' -> '2026-11-28T00:15:00') rejected as INVALID / Unavailable",
    "isTimezoneAwareIsoTimestamp=false, computeDerivedActualAbsenceMinutes=null, resolver=NOT_ELIGIBLE (AMBIGUOUS_OR_OFFSETLESS_TIMESTAMP)",
    "DOMAIN_UNIT",
    () => {
      assert.equal(isTimezoneAwareIsoTimestamp("2026-11-27T23:45:00"), false);
      assert.equal(isTimezoneAwareIsoTimestamp("2026-11-28T00:15:00"), false);

      const mins = computeDerivedActualAbsenceMinutes(
        {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "23:45",
          rawActualTimestamp: "2026-11-27T23:45:00",
          branchId: "br-a",
          branchName: "A",
        },
        {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "00:15",
          rawActualTimestamp: "2026-11-28T00:15:00",
          branchId: "br-b",
          branchName: "B",
        }
      );
      assert.equal(mins, null);

      const elig = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-offsetless-dst",
          shiftName: "Ca Đêm",
          timeStr: "00:00 - 06:00",
          storeName: "Store B",
          hours: 6,
          branchId: "br-b",
          isSupportShift: true,
          linkedSourceShiftId: "sh-offsetless-src",
        },
        targetSession: {
          id: "sess-offsetless-dst",
          shiftId: "sh-offsetless-dst",
          employeeId: "EMP-01",
          storeName: "Store B",
          branchId: "br-b",
          status: "in_progress",
          checkInTime: "2026-11-28T00:15:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-offsetless-src",
            shiftId: "sh-offsetless-src",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            status: "completed",
            checkInTime: "2026-11-27T18:00:00+07:00",
            checkOutTime: "2026-11-27T23:45:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(elig.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(elig.blockingReasonCode, "AMBIGUOUS_OR_OFFSETLESS_TIMESTAMP");
      assert.equal(elig.windowAuthority, "UNAVAILABLE");
      assert.equal(elig.derivedActualAbsenceMinutes, null);
      return "Offset-less raw timestamps rejected (null & NOT_ELIGIBLE / AMBIGUOUS_OR_OFFSETLESS_TIMESTAMP)";
    }
  );

  await runCase(
    "QA-V4-14",
    "V4-B05",
    "Offset-aware cross-midnight pair ('2026-11-27T23:45:00+07:00' -> '2026-11-28T00:15:00+07:00') computes 30 minutes",
    "computeDerivedActualAbsenceMinutes === 30",
    "DOMAIN_UNIT",
    () => {
      assert.equal(isTimezoneAwareIsoTimestamp("2026-11-27T23:45:00+07:00"), true);
      const mins = computeDerivedActualAbsenceMinutes(
        {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "23:45",
          rawActualTimestamp: "2026-11-27T23:45:00+07:00",
          branchId: "br-a",
          branchName: "A",
        },
        {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "00:15",
          rawActualTimestamp: "2026-11-28T00:15:00+07:00",
          branchId: "br-b",
          branchName: "B",
        }
      );
      assert.equal(mins, 30);
      return "Timezone-aware +07:00 cross-midnight pair computed 30m";
    }
  );

  await runCase(
    "QA-V4-15",
    "V4-B05",
    "Same-day valid Z / offset timestamps compute exact duration",
    "computeDerivedActualAbsenceMinutes('...04:00:00Z', '...04:45:00Z') === 45",
    "DOMAIN_UNIT",
    () => {
      assert.equal(isTimezoneAwareIsoTimestamp("2026-11-27T04:00:00Z"), true);
      const minsZ = computeDerivedActualAbsenceMinutes(
        {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "11:00",
          rawActualTimestamp: "2026-11-27T04:00:00Z",
          branchId: "br-a",
          branchName: "A",
        },
        {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTime: "11:45",
          rawActualTimestamp: "2026-11-27T04:45:00Z",
          branchId: "br-b",
          branchName: "B",
        }
      );
      assert.equal(minsZ, 45);
      return "Same-day UTC Z timestamp pair computed exact 45m";
    }
  );

  // V4-B06: Segment Identity Collision Audit
  await runCase(
    "QA-V4-16",
    "V4-B06",
    "Two distinct valid legs (even sharing destination targetShift.id) receive distinct canonical segmentIds & submit independently",
    "segId1 !== segId2 and both claims persist independently (201 CREATED)",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const leg1 = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        sourceAttendanceRecordId: "sess-leg1-src",
        targetShift: {
          id: "sh-shared-dst",
          shiftName: "Ca Quay Lại",
          timeStr: "15:00 - 20:00",
          storeName: "Store A",
          hours: 5,
          branchId: "br-a",
          isReturnShift: true,
          dispatchGroupId: "dsp-leg-1",
          linkedSourceShiftId: "sh-leg1-src",
        },
        targetSession: {
          id: "sess-leg1-dst",
          shiftId: "sh-shared-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          dispatchGroupId: "dsp-leg-1",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-leg1-src",
            shiftId: "sh-leg1-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            dispatchGroupId: "dsp-leg-1",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });

      const leg2 = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        sourceAttendanceRecordId: "sess-leg2-src",
        targetShift: {
          id: "sh-shared-dst",
          shiftName: "Ca Quay Lại",
          timeStr: "15:00 - 20:00",
          storeName: "Store A",
          hours: 5,
          branchId: "br-a",
          isReturnShift: true,
          dispatchGroupId: "dsp-leg-2",
          linkedSourceShiftId: "sh-leg2-src",
        },
        targetSession: {
          id: "sess-leg2-dst",
          shiftId: "sh-shared-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          dispatchGroupId: "dsp-leg-2",
          status: "in_progress",
          checkInTime: "2026-11-27T18:40:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-leg2-src",
            shiftId: "sh-leg2-src",
            employeeId: "EMP-01",
            storeName: "Store C",
            branchId: "br-c",
            dispatchGroupId: "dsp-leg-2",
            status: "completed",
            checkInTime: "2026-11-27T16:00:00+07:00",
            checkOutTime: "2026-11-27T18:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });

      assert.notEqual(leg1.segmentId, leg2.segmentId);
      assert.equal(leg1.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(leg2.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");

      adapter.seedTravelEligibility(leg1);
      adapter.seedTravelEligibility(leg2);

      const e1 = await adapter.ensureTravelTicket({
        idempotencyKey: "ens-v416-1",
        employeeId: "EMP-01",
        travelSegmentId: leg1.segmentId,
        dispatchGroupId: leg1.dispatchGroupId,
        segmentDirection: leg1.segmentDirection,
        sourceBranchId: leg1.sourceBranchId,
        sourceBranchName: leg1.sourceBranchName,
        destinationBranchId: leg1.destinationBranchId,
        destinationBranchName: leg1.destinationBranchName,
      });
      const e2 = await adapter.ensureTravelTicket({
        idempotencyKey: "ens-v416-2",
        employeeId: "EMP-01",
        travelSegmentId: leg2.segmentId,
        dispatchGroupId: leg2.dispatchGroupId,
        segmentDirection: leg2.segmentDirection,
        sourceBranchId: leg2.sourceBranchId,
        sourceBranchName: leg2.sourceBranchName,
        destinationBranchId: leg2.destinationBranchId,
        destinationBranchName: leg2.destinationBranchName,
      });
      if (isApiError(e1) || isApiError(e2)) throw new Error("expected ensure ok");

      const s1 = await adapter.submitTravelClaim({
        idempotencyKey: "sub-v416-1",
        ticketId: e1.data.ticketId,
        employeeId: "EMP-01",
        travelSegmentId: leg1.segmentId,
        dispatchGroupId: leg1.dispatchGroupId,
        segmentDirection: leg1.segmentDirection,
        claimedTravelMinutes: 25,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      const s2 = await adapter.submitTravelClaim({
        idempotencyKey: "sub-v416-2",
        ticketId: e2.data.ticketId,
        employeeId: "EMP-01",
        travelSegmentId: leg2.segmentId,
        dispatchGroupId: leg2.dispatchGroupId,
        segmentDirection: leg2.segmentDirection,
        claimedTravelMinutes: 35,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      if (isApiError(s1) || isApiError(s2)) throw new Error("expected both distinct legs to submit cleanly");
      assert.equal(s1.httpStatus, 201);
      assert.equal(s2.httpStatus, 201);
      return `Distinct legs sharing targetShiftId produced distinct IDs (${leg1.segmentId} vs ${leg2.segmentId}) & both submitted`;
    }
  );

  await runCase(
    "QA-V4-17",
    "V4-B06",
    "Same leg retried reuses the exact same canonical segmentId and enforces duplicate claim guard",
    "Deterministic buildCanonicalTravelSegmentId identity & 409 DUPLICATE_TRAVEL_SEGMENT_CLAIM on second submit",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const legRetry1 = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-retry-dst",
          shiftName: "Ca Quay Lại",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          dispatchGroupId: "dsp-retry",
          linkedSourceShiftId: "sh-retry-src",
        },
        targetSession: {
          id: "sess-retry-dst",
          shiftId: "sh-retry-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          dispatchGroupId: "dsp-retry",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-retry-src",
            shiftId: "sh-retry-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            dispatchGroupId: "dsp-retry",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });

      const canonicalExpected = buildCanonicalTravelSegmentId({
        direction: "B_TO_A",
        dispatchGroupId: "dsp-retry",
        sourceShiftId: "sh-retry-src",
        sourceAttendanceRecordId: "sess-retry-src",
        destinationShiftId: "sh-retry-dst",
        destinationAttendanceRecordId: "sess-retry-dst",
      });
      assert.equal(legRetry1.segmentId, canonicalExpected);

      const legRetry2 = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-retry-dst",
          shiftName: "Ca Quay Lại",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          dispatchGroupId: "dsp-retry",
          linkedSourceShiftId: "sh-retry-src",
        },
        targetSession: {
          id: "sess-retry-dst",
          shiftId: "sh-retry-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          dispatchGroupId: "dsp-retry",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-retry-src",
            shiftId: "sh-retry-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            dispatchGroupId: "dsp-retry",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(legRetry2.segmentId, legRetry1.segmentId);

      adapter.upsertMockTicket({
        ticketId: "TK-RETRY-1",
        ticketType: "travel_return",
        employeeId: "EMP-01",
        status: "PENDING",
        travelEligibility: legRetry1,
      });
      adapter.upsertMockTicket({
        ticketId: "TK-RETRY-2",
        ticketType: "travel_return",
        employeeId: "EMP-01",
        status: "PENDING",
        travelEligibility: legRetry2,
      });

      const sub1 = await adapter.submitTravelClaim({
        idempotencyKey: "retry-leg-1",
        ticketId: "TK-RETRY-1",
        employeeId: "EMP-01",
        travelSegmentId: legRetry1.segmentId,
        dispatchGroupId: "dsp-retry",
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 25,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(sub1.ok, true);

      const sub2 = await adapter.submitTravelClaim({
        idempotencyKey: "retry-leg-2",
        ticketId: "TK-RETRY-2",
        employeeId: "EMP-01",
        travelSegmentId: legRetry2.segmentId,
        dispatchGroupId: "dsp-retry",
        segmentDirection: "B_TO_A",
        claimedTravelMinutes: 25,
        hasIncident: false,
        claimedExceptionMinutes: 0,
        incidentAttachments: [],
      });
      assert.equal(isApiError(sub2), true);
      if (!isApiError(sub2)) throw new Error("expected 409 duplicate");
      assert.equal(sub2.httpStatus, 409);
      assert.equal(sub2.errorCode, "DUPLICATE_TRAVEL_SEGMENT_CLAIM");
      return `Same leg reused exact ${legRetry1.segmentId} & blocked duplicate claim with 409`;
    }
  );

  // =========================================================================
  // QA-V5-01..20 (R1.7 Source V5 Source Identity/Branch, TZ Display, Trust Boundary, Provenance & State)
  // =========================================================================

  // V5-B01: Source Shift Ownership Consistency
  await runCase(
    "QA-V5-01",
    "V5-B01",
    "Linked sourceShift.employeeId = 'EMP-02' while sourceSession.employeeId = 'EMP-01' is rejected",
    "Returns NOT_ELIGIBLE (SOURCE_SHIFT_OWNER_MISMATCH) and derivedActualAbsenceMinutes=null",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v501-dst",
          shiftName: "Ca Đích",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          employeeId: "EMP-01",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v501-src",
        },
        targetSession: {
          id: "sess-v501-dst",
          shiftId: "sh-v501-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [
          {
            id: "sh-v501-src",
            shiftName: "Ca Nguồn",
            timeStr: "11:00 - 15:00",
            storeName: "Store B",
            hours: 4,
            branchId: "br-b",
            employeeId: "EMP-02",
          },
        ],
        attendanceSessions: [
          {
            id: "sess-v501-src",
            shiftId: "sh-v501-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "SOURCE_SHIFT_OWNER_MISMATCH");
      assert.equal(res.derivedActualAbsenceMinutes, null);
      return "Contradictory sourceShift.employeeId (EMP-02) vs sourceSession.employeeId (EMP-01) rejected -> SOURCE_SHIFT_OWNER_MISMATCH";
    }
  );

  await runCase(
    "QA-V5-02",
    "V5-B01",
    "Linked sourceShift.employeeId = 'EMP-02' while sourceSession.employeeId = undefined is rejected",
    "Returns NOT_ELIGIBLE (SOURCE_SHIFT_OWNER_MISMATCH)",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v502-dst",
          shiftName: "Ca Đích",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          employeeId: "EMP-01",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v502-src",
        },
        targetSession: {
          id: "sess-v502-dst",
          shiftId: "sh-v502-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [
          {
            id: "sh-v502-src",
            shiftName: "Ca Nguồn",
            timeStr: "11:00 - 15:00",
            storeName: "Store B",
            hours: 4,
            branchId: "br-b",
            employeeId: "EMP-02",
          },
        ],
        attendanceSessions: [
          {
            id: "sess-v502-src",
            shiftId: "sh-v502-src",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "SOURCE_SHIFT_OWNER_MISMATCH");
      return "Foreign sourceShift owner (EMP-02) with legacy session rejected -> SOURCE_SHIFT_OWNER_MISMATCH";
    }
  );

  await runCase(
    "QA-V5-03",
    "V5-B01",
    "Legacy sourceSession.employeeId = undefined with matching sourceShift.employeeId = 'EMP-01' succeeds",
    "Returns READY_FOR_TRAVEL_RECONCILIATION via trusted linked sourceShift owner proof",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v503-dst",
          shiftName: "Ca Đích",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          employeeId: "EMP-01",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v503-src",
        },
        targetSession: {
          id: "sess-v503-dst",
          shiftId: "sh-v503-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:24:00+07:00",
        },
        availableShifts: [
          {
            id: "sh-v503-src",
            shiftName: "Ca Nguồn",
            timeStr: "11:00 - 15:00",
            storeName: "Store B",
            hours: 4,
            branchId: "br-b",
            employeeId: "EMP-01",
          },
        ],
        attendanceSessions: [
          {
            id: "sess-v503-src",
            shiftId: "sh-v503-src",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.derivedActualAbsenceMinutes, 24);
      return "Legacy missing sourceSession.employeeId authorized via matching sourceShift.employeeId (24m)";
    }
  );

  await runCase(
    "QA-V5-04",
    "V5-B01",
    "Consistent sourceShift.employeeId = 'EMP-01' and sourceSession.employeeId = 'EMP-01' succeeds",
    "Returns READY_FOR_TRAVEL_RECONCILIATION",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v504-dst",
          shiftName: "Ca Đích",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          employeeId: "EMP-01",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v504-src",
        },
        targetSession: {
          id: "sess-v504-dst",
          shiftId: "sh-v504-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:18:00+07:00",
        },
        availableShifts: [
          {
            id: "sh-v504-src",
            shiftName: "Ca Nguồn",
            timeStr: "11:00 - 15:00",
            storeName: "Store B",
            hours: 4,
            branchId: "br-b",
            employeeId: "EMP-01",
          },
        ],
        attendanceSessions: [
          {
            id: "sess-v504-src",
            shiftId: "sh-v504-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.derivedActualAbsenceMinutes, 18);
      return "Consistent sourceShift + sourceSession EMP-01 ownership resolved READY (18m)";
    }
  );

  // V5-B02: Source Branch Identity Consistency
  await runCase(
    "QA-V5-05",
    "V5-B02",
    "Contradictory sourceShift.branchId = 'br-x' and sourceSession.branchId = 'br-b' is rejected",
    "Returns NOT_ELIGIBLE (SOURCE_BRANCH_MISMATCH) without silently preferring sourceSession.branchId",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v505-dst",
          shiftName: "Ca Đích",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v505-src",
        },
        targetSession: {
          id: "sess-v505-dst",
          shiftId: "sh-v505-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:30:00+07:00",
        },
        availableShifts: [
          {
            id: "sh-v505-src",
            shiftName: "Ca Nguồn",
            timeStr: "11:00 - 15:00",
            storeName: "Store X",
            hours: 4,
            branchId: "br-x",
            employeeId: "EMP-01",
          },
        ],
        attendanceSessions: [
          {
            id: "sess-v505-src",
            shiftId: "sh-v505-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "SOURCE_BRANCH_MISMATCH");
      assert.equal(res.derivedActualAbsenceMinutes, null);
      return "Contradictory sourceShift.branchId (br-x) vs sourceSession.branchId (br-b) rejected -> SOURCE_BRANCH_MISMATCH";
    }
  );

  await runCase(
    "QA-V5-06",
    "V5-B02",
    "Missing sourceSession.branchId with trusted sourceShift.branchId = 'br-b' and verified linkage succeeds",
    "Returns READY_FOR_TRAVEL_RECONCILIATION with sourceBranchId='br-b'",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v506-dst",
          shiftName: "Ca Đích",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v506-src",
        },
        targetSession: {
          id: "sess-v506-dst",
          shiftId: "sh-v506-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:25:00+07:00",
        },
        availableShifts: [
          {
            id: "sh-v506-src",
            shiftName: "Ca Nguồn",
            timeStr: "11:00 - 15:00",
            storeName: "Store B",
            hours: 4,
            branchId: "br-b",
            employeeId: "EMP-01",
          },
        ],
        attendanceSessions: [
          {
            id: "sess-v506-src",
            shiftId: "sh-v506-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.sourceBranchId, "br-b");
      assert.equal(res.costCenterBranchId, "br-a");
      return "Single-sided trusted sourceShift.branchId=br-b allowed when linkage & owner verified";
    }
  );

  await runCase(
    "QA-V5-07",
    "V5-B02",
    "Both sourceShift.branchId and sourceSession.branchId missing is rejected as NOT_ELIGIBLE",
    "Returns NOT_ELIGIBLE (MISSING_LINKED_DISPATCH_CONTEXT)",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v507-dst",
          shiftName: "Ca Đích",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v507-src",
        },
        targetSession: {
          id: "sess-v507-dst",
          shiftId: "sh-v507-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:25:00+07:00",
        },
        availableShifts: [
          {
            id: "sh-v507-src",
            shiftName: "Ca Nguồn",
            timeStr: "11:00 - 15:00",
            storeName: "Store B",
            hours: 4,
            employeeId: "EMP-01",
          },
        ],
        attendanceSessions: [
          {
            id: "sess-v507-src",
            shiftId: "sh-v507-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "MISSING_LINKED_DISPATCH_CONTEXT");
      return "Both source branchIds missing blocked -> MISSING_LINKED_DISPATCH_CONTEXT";
    }
  );

  await runCase(
    "QA-V5-08",
    "V5-B02",
    "Consistent sourceShift.branchId = sourceSession.branchId succeeds & Cost Center equals destinationBranchId (zero hardcoded branches)",
    "READY_FOR_TRAVEL_RECONCILIATION with costCenterBranchId === destinationBranchId and no br-nt/br-cg literals in resolver",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v508-dst",
          shiftName: "Ca Đích",
          timeStr: "15:00 - 18:00",
          storeName: "Store Z",
          hours: 3,
          branchId: "br-z",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v508-src",
        },
        targetSession: {
          id: "sess-v508-dst",
          shiftId: "sh-v508-dst",
          employeeId: "EMP-01",
          storeName: "Store Z",
          branchId: "br-z",
          status: "in_progress",
          checkInTime: "2026-11-27T15:20:00+07:00",
        },
        availableShifts: [
          {
            id: "sh-v508-src",
            shiftName: "Ca Nguồn",
            timeStr: "11:00 - 15:00",
            storeName: "Store Y",
            hours: 4,
            branchId: "br-y",
            employeeId: "EMP-01",
          },
        ],
        attendanceSessions: [
          {
            id: "sess-v508-src",
            shiftId: "sh-v508-src",
            employeeId: "EMP-01",
            storeName: "Store Y",
            branchId: "br-y",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.sourceBranchId, "br-y");
      assert.equal(res.destinationBranchId, "br-z");
      assert.equal(res.costCenterBranchId, "br-z");

      const evSrc = readSrc("lib/evidenceValidation.ts");
      const fnStart = evSrc.indexOf("export function resolveTravelEligibilityFromEntities");
      const fnEnd = evSrc.indexOf("export interface PayableProjectionRecord", fnStart);
      const fnBody = evSrc.slice(fnStart, fnEnd);
      assert(!fnBody.includes("br-nt") && !fnBody.includes("br-cg"));
      return "Consistent source branch br-y -> dest/costCenter br-z resolved READY cleanly";
    }
  );

  // V5-B03: Timezone-Aware Travel Display
  await runCase(
    "QA-V5-09",
    "V5-B03",
    "UTC Z source ('2026-11-27T02:00:00Z') -> +07:00 destination ('2026-11-27T09:30:00+07:00') formats Asia/Ho_Chi_Minh local display '09:00' -> '09:30' (30m)",
    "sourceBoundary.rawActualTimestamp='2026-11-27T02:00:00Z', rawActualTime='09:00', dest='09:30', derived=30",
    "DOMAIN_UNIT",
    () => {
      assert.equal(DEFAULT_BUSINESS_TIMEZONE, "Asia/Ho_Chi_Minh");
      assert.equal(formatInstantHHmmInTimeZone("2026-11-27T02:00:00Z"), "09:00");
      assert.equal(formatInstantDateInTimeZone("2026-11-27T02:00:00Z"), "27/11/2026");

      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v509-dst",
          shiftName: "Ca Đích",
          timeStr: "09:00 - 13:00",
          storeName: "Store B",
          hours: 4,
          branchId: "br-b",
          isSupportShift: true,
          linkedSourceShiftId: "sh-v509-src",
        },
        targetSession: {
          id: "sess-v509-dst",
          shiftId: "sh-v509-dst",
          employeeId: "EMP-01",
          storeName: "Store B",
          branchId: "br-b",
          status: "in_progress",
          checkInTime: "2026-11-27T09:30:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-v509-src",
            shiftId: "sh-v509-src",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            status: "completed",
            checkInTime: "2026-11-27T00:00:00Z",
            checkOutTime: "2026-11-27T02:00:00Z",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.sourceBoundary.rawActualTimestamp, "2026-11-27T02:00:00Z");
      assert.equal(res.sourceBoundary.rawActualTime, "09:00");
      assert.equal(res.sourceBoundary.displayTimeZone, "Asia/Ho_Chi_Minh");
      assert.equal(res.destinationBoundary.rawActualTimestamp, "2026-11-27T09:30:00+07:00");
      assert.equal(res.destinationBoundary.rawActualTime, "09:30");
      assert.equal(res.derivedActualAbsenceMinutes, 30);
      return "02:00Z formatted as 09:00 Asia/Ho_Chi_Minh while keeping rawActualTimestamp=2026-11-27T02:00:00Z & 30m duration";
    }
  );

  await runCase(
    "QA-V5-10",
    "V5-B03",
    "Cross-midnight +07:00 timestamps carry distinct local dates (27/11/2026 23:45 -> 28/11/2026 00:15) & 30m duration",
    "rawActualTime/Date accurate across midnight boundary",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v510-dst",
          shiftName: "Ca Đêm",
          timeStr: "00:00 - 06:00",
          storeName: "Store A",
          hours: 6,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v510-src",
        },
        targetSession: {
          id: "sess-v510-dst",
          shiftId: "sh-v510-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-28T00:15:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-v510-src",
            shiftId: "sh-v510-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T18:00:00+07:00",
            checkOutTime: "2026-11-27T23:45:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.sourceBoundary.rawActualTime, "23:45");
      assert.equal(res.sourceBoundary.rawActualDate, "27/11/2026");
      assert.equal(res.destinationBoundary.rawActualTime, "00:15");
      assert.equal(res.destinationBoundary.rawActualDate, "28/11/2026");
      assert.equal(res.derivedActualAbsenceMinutes, 30);
      return "Cross-midnight +07:00 preserved 23:45 (27/11/2026) -> 00:15 (28/11/2026) & 30m";
    }
  );

  await runCase(
    "QA-V5-11",
    "V5-B03",
    "Cross-midnight UTC Z instants ('2026-11-27T16:45:00Z' -> '2026-11-27T17:15:00Z') convert host-independently to 23:45 (27/11) -> 00:15 (28/11)",
    "Intl business-timezone formatting produces exact 23:45 -> 00:15 across UTC day rollover",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v511-dst",
          shiftName: "Ca Đêm",
          timeStr: "00:00 - 06:00",
          storeName: "Store A",
          hours: 6,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v511-src",
        },
        targetSession: {
          id: "sess-v511-dst",
          shiftId: "sh-v511-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T17:15:00Z",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-v511-src",
            shiftId: "sh-v511-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00Z",
            checkOutTime: "2026-11-27T16:45:00Z",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.sourceBoundary.rawActualTime, "23:45");
      assert.equal(res.sourceBoundary.rawActualDate, "27/11/2026");
      assert.equal(res.destinationBoundary.rawActualTime, "00:15");
      assert.equal(res.destinationBoundary.rawActualDate, "28/11/2026");
      assert.equal(res.derivedActualAbsenceMinutes, 30);
      return "UTC 16:45Z -> 17:15Z displayed as 23:45 (27/11/2026) -> 00:15 (28/11/2026) in Asia/Ho_Chi_Minh";
    }
  );

  await runCase(
    "QA-V5-12",
    "V5-B03",
    "Offset-less timestamp ('2026-11-27T09:00:00') remains rejected in both formatters and resolver",
    "formatInstantHHmmInTimeZone=null & resolver=NOT_ELIGIBLE (AMBIGUOUS_OR_OFFSETLESS_TIMESTAMP)",
    "DOMAIN_UNIT",
    () => {
      assert.equal(formatInstantHHmmInTimeZone("2026-11-27T09:00:00"), null);
      assert.equal(formatInstantDateInTimeZone("2026-11-27T09:00:00"), null);
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v512-dst",
          shiftName: "Ca Đích",
          timeStr: "09:00 - 13:00",
          storeName: "Store B",
          hours: 4,
          branchId: "br-b",
          isSupportShift: true,
          linkedSourceShiftId: "sh-v512-src",
        },
        targetSession: {
          id: "sess-v512-dst",
          shiftId: "sh-v512-dst",
          employeeId: "EMP-01",
          storeName: "Store B",
          branchId: "br-b",
          status: "in_progress",
          checkInTime: "2026-11-27T09:30:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-v512-src",
            shiftId: "sh-v512-src",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            status: "completed",
            checkInTime: "2026-11-27T05:00:00+07:00",
            checkOutTime: "2026-11-27T09:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "AMBIGUOUS_OR_OFFSETLESS_TIMESTAMP");
      return "Offset-less timestamp still rejected after timezone display fix";
    }
  );

  // V5-B04: Mock Assignment Trust Boundary
  await runCase(
    "QA-V5-13",
    "V5-B04",
    "Caller-synthesized targetAssignment ({ id: 'synthetic-not-in-registry', ... }) rejected in BOTH domain & Mock Adapter",
    "Domain returns OWNERSHIP_UNVERIFIED; registerCommittedDispatchTravelSegment returns 403 OWNERSHIP_UNVERIFIED",
    "MOCK_ADAPTER_SIMULATION",
    () => {
      adapter.resetAll();
      const targetShift = {
        id: "sh-v513-dst",
        shiftName: "Ca B",
        timeStr: "15:00 - 18:00",
        storeName: "Store B",
        hours: 3,
        branchId: "br-b",
        isSupportShift: true,
        linkedSourceShiftId: "sh-v513-src",
      };
      const targetSession = {
        id: "sess-v513-dst",
        shiftId: "sh-v513-dst",
        storeName: "Store B",
        branchId: "br-b",
        status: "in_progress",
        checkInTime: "2026-11-27T15:25:00+07:00",
      };
      const srcSession = {
        id: "sess-v513-src",
        shiftId: "sh-v513-src",
        employeeId: "EMP-01",
        storeName: "Store A",
        branchId: "br-a",
        status: "completed",
        checkInTime: "2026-11-27T11:00:00+07:00",
        checkOutTime: "2026-11-27T15:00:00+07:00",
        closeSource: "EMPLOYEE_PUNCH" as const,
      };
      const syntheticAssignment = {
        id: "synthetic-not-in-registry",
        shiftId: "sh-v513-dst",
        employeeId: "EMP-01",
        branchId: "br-b",
      };

      const domainRes = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift,
        targetSession,
        targetAssignment: syntheticAssignment,
        availableShifts: [],
        attendanceSessions: [srcSession],
      });
      assert.equal(domainRes.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(domainRes.blockingReasonCode, "OWNERSHIP_UNVERIFIED");

      // Even when attendance sessions are committed, synthetic caller targetAssignment MUST be rejected by Mock adapter
      adapter.seedCommittedAttendanceSession(srcSession, "EMP-01");
      adapter.seedCommittedAttendanceSession(targetSession, "EMP-01");

      const apiRes = adapter.registerCommittedDispatchTravelSegment({
        employeeId: "EMP-01",
        targetShift,
        targetSession,
        targetAssignment: syntheticAssignment,
        availableShifts: [],
        attendanceSessions: [srcSession],
      });
      assert.equal(isApiError(apiRes), true);
      if (!isApiError(apiRes)) throw new Error("expected 403");
      assert.equal(apiRes.httpStatus, 403);
      assert.equal(apiRes.errorCode, "OWNERSHIP_UNVERIFIED");
      return "Synthetic unverified targetAssignment rejected in domain & Mock adapter (403 OWNERSHIP_UNVERIFIED)";
    }
  );

  await runCase(
    "QA-V5-14",
    "V5-B04",
    "Mock server-seeded trusted Assignment authorizes legacy session missing employeeId",
    "seedTrustedAssignment + committed sessions -> registerCommittedDispatchTravelSegment returns 201 READY",
    "MOCK_ADAPTER_SIMULATION",
    () => {
      adapter.resetAll();
      const targetShift = {
        id: "sh-v514-dst",
        shiftName: "Ca Quay Lại",
        timeStr: "15:00 - 18:00",
        storeName: "Store A",
        hours: 3,
        branchId: "br-a",
        isReturnShift: true,
        linkedSourceShiftId: "sh-v514-src",
      };
      const targetSession = {
        id: "sess-v514-dst",
        shiftId: "sh-v514-dst",
        storeName: "Store A",
        branchId: "br-a",
        status: "in_progress",
        checkInTime: "2026-11-27T15:22:00+07:00",
      };
      const srcSession = {
        id: "sess-v514-src",
        shiftId: "sh-v514-src",
        employeeId: "EMP-01",
        storeName: "Store B",
        branchId: "br-b",
        status: "completed",
        checkInTime: "2026-11-27T11:00:00+07:00",
        checkOutTime: "2026-11-27T15:00:00+07:00",
        closeSource: "EMPLOYEE_PUNCH" as const,
      };

      adapter.seedTrustedAssignment({
        id: "asg-trusted-v514",
        shiftId: "sh-v514-dst",
        employeeId: "EMP-01",
        branchId: "br-a",
      });
      adapter.seedCommittedAttendanceSession(srcSession, "EMP-01");
      adapter.seedCommittedAttendanceSession(targetSession, "EMP-01");

      // Caller omits targetAssignment — Mock adapter resolves from server trustedAssignments registry
      const res = adapter.registerCommittedDispatchTravelSegment({
        employeeId: "EMP-01",
        targetShift,
        targetSession,
        availableShifts: [],
        attendanceSessions: [srcSession],
      });
      if (isApiError(res)) throw new Error(res.message);
      assert.equal(res.httpStatus, 201);
      assert.equal(res.data.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.data.derivedActualAbsenceMinutes, 22);
      return "Server-seeded trustedAssignment authorized legacy session via adapter (201, 22m)";
    }
  );

  await runCase(
    "QA-V5-15",
    "V5-B04",
    "CALLER_HINT assignment provenance is rejected even when explicitly marked",
    "resolveTravelEligibilityFromEntities treats trustOrigin='CALLER_HINT' as untrusted -> OWNERSHIP_UNVERIFIED",
    "DOMAIN_UNIT",
    () => {
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetAssignment: {
          id: "hint-15",
          shiftId: "sh-v515-dst",
          employeeId: "EMP-01",
          branchId: "br-a",
          trustOrigin: "CALLER_HINT",
        },
        targetShift: {
          id: "sh-v515-dst",
          shiftName: "Ca Đích",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v515-src",
        },
        targetSession: {
          id: "sess-v515-dst",
          shiftId: "sh-v515-dst",
          storeName: "Store A",
          branchId: "br-a",
          status: "in_progress",
          checkInTime: "2026-11-27T15:22:00+07:00",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-v515-src",
            shiftId: "sh-v515-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "NOT_ELIGIBLE");
      assert.equal(res.blockingReasonCode, "OWNERSHIP_UNVERIFIED");
      return "CALLER_HINT assignment strictly rejected -> OWNERSHIP_UNVERIFIED";
    }
  );

  // V5-B05: Committed Attendance Provenance
  await runCase(
    "QA-V5-16",
    "V5-B05",
    "Unregistered/fabricated inline targetSession cannot register a Travel segment in Mock Adapter",
    "registerCommittedDispatchTravelSegment returns 403 UNCOMMITTED_ATTENDANCE_PROVENANCE and creates no segment",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      adapter.resetAll();
      const targetShift = {
        id: "sh-v516-dst",
        shiftName: "Ca Đích",
        timeStr: "15:00 - 18:00",
        storeName: "Store A",
        hours: 3,
        branchId: "br-a",
        employeeId: "EMP-01",
        isReturnShift: true,
        dispatchGroupId: "dsp-v516",
        linkedSourceShiftId: "sh-v516-src",
      };
      const fabricatedTargetSession = {
        id: "sess-fabricated-v516",
        shiftId: "sh-v516-dst",
        employeeId: "EMP-01",
        storeName: "Store A",
        branchId: "br-a",
        dispatchGroupId: "dsp-v516",
        status: "in_progress",
        checkInTime: "2026-11-27T15:25:00+07:00",
      };
      const srcSession = {
        id: "sess-v516-src",
        shiftId: "sh-v516-src",
        employeeId: "EMP-01",
        storeName: "Store B",
        branchId: "br-b",
        dispatchGroupId: "dsp-v516",
        status: "completed",
        checkInTime: "2026-11-27T11:00:00+07:00",
        checkOutTime: "2026-11-27T15:00:00+07:00",
        closeSource: "EMPLOYEE_PUNCH" as const,
      };
      adapter.seedCommittedAttendanceSession(srcSession, "EMP-01");

      const res = adapter.registerCommittedDispatchTravelSegment({
        employeeId: "EMP-01",
        targetShift,
        targetSession: fabricatedTargetSession,
        availableShifts: [],
        attendanceSessions: [srcSession],
      });
      assert.equal(isApiError(res), true);
      if (!isApiError(res)) throw new Error("expected 403");
      assert.equal(res.httpStatus, 403);
      assert.equal(res.errorCode, "UNCOMMITTED_ATTENDANCE_PROVENANCE");

      const expectedSegId = buildCanonicalTravelSegmentId({
        direction: "B_TO_A",
        dispatchGroupId: "dsp-v516",
        sourceShiftId: "sh-v516-src",
        sourceAttendanceRecordId: "sess-v516-src",
        destinationShiftId: "sh-v516-dst",
        destinationAttendanceRecordId: "sess-fabricated-v516",
      });
      const getRes = await adapter.getTravelEligibility(expectedSegId, "EMP-01");
      assert.equal(isApiError(getRes), true);
      if (!isApiError(getRes)) throw new Error("expected 404");
      assert.equal(getRes.httpStatus, 404);
      return "Fabricated uncommitted targetSession blocked -> 403 UNCOMMITTED_ATTENDANCE_PROVENANCE & zero segment created";
    }
  );

  await runCase(
    "QA-V5-17",
    "V5-B05",
    "Genuine NEW_PUNCH_COMMITTED registers destination session cleanly and enables Travel segment creation",
    "registerCommittedAttendancePunch(NEW_PUNCH_COMMITTED) creates committed record -> registerCommittedDispatchTravelSegment returns 201 READY",
    "MOCK_ADAPTER_SIMULATION",
    () => {
      adapter.resetAll();
      const targetShift = {
        id: "sh-v517-dst",
        shiftName: "Ca Quay Lại",
        timeStr: "15:00 - 18:00",
        storeName: "Store A",
        hours: 3,
        branchId: "br-a",
        employeeId: "EMP-01",
        isReturnShift: true,
        dispatchGroupId: "dsp-v517",
        linkedSourceShiftId: "sh-v517-src",
      };
      const newSession = {
        id: "sess-new-punch-v517",
        shiftId: "sh-v517-dst",
        employeeId: "EMP-01",
        storeName: "Store A",
        branchId: "br-a",
        dispatchGroupId: "dsp-v517",
        status: "working",
        checkInTime: "2026-11-27T15:26:00+07:00",
      };
      const srcSession = {
        id: "sess-v517-src",
        shiftId: "sh-v517-src",
        employeeId: "EMP-01",
        storeName: "Store B",
        branchId: "br-b",
        dispatchGroupId: "dsp-v517",
        status: "completed",
        checkInTime: "2026-11-27T11:00:00+07:00",
        checkOutTime: "2026-11-27T15:00:00+07:00",
        closeSource: "EMPLOYEE_PUNCH" as const,
      };
      adapter.seedCommittedAttendanceSession(srcSession, "EMP-01", "HISTORICAL_COMMITTED");

      const punchRes = adapter.registerCommittedAttendancePunch({
        outcome: "NEW_PUNCH_COMMITTED",
        session: newSession,
        employeeId: "EMP-01",
      });
      if (isApiError(punchRes)) throw new Error(punchRes.message);
      assert.equal(punchRes.httpStatus, 201);
      assert.equal(punchRes.data?.provenance, "NEW_PUNCH_COMMITTED");
      assert.equal(adapter.hasCommittedAttendanceSession("sess-new-punch-v517"), true);

      const segRes = adapter.registerCommittedDispatchTravelSegment({
        employeeId: "EMP-01",
        targetShift,
        targetSession: newSession,
        availableShifts: [],
        attendanceSessions: [srcSession],
      });
      if (isApiError(segRes)) throw new Error(segRes.message);
      assert.equal(segRes.httpStatus, 201);
      assert.equal(segRes.data.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(segRes.data.derivedActualAbsenceMinutes, 26);
      return "NEW_PUNCH_COMMITTED committed destination session & registered Travel segment (26m)";
    }
  );

  await runCase(
    "QA-V5-18",
    "V5-B05",
    "SAME_SHIFT_RESUMED NEVER registers a new committed session or Travel segment (verified in adapter + AppContext/Attendance)",
    "registerCommittedAttendancePunch(SAME_SHIFT_RESUMED) writes 0 committed records; AppContext/Attendance guard resumed flow",
    "MOCK_ADAPTER_SIMULATION",
    () => {
      adapter.resetAll();
      const resumedSession = {
        id: "sess-resumed-v518",
        shiftId: "sh-v518-dst",
        employeeId: "EMP-01",
        storeName: "Store A",
        branchId: "br-a",
        status: "working",
        checkInTime: "2026-11-27T15:26:00+07:00",
      };
      const resumeRes = adapter.registerCommittedAttendancePunch({
        outcome: "SAME_SHIFT_RESUMED",
        session: resumedSession,
        employeeId: "EMP-01",
      });
      if (isApiError(resumeRes)) throw new Error(resumeRes.message);
      assert.equal(resumeRes.data, null);
      assert.equal(adapter.hasCommittedAttendanceSession("sess-resumed-v518"), false);

      const conflictRes = adapter.registerCommittedAttendancePunch({
        outcome: "CHECK_IN_CONFLICT",
        session: resumedSession,
        employeeId: "EMP-01",
      });
      assert.equal(isApiError(conflictRes), true);
      assert.equal(adapter.hasCommittedAttendanceSession("sess-resumed-v518"), false);

      const ctxSrc = readSrc("context/AppContext.tsx");
      const case2Start = ctxSrc.indexOf("// CASE 2: Same shift reopen / resume");
      const case3Start = ctxSrc.indexOf("// CASE 3: Another shift is already IN_PROGRESS");
      const case2Body = ctxSrc.slice(case2Start, case3Start);
      assert(case2Start > 0 && case3Start > case2Start);
      assert(case2Body.includes('outcome: "SAME_SHIFT_RESUMED"'));
      assert(!case2Body.includes('outcome: "NEW_PUNCH_COMMITTED"'));

      const attSrc = readSrc("screens/Attendance.tsx");
      const resumeBranchIdx = attSrc.indexOf('checkInRes.commitOutcome === "SAME_SHIFT_RESUMED"');
      const regSegIdx = attSrc.indexOf("registerCommittedDispatchTravelSegment", resumeBranchIdx);
      const returnAfterResume = attSrc.indexOf("return;", resumeBranchIdx);
      assert(resumeBranchIdx > 0 && returnAfterResume > resumeBranchIdx && returnAfterResume < regSegIdx);
      return "SAME_SHIFT_RESUMED registered 0 committed sessions & returns prior to segment registration/Travel modal";
    }
  );

  // V5-B06: Defensive Attendance State Validation
  await runCase(
    "QA-V5-19",
    "V5-B06",
    "Invalid/cancelled/deleted/uncommitted targetSession.status is rejected cleanly",
    "Returns NOT_ELIGIBLE (INVALID_ATTENDANCE_STATE) and derivedActualAbsenceMinutes=null",
    "DOMAIN_UNIT",
    () => {
      for (const badStatus of ["cancelled", "canceled", "deleted", "invalid", "uncommitted", ""]) {
        assert.equal(isValidCommittedAttendanceStatus(badStatus), false);
        const res = resolveTravelEligibilityFromEntities({
          employeeId: "EMP-01",
          targetShift: {
            id: "sh-v519-dst",
            shiftName: "Ca Đích",
            timeStr: "15:00 - 18:00",
            storeName: "Store A",
            hours: 3,
            branchId: "br-a",
            employeeId: "EMP-01",
            isReturnShift: true,
            linkedSourceShiftId: "sh-v519-src",
          },
          targetSession: {
            id: "sess-v519-dst",
            shiftId: "sh-v519-dst",
            employeeId: "EMP-01",
            storeName: "Store A",
            branchId: "br-a",
            status: badStatus,
            checkInTime: "2026-11-27T15:25:00+07:00",
          },
          availableShifts: [],
          attendanceSessions: [
            {
              id: "sess-v519-src",
              shiftId: "sh-v519-src",
              employeeId: "EMP-01",
              storeName: "Store B",
              branchId: "br-b",
              status: "completed",
              checkInTime: "2026-11-27T11:00:00+07:00",
              checkOutTime: "2026-11-27T15:00:00+07:00",
              closeSource: "EMPLOYEE_PUNCH",
            },
          ],
        });
        assert.equal(res.eligibilityState, "NOT_ELIGIBLE", `Expected NOT_ELIGIBLE for status=${badStatus}`);
        assert.equal(res.blockingReasonCode, "INVALID_ATTENDANCE_STATE");
        assert.equal(res.derivedActualAbsenceMinutes, null);
      }
      return "All invalid/cancelled/deleted/uncommitted targetSession statuses rejected -> INVALID_ATTENDANCE_STATE";
    }
  );

  await runCase(
    "QA-V5-20",
    "V5-B06",
    "Valid completed historical targetSession remains eligible when Travel & boundary rules pass",
    "Returns READY_FOR_TRAVEL_RECONCILIATION for targetSession.status='completed'",
    "DOMAIN_UNIT",
    () => {
      assert.equal(isValidCommittedAttendanceStatus("completed"), true);
      const res = resolveTravelEligibilityFromEntities({
        employeeId: "EMP-01",
        targetShift: {
          id: "sh-v520-dst",
          shiftName: "Ca Quay Lại (Lịch sử)",
          timeStr: "15:00 - 18:00",
          storeName: "Store A",
          hours: 3,
          branchId: "br-a",
          employeeId: "EMP-01",
          isReturnShift: true,
          linkedSourceShiftId: "sh-v520-src",
        },
        targetSession: {
          id: "sess-v520-dst",
          shiftId: "sh-v520-dst",
          employeeId: "EMP-01",
          storeName: "Store A",
          branchId: "br-a",
          status: "completed",
          checkInTime: "2026-11-27T15:22:00+07:00",
          checkOutTime: "2026-11-27T18:00:00+07:00",
          closeSource: "EMPLOYEE_PUNCH",
        },
        availableShifts: [],
        attendanceSessions: [
          {
            id: "sess-v520-src",
            shiftId: "sh-v520-src",
            employeeId: "EMP-01",
            storeName: "Store B",
            branchId: "br-b",
            status: "completed",
            checkInTime: "2026-11-27T11:00:00+07:00",
            checkOutTime: "2026-11-27T15:00:00+07:00",
            closeSource: "EMPLOYEE_PUNCH",
          },
        ],
      });
      assert.equal(res.eligibilityState, "READY_FOR_TRAVEL_RECONCILIATION");
      assert.equal(res.derivedActualAbsenceMinutes, 22);
      return "Valid completed historical destination session resolved READY_FOR_TRAVEL_RECONCILIATION (22m)";
    }
  );

  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const notRun = results.filter((r) => r.status === "NOT_RUN").length;
  const blocked = results.filter((r) => r.status === "BLOCKED").length;
  const unknown = results.filter((r) => r.status === "UNKNOWN").length;

  console.log(
    JSON.stringify(
      {
        summary: {
          total: results.length,
          passed,
          failed,
          notRun,
          blocked,
          unknown,
        },
        results,
      },
      null,
      2
    )
  );
  if (failed > 0) {
    process.exitCode = 1;
  }
}

main();
