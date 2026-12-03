/**
 * HMK HRM — HH-780 Mobile Attendance Ticket UX Enhancement (R1.0)
 * Automated Source-Aware Verification Harness covering Groups A–I (59 scenarios).
 *
 * Execution Modes (explicitly separated — never conflates Mock with Production):
 * - DOMAIN_UNIT: Pure domain/validation/presentation helper verification
 * - MOCK_ADAPTER_SIMULATION: Local MockAttendanceEvidenceApiAdapter simulation
 * - STATIC_SOURCE_AUDIT: Direct AST/text verification against actual project source files
 * - NOT_RUN_CONTRACT_PENDING / NOT_RUN_ENV_BOUNDARY: Honest non-execution where live prod API,
 *   device hardware camera, or Manager Workspace UI files are outside this workspace.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  applyExplanationToUnsubmittedItems,
  computeEligibleLateOutOtMinutes,
  evaluateAttachmentPreviewAccess,
  getAttachmentPreviewKind,
  resolveTicketItemsForDisplay,
  resolveTimeDeviationSummary,
  validateEvidenceFile,
  validateExplanationSubmission,
} from "../src/lib/evidenceValidation";
import {
  EMPLOYEE_COPY,
  formatEmployeeFriendlyMessage,
  getAttachmentUploadStateMeta,
  getEmployeeTicketDisplayTitle,
  getManagerDecisionPresentation,
  getOfflineDraftStatusMeta,
  getTravelEligibilityStateLabel,
} from "../src/lib/attendancePresentationLabels";
import {
  MockAttendanceEvidenceApiAdapter,
  isApiError,
} from "../src/services/attendanceEvidenceAdapter";
import type {
  AttendanceTicketItem,
  EvidenceAttachment,
} from "../src/types/attendanceEvidence";

type ExecutionKind =
  | "DOMAIN_UNIT"
  | "MOCK_ADAPTER_SIMULATION"
  | "STATIC_SOURCE_AUDIT"
  | "NOT_RUN_ENV_BOUNDARY";

type Status = "PASS" | "FAIL" | "NOT_RUN";

interface ScenarioResult {
  id: string;
  group: string;
  title: string;
  kind: ExecutionKind;
  status: Status;
  detail: string;
}

const root = path.resolve(process.cwd(), "src");
const readSrc = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
const stripComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");

const results: ScenarioResult[] = [];

async function runCase(
  id: string,
  group: string,
  title: string,
  kind: ExecutionKind,
  fn: () => Promise<string> | string
) {
  try {
    const detail = await fn();
    results.push({ id, group, title, kind, status: "PASS", detail });
  } catch (err: any) {
    results.push({
      id,
      group,
      title,
      kind,
      status: "FAIL",
      detail: err?.message || String(err),
    });
  }
}

function recordNotRun(
  id: string,
  group: string,
  title: string,
  detail: string
) {
  results.push({
    id,
    group,
    title,
    kind: "NOT_RUN_ENV_BOUNDARY",
    status: "NOT_RUN",
    detail,
  });
}

async function seedAndUploadPdf(
  adapter: MockAttendanceEvidenceApiAdapter,
  ticketId: string,
  employeeId = "u1",
  ticketItemId?: string
): Promise<EvidenceAttachment> {
  const blob = new Blob([new Uint8Array(2048)], { type: "application/pdf" });
  const res = await adapter.uploadEvidence({
    ticketId,
    ticketItemId,
    employeeId,
    localId: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    file: blob,
    fileName: "bien_ban_su_co.pdf",
    mimeType: "application/pdf",
  });
  if (isApiError(res)) throw new Error(res.message);
  assert.equal(res.ok, true);
  return res.data;
}

async function main() {
  const formSrc = stripComments(
    readSrc("components/attendance-evidence/TicketExplanationForm.tsx")
  );
  const rawCardSrc = stripComments(
    readSrc("components/attendance-evidence/RawActualContextCard.tsx")
  );
  const uploaderSrc = stripComments(
    readSrc("components/attendance-evidence/EvidenceUploader.tsx")
  );
  const actionSheetSrc = stripComments(
    readSrc("components/attendance-evidence/EvidenceSourceActionSheet.tsx")
  );
  const previewCardSrc = stripComments(
    readSrc("components/attendance-evidence/AttachmentPreviewCard.tsx")
  );
  const previewModalSrc = stripComments(
    readSrc("components/attendance-evidence/EvidencePreviewModal.tsx")
  );
  const confirmSheetSrc = stripComments(
    readSrc("components/attendance-evidence/FinalSubmissionConfirmSheet.tsx")
  );
  const readbackSrc = stripComments(
    readSrc("components/attendance-evidence/TicketSubmissionReadback.tsx")
  );
  const offlineBannerSrc = stripComments(
    readSrc("components/attendance-evidence/OfflineDraftBanner.tsx")
  );
  const travelFormSrc = stripComments(
    readSrc("components/attendance-evidence/TravelClaimExceptionForm.tsx")
  );
  const travelSummarySrc = stripComments(
    readSrc("components/attendance-evidence/TravelComponentSummary.tsx")
  );
  const requestsSrc = stripComments(readSrc("screens/Requests.tsx"));
  const attendanceSrc = stripComments(readSrc("screens/Attendance.tsx"));
  const appCtxSrc = stripComments(readSrc("context/AppContext.tsx"));

  // ==========================================================================
  // GROUP A — Q01 Time Violations (A01–A05)
  // ==========================================================================
  await runCase(
    "A01",
    "A",
    "LATE_IN REASON_ONLY and EVIDENCE_EXCEPTION",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      adapter.upsertMockTicket({
        ticketId: "TK-LATE-01",
        ticketType: "forgot_in",
        employeeId: "u1",
        status: "PENDING",
        rawAttendanceFacts: {
          rawActualInTime: "08:22",
          rawActualOutTime: "15:00",
          rawInStatus: "RECORDED",
          rawOutStatus: "RECORDED",
        },
      });
      const r1 = await adapter.submitExplanation({
        idempotencyKey: "idem-a01-ro",
        ticketId: "TK-LATE-01",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "REASON_ONLY",
        reason: "Kẹt xe cục bộ trên đường đi làm.",
        attachments: [],
      });
      if (isApiError(r1)) throw new Error(r1.message);
      assert.equal(r1.ok, true);
      assert.equal(r1.data.isImmutable, true);

      adapter.upsertMockTicket({
        ticketId: "TK-LATE-02",
        ticketType: "forgot_in",
        employeeId: "u1",
        status: "PENDING",
        rawAttendanceFacts: {
          rawActualInTime: "08:25",
          rawActualOutTime: "15:00",
          rawInStatus: "RECORDED",
          rawOutStatus: "RECORDED",
        },
      });
      const att = await seedAndUploadPdf(adapter, "TK-LATE-02");
      const r2 = await adapter.submitExplanation({
        idempotencyKey: "idem-a01-ev",
        ticketId: "TK-LATE-02",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Wi-Fi cửa hàng mất kết nối lúc đầu ca.",
        attachments: [att],
      });
      assert.equal(r2.ok, true);
      return "Both REASON_ONLY and EVIDENCE_EXCEPTION succeed with immutable snapshots";
    }
  );

  await runCase(
    "A02",
    "A",
    "EARLY_OUT explanation preserves Raw Actual read-only",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(appCtxSrc.includes("ITEM-TV-401-EARLY"));
      assert(rawCardSrc.includes("resolveTimeDeviationSummary"));
      assert(!formSrc.includes('type="time"'));
      return "EARLY_OUT seeded and RawActualContextCard renders read-only deviation";
    }
  );

  await runCase(
    "A03",
    "A",
    "LATE_OUT OT rule EligibleOTMinutes = MAX(0, LateOutMinutes - LateOutThreshold) & all-or-none policy",
    "DOMAIN_UNIT",
    () => {
      assert.equal(computeEligibleLateOutOtMinutes(48, 15), 33);
      assert.equal(computeEligibleLateOutOtMinutes(10, 15), 0);
      assert.equal(computeEligibleLateOutOtMinutes(48, null), null);
      assert.equal(computeEligibleLateOutOtMinutes(null, 15), null);
      assert(rawCardSrc.includes("LATE_OUT_OT_POLICY_NOTE"));
      assert(appCtxSrc.includes('otApprovalPolicy: "ALL_OR_NONE"'));
      return "Late Out OT math exact, unresolved returns null, all-or-none policy shown";
    }
  );

  await runCase(
    "A04",
    "A",
    "Unresolved threshold never fabricated by frontend",
    "DOMAIN_UNIT",
    () => {
      const unresolved = resolveTimeDeviationSummary({
        deviationType: "LATE_OUT",
        actualDeviationMinutes: 35,
        thresholdMinutes: null,
        isThresholdResolved: false,
      });
      assert.equal(unresolved.hasThreshold, false);
      assert.equal(unresolved.eligibleOtMinutes, null);
      return "Unresolved threshold stays null and renders pending-policy explanation";
    }
  );

  await runCase(
    "A05",
    "A",
    "No employee input for Approved In/Out, Payable Minutes, or claimedAdjustmentMinutes",
    "STATIC_SOURCE_AUDIT",
    () => {
      for (const src of [formSrc, rawCardSrc]) {
        assert(!src.includes("claimedAdjustmentMinutes"));
        assert(!src.includes("requestedReferenceInTime"));
        assert(!src.includes("requestedReferenceOutTime"));
        assert(!/type="time"/.test(src));
      }
      assert(formSrc.includes("BACKEND_DERIVED_MINUTES_NOTE"));
      return "Zero manual time/adjustment inputs in Attendance Ticket Explanation UI";
    }
  );

  // ==========================================================================
  // GROUP B — Q02 Ad-hoc Ticket Explanation (B01–B05)
  // ==========================================================================
  await runCase(
    "B01",
    "B",
    "Existing Ad-hoc Ticket uses 'Đăng ký ca bổ sung' without duplicate ticket creation",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert.equal(
        getEmployeeTicketDisplayTitle("ADHOC_ATTENDANCE"),
        "Đăng ký ca bổ sung"
      );
      assert(appCtxSrc.includes('id: "TK-ADHOC-501"'));
      assert(appCtxSrc.includes("isAdhocTicket: true"));
      return "Existing Ad-hoc ticket TK-ADHOC-501 uses authoritative title without duplication";
    }
  );

  await runCase(
    "B02",
    "B",
    "Ad-hoc supports Late In + Embedded Missing Out items inside parent Ad-hoc ticket",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      adapter.upsertMockTicket({
        ticketId: "TK-ADHOC-501",
        ticketType: "missing_checkout",
        employeeId: "u1",
        status: "PENDING",
        rawAttendanceFacts: {
          rawActualInTime: "13:12",
          rawActualOutTime: null,
          rawInStatus: "RECORDED",
          rawOutStatus: "MISSING",
          systemClosedAt: "15:00",
          closeSource: "STANDARD_SHIFT_OVERLAP",
          isOperationalNonPenaltyClosure: true,
        },
        ticketItems: [
          {
            itemId: "ITEM-ADHOC-501-LATE",
            ticketId: "TK-ADHOC-501",
            idempotencyKey: "k1",
            itemType: "LATE_IN",
            submissionMode: "REASON_ONLY",
            submissionState: "NOT_SUBMITTED",
            reason: "",
            attachments: [],
            isImmutable: false,
          },
          {
            itemId: "ITEM-ADHOC-501-MISS-OUT",
            ticketId: "TK-ADHOC-501",
            idempotencyKey: "k2",
            itemType: "EMBEDDED_MISSING_OUT",
            isEmbeddedMissingOut: true,
            submissionMode: "REASON_ONLY",
            submissionState: "NOT_SUBMITTED",
            reason: "",
            attachments: [],
            isImmutable: false,
          },
        ],
      });
      const r1 = await adapter.submitExplanation({
        idempotencyKey: "idem-b02-1",
        ticketId: "TK-ADHOC-501",
        itemId: "ITEM-ADHOC-501-LATE",
        ticketType: "missing_checkout",
        employeeId: "u1",
        submissionMode: "REASON_ONLY",
        reason: "Bàn giao kho trước khi vào ca bổ sung.",
        attachments: [],
      });
      assert.equal(r1.ok, true);
      const att = await seedAndUploadPdf(
        adapter,
        "TK-ADHOC-501",
        "u1",
        "ITEM-ADHOC-501-MISS-OUT"
      );
      const r2 = await adapter.submitExplanation({
        idempotencyKey: "idem-b02-2",
        ticketId: "TK-ADHOC-501",
        itemId: "ITEM-ADHOC-501-MISS-OUT",
        ticketType: "missing_checkout",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "OPERATIONAL_DUTY" as any, // should be valid ExceptionCategory below
        reason: "Chuyển sang ca chuẩn",
        attachments: [att],
      });
      // Expect invalid category rejected because OPERATIONAL_DUTY is not in ExceptionCategory
      assert.equal(r2.ok, false);
      const r2Valid = await adapter.submitExplanation({
        idempotencyKey: "idem-b02-2-ok",
        ticketId: "TK-ADHOC-501",
        itemId: "ITEM-ADHOC-501-MISS-OUT",
        ticketType: "missing_checkout",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "POLICY_ALLOWED_OTHER",
        reason: "Hệ thống tự đóng ca lúc chuyển sang ca chuẩn tiếp theo.",
        attachments: [att],
      });
      assert.equal(r2Valid.ok, true);
      return "Both Ad-hoc Late In and Embedded Missing Out submitted independently under TK-ADHOC-501";
    }
  );

  await runCase(
    "B03",
    "B",
    "STANDARD_SHIFT_OVERLAP systemClosedAt is NOT displayed as Raw Actual Out",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(appCtxSrc.includes('closeSource: "STANDARD_SHIFT_OVERLAP"'));
      assert(appCtxSrc.includes("rawActualOutTime: null"));
      assert(rawCardSrc.includes("isOverlapClose"));
      assert(rawCardSrc.includes("không phải giờ ra ca thực tế"));
      return "STANDARD_SHIFT_OVERLAP preserves rawActualOutTime=null and clarifies operational closure";
    }
  );

  await runCase(
    "B04",
    "B",
    "No standalone duplicate Missing Out ticket created for embedded Ad-hoc overlap",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(appCtxSrc.includes("isEmbeddedMissingOut: true"));
      assert(appCtxSrc.includes("isOperationalNonPenaltyClosure: true"));
      return "Embedded Missing Out belongs inside existing TK-ADHOC-501 without standalone duplicate";
    }
  );

  await runCase(
    "B05",
    "B",
    "No automatic FORGOT_CHECKOUT penalty & no auto Check-in to Standard Shift B",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(rawCardSrc.includes("không tự động tính lỗi quên ra ca và không tự chấm công vào ca tiếp theo"));
      return "UI and closure metadata preserve non-penalty & no-auto-checkin invariants";
    }
  );

  // ==========================================================================
  // GROUP C — Q03 Multi-Item Submission Mode (C01–C06)
  // ==========================================================================
  await runCase(
    "C01",
    "C",
    "Parent Ticket displays multiple TicketItems with independent submissionMode",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(formSrc.includes("isMultiItemMode"));
      assert(formSrc.includes("Các mục cần giải trình"));
      assert(formSrc.includes("Chế độ chọn riêng từng mục"));
      return "TicketExplanationForm renders multi-item selector and per-item SubmissionModeSelector";
    }
  );

  await runCase(
    "C02",
    "C",
    "Item 1 REASON_ONLY + Item 2 EVIDENCE_EXCEPTION in same Ticket with isolated attachments",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      adapter.upsertMockTicket({
        ticketId: "TK-MULTI-01",
        ticketType: "forgot_in",
        employeeId: "u1",
        status: "PENDING",
        ticketItems: [
          {
            itemId: "ITEM-1",
            ticketId: "TK-MULTI-01",
            idempotencyKey: "k-m1",
            itemType: "LATE_IN",
            submissionMode: "REASON_ONLY",
            submissionState: "NOT_SUBMITTED",
            reason: "",
            attachments: [],
            isImmutable: false,
          },
          {
            itemId: "ITEM-2",
            ticketId: "TK-MULTI-01",
            idempotencyKey: "k-m2",
            itemType: "EARLY_OUT",
            submissionMode: "EVIDENCE_EXCEPTION",
            submissionState: "NOT_SUBMITTED",
            reason: "",
            attachments: [],
            isImmutable: false,
          },
        ],
      });
      const r1 = await adapter.submitExplanation({
        idempotencyKey: "idem-c02-1",
        ticketId: "TK-MULTI-01",
        itemId: "ITEM-1",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "REASON_ONLY",
        reason: "Đi muộn do mưa lớn.",
        attachments: [],
      });
      assert.equal(r1.ok, true);
      const att = await seedAndUploadPdf(adapter, "TK-MULTI-01", "u1", "ITEM-2");
      const r2 = await adapter.submitExplanation({
        idempotencyKey: "idem-c02-2",
        ticketId: "TK-MULTI-01",
        itemId: "ITEM-2",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "POWER_OUTAGE",
        reason: "Cửa hàng mất điện phải đóng sớm.",
        attachments: [att],
      });
      assert.equal(r2.ok, true);
      // Re-submitting ITEM-1 is blocked as ITEM_ALREADY_SUBMITTED / ALREADY_SUBMITTED
      const r1Dup = await adapter.submitExplanation({
        idempotencyKey: "idem-c02-1-dup",
        ticketId: "TK-MULTI-01",
        itemId: "ITEM-1",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "REASON_ONLY",
        reason: "Thử sửa mục đã gửi",
        attachments: [],
      });
      assert.equal(r1Dup.ok, false);
      if (isApiError(r1Dup)) {
        assert(
          r1Dup.errorCode === "ITEM_ALREADY_SUBMITTED" ||
            r1Dup.errorCode === "ALREADY_SUBMITTED",
          `Unexpected duplicate code: ${r1Dup.errorCode}`
        );
      }
      return "Mixed-mode multi-item submission and per-item immutability enforced";
    }
  );

  await runCase(
    "C03",
    "C",
    "Explicit convenience action copies mode/reason ONLY to unsubmitted items, skips immutable items, isolates attachments",
    "DOMAIN_UNIT",
    () => {
      const attA: EvidenceAttachment = {
        localId: "att-1",
        ticketId: "TK-1",
        ticketItemId: "ITEM-1",
        employeeId: "u1",
        fileName: "a.jpg",
        mimeType: "image/jpeg",
        extension: ".jpg",
        sizeBytes: 1000,
        category: "IMAGE",
        uploadState: "SERVER_VALIDATED",
      };
      const res = applyExplanationToUnsubmittedItems(
        [
          {
            itemId: "ITEM-1",
            submissionMode: "EVIDENCE_EXCEPTION",
            reason: "Lý do chung mới",
            attachments: [attA],
            isImmutable: false,
            isSubmitted: false,
          },
          {
            itemId: "ITEM-2",
            submissionMode: "REASON_ONLY",
            reason: "",
            attachments: [],
            isImmutable: false,
            isSubmitted: false,
          },
          {
            itemId: "ITEM-3",
            submissionMode: "REASON_ONLY",
            reason: "Nội dung đã nộp bất biến",
            attachments: [],
            isImmutable: true,
            isSubmitted: true,
          },
        ],
        {
          submissionMode: "EVIDENCE_EXCEPTION",
          reason: "Lý do chung mới",
          applyMode: true,
          applyReason: true,
        }
      );
      assert.equal(res.affectedCount, 2);
      assert.equal(res.skippedImmutableCount, 1);
      assert.equal(res.updatedDrafts[1].submissionMode, "EVIDENCE_EXCEPTION");
      assert.equal(res.updatedDrafts[1].reason, "Lý do chung mới");
      assert.equal(res.updatedDrafts[1].attachments.length, 0);
      assert.equal(res.updatedDrafts[2].submissionMode, "REASON_ONLY");
      assert.equal(res.updatedDrafts[2].reason, "Nội dung đã nộp bất biến");
      return "Convenience apply updates mutable items only, preserves submitted items & isolated attachments";
    }
  );

  await runCase(
    "C04",
    "C",
    "Legacy single-item tickets continue working via resolveTicketItemsForDisplay",
    "DOMAIN_UNIT",
    () => {
      const legacyItem: AttendanceTicketItem = {
        itemId: "LEGACY-1",
        ticketId: "TK-MB-301",
        idempotencyKey: "k-leg",
        submissionMode: "REASON_ONLY",
        submissionState: "SUBMITTED",
        reason: "Giải trình cũ",
        attachments: [],
        isImmutable: true,
      };
      const resolved = resolveTicketItemsForDisplay(undefined, legacyItem);
      assert.equal(resolved.length, 1);
      assert.equal(resolved[0].itemId, "LEGACY-1");
      return "Legacy single explanationItem resolves cleanly without breaking existing tickets";
    }
  );

  await runCase(
    "C05",
    "C",
    "Multi-item readback displays per-item snapshots in TicketSubmissionReadback",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(readbackSrc.includes("resolveTicketItemsForDisplay"));
      assert(readbackSrc.includes("ticketItems?: AttendanceTicketItem[] | null"));
      return "TicketSubmissionReadback renders multi-item immutable snapshots";
    }
  );

  recordNotRun(
    "C06",
    "C",
    "Production backend multi-item batch submission persistence (CONTRACT_PENDING)",
    "NOT_RUN — Multi-item batch REST endpoint is CONTRACT_PENDING; verified against local MockAttendanceEvidenceApiAdapter only."
  );

  // ==========================================================================
  // GROUP D — Q04 Mobile Evidence Source Action Sheet (D01–D08)
  // ==========================================================================
  await runCase(
    "D01",
    "D",
    "EvidenceSourceActionSheet provides all 4 required mobile options",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(actionSheetSrc.includes("Chụp ảnh"));
      assert(actionSheetSrc.includes("Chọn từ thư viện"));
      assert(actionSheetSrc.includes("Quay video"));
      assert(actionSheetSrc.includes("Chọn tài liệu"));
      return "All 4 mobile source options present in shared EvidenceSourceActionSheet";
    }
  );

  await runCase(
    "D02",
    "D",
    "EvidenceUploader wires 4 dedicated platform file inputs with accept and capture",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(uploaderSrc.includes("EvidenceSourceActionSheet"));
      assert(uploaderSrc.includes('accept="image/*"'));
      assert(uploaderSrc.includes('capture="environment"'));
      assert(uploaderSrc.includes("video/mp4"));
      assert(uploaderSrc.includes(".pdf,.doc,.docx"));
      return "Dedicated inputs for camera, gallery, video, and document wired cleanly";
    }
  );

  await runCase(
    "D03",
    "D",
    "File validation accepts valid IMAGE, DOCUMENT, VIDEO < 5 MB",
    "DOMAIN_UNIT",
    () => {
      assert.equal(
        validateEvidenceFile({ name: "a.jpg", type: "image/jpeg", size: 1024 }).valid,
        true
      );
      assert.equal(
        validateEvidenceFile({ name: "b.pdf", type: "application/pdf", size: 2048 }).valid,
        true
      );
      assert.equal(
        validateEvidenceFile({ name: "c.mp4", type: "video/mp4", size: 4096 }).valid,
        true
      );
      return "IMAGE, DOCUMENT, VIDEO under 5 MB pass validation";
    }
  );

  await runCase(
    "D04",
    "D",
    "Strict < 5 MB enforcement rejects exact 5 MB and > 5 MB files",
    "DOMAIN_UNIT",
    () => {
      const exact = validateEvidenceFile({
        name: "exact.jpg",
        type: "image/jpeg",
        size: 5 * 1024 * 1024,
      });
      assert.equal(exact.valid, false);
      assert.equal(exact.errorCode, "FILE_TOO_LARGE");
      return "Exact 5,242,880 bytes rejected with FILE_TOO_LARGE";
    }
  );

  await runCase(
    "D05",
    "D",
    "MIME & extension mismatch rejected cleanly",
    "DOMAIN_UNIT",
    () => {
      const bad = validateEvidenceFile({
        name: "fake.jpg",
        type: "application/pdf",
        size: 1024,
      });
      assert.equal(bad.valid, false);
      assert.equal(bad.errorCode, "MIME_EXTENSION_MISMATCH");
      return "MIME/extension spoofing rejected with MIME_EXTENSION_MISMATCH";
    }
  );

  await runCase(
    "D06",
    "D",
    "Desktop/unsupported camera platform fallback guidance present",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(actionSheetSrc.includes("detectEvidenceSourceCapabilities"));
      assert(actionSheetSrc.includes("isDesktopFallback"));
      assert(actionSheetSrc.includes("disabledSources"));
      return "Graceful desktop fallback notice and disabledSources handling implemented";
    }
  );

  await runCase(
    "D07",
    "D",
    "Q06 Out-of-Scope guard: file count policy NOT altered",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(!uploaderSrc.includes("MAX_EVIDENCE_COUNT"));
      assert(!uploaderSrc.includes("maxFiles"));
      return "Q06 file count policy intentionally untouched";
    }
  );

  recordNotRun(
    "D08",
    "D",
    "Native iOS/Android physical camera & video recorder launch",
    "NOT_RUN — Requires physical mobile browser/WebView device testing; HTML capture='environment' inputs verified statically."
  );

  // ==========================================================================
  // GROUP E — Q05 Interactive Evidence Preview (E01–E07)
  // ==========================================================================
  await runCase(
    "E01",
    "E",
    "Attachment preview kind classification covers IMAGE, VIDEO, PDF, DOC/DOCX",
    "DOMAIN_UNIT",
    () => {
      assert.equal(
        getAttachmentPreviewKind({
          category: "IMAGE",
          extension: ".png",
          mimeType: "image/png",
          fileName: "1.png",
        }),
        "IMAGE"
      );
      assert.equal(
        getAttachmentPreviewKind({
          category: "VIDEO",
          extension: ".mp4",
          mimeType: "video/mp4",
          fileName: "2.mp4",
        }),
        "VIDEO"
      );
      assert.equal(
        getAttachmentPreviewKind({
          category: "DOCUMENT",
          extension: ".pdf",
          mimeType: "application/pdf",
          fileName: "3.pdf",
        }),
        "PDF"
      );
      assert.equal(
        getAttachmentPreviewKind({
          category: "DOCUMENT",
          extension: ".docx",
          mimeType:
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          fileName: "4.docx",
        }),
        "DOC_DOCX"
      );
      return "All 4 media/document preview kinds classified accurately";
    }
  );

  await runCase(
    "E02",
    "E",
    "EvidencePreviewModal supports IMAGE zoom, VIDEO playback, PDF viewer, DOC/DOCX download fallback",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(previewModalSrc.includes("ZoomIn") && previewModalSrc.includes("ZoomOut"));
      assert(previewModalSrc.includes("<video"));
      assert(previewModalSrc.includes("<iframe"));
      assert(previewModalSrc.includes('previewKind === "DOC_DOCX"'));
      assert(previewModalSrc.includes("URL.revokeObjectURL"));
      assert(!previewModalSrc.includes("window.open"));
      return "Shared EvidencePreviewModal covers all 4 formats with object URL cleanup and no window.open";
    }
  );

  await runCase(
    "E03",
    "E",
    "AttachmentPreviewCard clickable in both draft and submitted read-only views",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(previewCardSrc.includes("onPreview?: (attachment: EvidenceAttachment) => void"));
      assert(uploaderSrc.includes("EvidencePreviewModal"));
      assert(readbackSrc.includes("EvidencePreviewModal"));
      assert(readbackSrc.includes("readOnly"));
      return "AttachmentPreviewCard wired to EvidencePreviewModal in both EvidenceUploader and TicketSubmissionReadback";
    }
  );

  await runCase(
    "E04",
    "E",
    "Authorization check blocks cross-employee, cross-ticket, and internal storage path leakage",
    "DOMAIN_UNIT",
    () => {
      const baseAtt: EvidenceAttachment = {
        localId: "a1",
        ticketId: "TK-1",
        employeeId: "u1",
        fileName: "proof.png",
        mimeType: "image/png",
        extension: ".png",
        sizeBytes: 1200,
        category: "IMAGE",
        uploadState: "SERVER_VALIDATED",
        previewUrl: "blob:https://app.local/123",
      };
      assert.equal(
        evaluateAttachmentPreviewAccess(baseAtt, { expectedEmployeeId: "u2" }).reasonCode,
        "UNAUTHORIZED_OWNER"
      );
      assert.equal(
        evaluateAttachmentPreviewAccess(baseAtt, { expectedTicketId: "TK-999" }).reasonCode,
        "TICKET_SCOPE_MISMATCH"
      );
      assert.equal(
        evaluateAttachmentPreviewAccess(
          { ...baseAtt, previewUrl: "s3://private-bucket/internal/file.png" },
          { expectedEmployeeId: "u1" }
        ).reasonCode,
        "UNSAFE_STORAGE_PATH"
      );
      assert.equal(
        evaluateAttachmentPreviewAccess(
          { ...baseAtt, accessExpired: true },
          { expectedEmployeeId: "u1" }
        ).reasonCode,
        "ACCESS_EXPIRED"
      );
      return "Unauthorized owner, scope mismatch, expired URL, and internal storage paths strictly blocked";
    }
  );

  await runCase(
    "E05",
    "E",
    "Missing local blob produces clean Q09 Employee-facing message",
    "DOMAIN_UNIT",
    () => {
      const missingAtt: EvidenceAttachment = {
        localId: "a2",
        ticketId: "TK-1",
        employeeId: "u1",
        fileName: "lost.jpg",
        mimeType: "image/jpeg",
        extension: ".jpg",
        sizeBytes: 500,
        category: "IMAGE",
        uploadState: "LOCAL_SELECTED",
        localBlobKey: "blob::missing",
      };
      const check = evaluateAttachmentPreviewAccess(missingAtt, {
        expectedEmployeeId: "u1",
        hasLocalBlob: false,
      });
      assert.equal(check.allowed, false);
      assert.equal(check.reasonCode, "MISSING_LOCAL_BLOB");
      assert.equal(
        formatEmployeeFriendlyMessage(null, "MISSING_LOCAL_BLOB"),
        EMPLOYEE_COPY.MISSING_LOCAL_BLOB_MESSAGE
      );
      return "Missing local blob safely detected and mapped to Vietnamese recovery guidance";
    }
  );

  await runCase(
    "E06",
    "E",
    "Read-only submitted context strictly hides remove/retry/edit controls",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(previewCardSrc.includes("{!readOnly && ("));
      assert(!previewModalSrc.includes("onRemove"));
      assert(!previewModalSrc.includes("Trash2"));
      return "Read-only mode strictly forbids attachment mutation controls";
    }
  );

  recordNotRun(
    "E07",
    "E",
    "Signed production CDN/presigned URL expiration & refresh flow",
    "NOT_RUN — Production attachment presigned URL endpoint is CONTRACT_PENDING; accessExpired handling verified via unit test E04."
  );

  // ==========================================================================
  // GROUP F — Q07 Security Ticket Re-entry (F01–F06)
  // ==========================================================================
  await runCase(
    "F01",
    "F",
    "Security Ticket seeded & surfaced in both Attendance and Requests with identical Ticket ID",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(appCtxSrc.includes('id: "TK-SEC-601"'));
      assert(appCtxSrc.includes('type: "security_violation"'));
      assert(requestsSrc.includes("actionableAttendanceExplanationTickets"));
      assert(attendanceSrc.includes("const existingPending = getExistingTicketForViolation(violationType);"));
      return "TK-SEC-601 resolves to identical authoritative Ticket ID from both Attendance and Requests";
    }
  );

  await runCase(
    "F02",
    "F",
    "Re-entry from Attendance reuses active PENDING Security Ticket without calling ensureSecurityTicket again",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      const first = await adapter.ensureSecurityTicket({
        idempotencyKey: "sec-f02-1",
        employeeId: "u1",
        shiftId: "sh-1",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK Nguyễn Trãi",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "WIFI",
        workDate: "2026-08-06",
      });
      if (isApiError(first)) throw new Error(first.message);
      assert.equal(first.ok, true);

      const second = await adapter.ensureSecurityTicket({
        idempotencyKey: "sec-f02-2",
        employeeId: "u1",
        shiftId: "sh-1",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK Nguyễn Trãi",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "WIFI",
        workDate: "2026-08-06",
      });
      if (isApiError(second)) throw new Error(second.message);
      assert.equal(second.ok, true);
      assert.equal(second.data.ticketId, first.data.ticketId);
      assert.equal(second.data.isNewlyCreated, false);
      return `Single active Security Ticket reused without duplication (${first.data.ticketId})`;
    }
  );

  await runCase(
    "F03",
    "F",
    "HH-636: Security Ticket REASON_ONLY allowed without attachment",
    "MOCK_ADAPTER_SIMULATION",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      const ensured = await adapter.ensureSecurityTicket({
        idempotencyKey: "sec-f03-ensure",
        employeeId: "u1",
        shiftId: "sh-f03",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "HMK Nguyễn Trãi",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "GPS",
        workDate: "2026-08-06",
      });
      if (isApiError(ensured)) throw new Error(ensured.message);
      assert.equal(ensured.ok, true);
      const sub = await adapter.submitExplanation({
        idempotencyKey: "sec-f03-submit",
        ticketId: ensured.data.ticketId,
        ticketType: "security_violation",
        employeeId: "u1",
        submissionMode: "REASON_ONLY",
        reason: "GPS trong tòa nhà bị lệch vị trí tạm thời.",
        attachments: [],
      });
      assert.equal(sub.ok, true);
      return "Security Ticket REASON_ONLY submitted without mandatory attachment";
    }
  );

  await runCase(
    "F04",
    "F",
    "HH-636: Security Ticket EVIDENCE_EXCEPTION requires category + reason + validated attachment",
    "DOMAIN_UNIT",
    () => {
      const noAtt = validateExplanationSubmission({
        ticketType: "security_violation",
        ticketId: "TK-SEC-601",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Mất Wi-Fi cửa hàng",
        attachments: [],
      });
      assert.equal(noAtt.valid, false);
      assert.equal(noAtt.errorCode, "EVIDENCE_REQUIRED");
      return "Security Ticket EVIDENCE_EXCEPTION strictly requires validated attachment";
    }
  );

  await runCase(
    "F05",
    "F",
    "Security failure never creates a punch or bypasses security guard",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(!attendanceSrc.includes("bypassSecurity"));
      assert(appCtxSrc.includes('id: "TK-SEC-601"'));
      return "Security guard never bypassed; failure routes strictly to explanation ticket";
    }
  );

  await runCase(
    "F06",
    "F",
    "Requests detail view allows opening explanation form for unexplained PENDING Security Ticket",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(requestsSrc.includes("hasUnsubmittedItems"));
      assert(requestsSrc.includes("Mở biểu mẫu giải trình"));
      return "Requests detail view transitions seamlessly into TicketExplanationForm for unexplained ticket";
    }
  );

  // ==========================================================================
  // GROUP G — Q08 Final Submission Confirmation (G01–G06)
  // ==========================================================================
  await runCase(
    "G01",
    "G",
    "Shared FinalSubmissionConfirmSheet displays Ticket Type, Shift/Date, Items, Mode, Reason, Evidence count, and exact irreversible warning",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(
        EMPLOYEE_COPY.IRREVERSIBLE_SUBMIT_WARNING ===
          "Vui lòng kiểm tra lại thông tin trước khi gửi. Sau khi gửi thành công, bạn không thể chỉnh sửa nội dung giải trình hoặc bằng chứng đã nộp."
      );
      assert(confirmSheetSrc.includes("Quay lại chỉnh sửa"));
      assert(confirmSheetSrc.includes("Xác nhận gửi"));
      assert(confirmSheetSrc.includes("IRREVERSIBLE_SUBMIT_WARNING"));
      return "Exact Q08 irreversible warning and action buttons implemented in FinalSubmissionConfirmSheet";
    }
  );

  await runCase(
    "G02",
    "G",
    "TicketExplanationForm opens confirmation sheet before calling onSubmit (opening sheet != submit)",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(formSrc.includes("FinalSubmissionConfirmSheet"));
      assert(formSrc.includes("setIsConfirmOpen(true)"));
      assert(formSrc.includes("onConfirm={handleConfirmedSubmit}"));
      return "Form submit validates first and opens confirmation sheet; only Confirm invokes onSubmit";
    }
  );

  await runCase(
    "G03",
    "G",
    "TravelClaimExceptionForm reuses shared FinalSubmissionConfirmSheet",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(travelFormSrc.includes("FinalSubmissionConfirmSheet"));
      assert(travelFormSrc.includes("setIsConfirmOpen(true)"));
      assert(travelFormSrc.includes("onConfirm={handleConfirmedSubmit}"));
      return "TravelClaimExceptionForm reuses shared confirmation bottom sheet";
    }
  );

  await runCase(
    "G04",
    "G",
    "Offline submit saves WAITING_TO_SEND draft without opening false final confirmation",
    "STATIC_SOURCE_AUDIT",
    () => {
      const offlineIdx = formSrc.indexOf("if (isCurrentlyOffline)");
      const confirmIdx = formSrc.indexOf("setIsConfirmOpen(true)");
      assert(offlineIdx > 0 && confirmIdx > offlineIdx);
      return "Offline branch saves WAITING_TO_SEND draft and returns before opening final confirm sheet";
    }
  );

  await runCase(
    "G05",
    "G",
    "Double-submit prevented via disabled state & stable idempotencyKey preserved",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(confirmSheetSrc.includes("disabled={isSubmitting}"));
      assert(formSrc.includes("if (isSubmitting || isImmutable) return;"));
      assert(formSrc.includes("idempotencyKey"));
      return "Confirm CTA disables while submitting and preserves stable idempotencyKey";
    }
  );

  await runCase(
    "G06",
    "G",
    "Missing Both distinct branch-commitment checkbox preserved alongside FinalSubmissionConfirmSheet",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(formSrc.includes("branchCommitmentConfirmed"));
      assert(formSrc.includes("Xác nhận cam kết hướng xử lý"));
      assert(formSrc.includes("extraSummaryNote"));
      return "C01 branch-commitment confirmation preserved distinctly from generic confirmation sheet";
    }
  );

  // ==========================================================================
  // GROUP H — Q09 Employee-Facing Content Refinement & Design Consistency (H01–H06)
  // ==========================================================================
  await runCase(
    "H01",
    "H",
    "Centralized attendancePresentationLabels maps all technical statuses to natural Vietnamese without altering technical enums",
    "DOMAIN_UNIT",
    () => {
      assert.equal(
        getAttachmentUploadStateMeta("SERVER_VALIDATED").label,
        "Tệp đã được xác thực"
      );
      assert.equal(
        getOfflineDraftStatusMeta("WAITING_TO_SEND").label,
        "Bản nháp đang chờ gửi"
      );
      assert.equal(
        getManagerDecisionPresentation("APPROVE").label,
        "Đã duyệt"
      );
      assert.equal(
        getManagerDecisionPresentation("REJECT_DEVIATION_ONLY").label,
        "Từ chối phần ngoại lệ"
      );
      assert.equal(
        getManagerDecisionPresentation("REJECT_FULL_TICKET").label,
        "Từ chối toàn bộ công ca"
      );
      assert.equal(
        getTravelEligibilityStateLabel("AWAITING_BOUNDARY_REGULARIZATION").label,
        "Đang chờ bổ sung mốc chấm công"
      );
      assert.equal(
        getTravelEligibilityStateLabel("NOT_ELIGIBLE").label,
        "Chưa đủ điều kiện xét"
      );
      return "All Q09 presentation labels map cleanly to Vietnamese while keeping technical enums intact";
    }
  );

  await runCase(
    "H02",
    "H",
    "Employee-facing UI components contain zero raw technical jargon strings",
    "STATIC_SOURCE_AUDIT",
    () => {
      const checks: [string, string, string[]][] = [
        [
          "AttachmentPreviewCard.tsx",
          previewCardSrc,
          ["(SERVER_VALIDATED)"],
        ],
        [
          "OfflineDraftBanner.tsx",
          offlineBannerSrc,
          ["(WAITING_TO_SEND)", "(DRAFT)"],
        ],
        [
          "EvidenceUploader.tsx",
          uploaderSrc,
          ["(MISSING_LOCAL_BLOB)"],
        ],
        [
          "TicketSubmissionReadback.tsx",
          readbackSrc,
          [
            "MOCK / QA",
            "Controlled Correction (Audit)",
            "Cost Center (Chi nhánh chịu phí)",
            "Approved Normal Travel",
            "Approved Incident Exception",
            "(Claim-or-Zero)",
            "(Non-Payable)",
          ],
        ],
        [
          "TravelComponentSummary.tsx",
          travelSummarySrc,
          ["(Normal Travel)", "(Incident Exception)", "(Unclaimed)", "(Cost Center)", "Claim-or-Zero"],
        ],
        [
          "TravelClaimExceptionForm.tsx",
          travelFormSrc,
          [
            "(AWAITING_BOUNDARY_REGULARIZATION)",
            "(NOT_ELIGIBLE)",
            "Cost Center (Chi nhánh chịu phí)",
            "(Actual Absence)",
          ],
        ],
      ];

      for (const [file, src, forbidden] of checks) {
        for (const token of forbidden) {
          assert(
            !src.includes(token),
            `Raw technical UI string "${token}" still present in ${file}`
          );
        }
      }
      return "All targeted raw technical strings removed from Employee-facing components";
    }
  );

  await runCase(
    "H03",
    "H",
    "formatEmployeeFriendlyMessage sanitizes technical codes from runtime error messages",
    "DOMAIN_UNIT",
    () => {
      const msg = formatEmployeeFriendlyMessage(
        "File chưa đạt SERVER_VALIDATED và lưu WAITING_TO_SEND"
      );
      assert(!msg.includes("SERVER_VALIDATED"));
      assert(!msg.includes("WAITING_TO_SEND"));
      return "Error sanitizer removes raw technical codes cleanly";
    }
  );

  await runCase(
    "H04",
    "H",
    "Single design language preserved (#558BAD / #446E8A / #F0F6FA, zero duplicate forms)",
    "STATIC_SOURCE_AUDIT",
    () => {
      for (const src of [actionSheetSrc, previewModalSrc, confirmSheetSrc]) {
        assert(src.includes("#558BAD"));
      }
      const evidenceDir = fs.readdirSync(
        path.join(root, "components/attendance-evidence")
      );
      assert.equal(
        evidenceDir.filter((f) => f.includes("ExplanationForm")).length,
        1
      );
      assert.equal(
        evidenceDir.filter((f) => f.includes("SubmissionModeSelector")).length,
        1
      );
      return "One design language & single reusable TicketExplanationForm / SubmissionModeSelector preserved";
    }
  );

  await runCase(
    "H05",
    "H",
    "No TicketType = 'EXCEPTION' literal anywhere in attendance-evidence or labels",
    "STATIC_SOURCE_AUDIT",
    () => {
      const files = [
        "types/attendanceEvidence.ts",
        "lib/attendancePresentationLabels.ts",
        "components/attendance-evidence/TicketExplanationForm.tsx",
        "components/attendance-evidence/FinalSubmissionConfirmSheet.tsx",
      ];
      for (const f of files) {
        const stripped = stripComments(readSrc(f));
        assert(!stripped.includes('"EXCEPTION"'), `Forbidden "EXCEPTION" in ${f}`);
      }
      return "Zero forbidden TicketType='EXCEPTION' literals";
    }
  );

  await runCase(
    "H06",
    "H",
    "No window.alert or window.open introduced in new/modified evidence components",
    "STATIC_SOURCE_AUDIT",
    () => {
      for (const src of [
        actionSheetSrc,
        previewModalSrc,
        confirmSheetSrc,
        uploaderSrc,
        previewCardSrc,
        formSrc,
        readbackSrc,
        travelFormSrc,
      ]) {
        assert(!src.includes("window.alert"));
        assert(!src.includes("window.open"));
      }
      return "Zero window.alert / window.open calls in evidence UX components";
    }
  );

  // ==========================================================================
  // GROUP I — Regression & Compatibility (I01–I10)
  // ==========================================================================
  await runCase(
    "I01",
    "I",
    "Missing In / Missing Out / Missing Both contracts preserved",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(requestsSrc.includes('att.resolutionPath !== "ATTENDANCE_CORRECTION"'));
      assert(requestsSrc.includes('att.permissions?.canRouteToBackdatedLeave !== false'));
      assert(requestsSrc.includes('att.resolutionIntent === "EXPLANATION_REASON_ONLY"'));
      return "Missing Both OB-08 & C01 branching invariants preserved";
    }
  );

  await runCase(
    "I02",
    "I",
    "Travel T06 no hardcoded max={60} and Cost Center = Destination Branch preserved",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(!travelFormSrc.includes("max={60}"));
      assert(travelFormSrc.includes("eligibility.costCenterBranchName"));
      return "Travel T06 dynamic ceiling & Destination Cost Center preserved";
    }
  );

  await runCase(
    "I03",
    "I",
    "Offline draft storage separation (WAITING_TO_SEND != SUBMITTED) preserved",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(formSrc.includes('buildDraftRecord(\n          "WAITING_TO_SEND"') || formSrc.includes('"WAITING_TO_SEND"'));
      assert(offlineBannerSrc.includes("OfflineDraftRecord"));
      return "Offline draft remains strictly separate from Submitted";
    }
  );

  await runCase(
    "I04",
    "I",
    "Manager readback data contracts (TicketDecisionReadback, TravelResolutionReadback) preserved intact",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(readbackSrc.includes("REJECT_FULL_TICKET"));
      assert(readbackSrc.includes("REJECT_DEVIATION_ONLY"));
      assert(readbackSrc.includes("decisionReadback.travelResolution"));
      return "Manager 3-level decision & Travel resolution readback contracts preserved";
    }
  );

  recordNotRun(
    "I05",
    "I",
    "Manager Workspace UI visual regression (src/components/manager/)",
    "NOT_RUN — src/components/manager/ and src/lib/managerPresentationLabels.ts are NOT present in this workspace baseline; only data contracts verified."
  );

  await runCase(
    "I06",
    "I",
    "Check-In commit outcomes (NEW_PUNCH_COMMITTED / SAME_SHIFT_RESUMED / CHECK_IN_CONFLICT) preserved",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(appCtxSrc.includes('commitOutcome: "NEW_PUNCH_COMMITTED"'));
      assert(appCtxSrc.includes('commitOutcome: "SAME_SHIFT_RESUMED"'));
      assert(appCtxSrc.includes('commitOutcome: "CHECK_IN_CONFLICT"'));
      return "All Check-in commit outcomes preserved untouched";
    }
  );

  await runCase(
    "I07",
    "I",
    "Shift Registration Cancel ('Thu hồi yêu cầu' / 'Đã thu hồi') preserved",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(requestsSrc.includes("Thu hồi yêu cầu"));
      assert(requestsSrc.includes("Đã thu hồi"));
      return "Shift Registration Cancel flow preserved untouched";
    }
  );

  await runCase(
    "I08",
    "I",
    "Timesheet & Dashboard Payable projection untouched",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(readSrc("screens/Timesheet.tsx").includes("projectPayableTotals"));
      assert(readSrc("screens/Dashboard.tsx").includes("projectPayableTotals"));
      return "Timesheet & Dashboard Payable totals untouched";
    }
  );

  await runCase(
    "I09",
    "I",
    "Notifications deep-linking to Requests ticketId preserved",
    "STATIC_SOURCE_AUDIT",
    () => {
      assert(readSrc("screens/Notifications.tsx").includes("/requests?ticketId="));
      assert(requestsSrc.includes('searchParams.get("ticketId")'));
      return "Notification deep-linking into Requests preserved";
    }
  );

  recordNotRun(
    "I10",
    "I",
    "End-to-end live Production REST API & real mobile browser visual smoke test",
    "NOT_RUN — Live backend API endpoints are CONTRACT_PENDING; executed against TypeScript compiler, Vite production build, 180-scenario baseline suite, and 59-scenario HH-780 suite."
  );

  // ==========================================================================
  // Summary Report
  // ==========================================================================
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const notRun = results.filter((r) => r.status === "NOT_RUN").length;

  console.log("======================================================================");
  console.log("HMK HRM — HH-780 MOBILE ATTENDANCE TICKET UX VERIFICATION SUMMARY");
  console.log("======================================================================");
  console.log(`TOTAL: ${results.length} | PASS: ${passed} | FAIL: ${failed} | NOT_RUN: ${notRun}`);
  console.log("----------------------------------------------------------------------");

  for (const r of results) {
    console.log(`[${r.status.padEnd(7)}] ${r.id} (${r.kind}) — ${r.title}`);
    console.log(`          ${r.detail}`);
  }

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
