# HMK HRM — HH-780 Mobile Attendance Ticket UX Enhancement
## Implementation Delta Report (R1.0 — Source-Aware Alignment)

- **Parent CR**: `HMK-HRM-ATT-EVIDENCE-001`
- **Primary Task**: `HH-780 / T02` (Mobile Attendance Ticket Explanation & Evidence Submission)
- **Related Scope**: `HH-764`, `T06 Travel`, `Security Ticket (HH-636)`, `Ad-hoc`
- **Business Authority**: Core FRS `v1.4.2.1` + Direct Human BA Clarifications
- **Design Principle**: One Design Language (`#558BAD` / `#446E8A` / `#F0F6FA`) — One UX — One Business Contract
- **Acceptance Status**: **HUMAN BA ACCEPTANCE: NOT GRANTED** (Pending Independent Human BA Review)

---

## 1. Executive Summary & Baseline Disclosure

This release implements all 8 actionable Employee Mobile UX enhancements (**Q01, Q02, Q03, Q04, Q05, Q07, Q08, Q09**) directly on top of the existing HMK HRM Mobile React/TypeScript/Vite codebase while strictly preserving all 24 Core FRS v1.4.2.1 / CR `HMK-HRM-ATT-EVIDENCE-001` business invariants and keeping **Q06 (File Count Policy)** untouched and **OUT OF SCOPE**.

### Source Baseline Disclosure (Manager Workspace)
- Inspection of the uploaded workspace confirmed that `src/components/manager/` and `src/lib/managerPresentationLabels.ts` are **NOT present** in this repository snapshot. The workspace contains the Employee Mobile, Attendance Evidence (`T02`), Travel Claim (`T06`), Offline Draft Store, and Mock/REST Adapter modules.
- All Manager-compatible data contracts (`AttendanceTicket`, `AttendanceTicketItem`, `SubmissionSnapshot`, `TicketDecisionReadback`, `TravelResolutionReadback`, `ManagerDecisionCode`) were preserved without breaking schema changes.

---

## 2. Q01–Q09 Source-Aware Change Register (Excluding Q06)

| Item | Scope & Requirement | Before (Source Baseline) | After (R1.0 Implementation) | Primary Files |
| :--- | :--- | :--- | :--- | :--- |
| **Q01** | **Time Violations (`LATE_IN`, `EARLY_OUT`, `LATE_OUT`)** | Only `missing_both` / `forgot_in` / `forgot_out` / `missing_checkout` had rich detail flows; Late In / Early Out / Late Out lacked a unified server-derived deviation/threshold read-only card and Late Out OT rule presentation. | Reuses single shared `TicketExplanationForm` + enhanced `RawActualContextCard` showing Ticket Type, Shift, Work Date, Scheduled Time, Valid Raw Actual Time, and read-only server-derived deviation, threshold, and Late Out OT eligible minutes (`MAX(0, LateOutMinutes - LateOutThreshold)`, all-or-none Manager policy). Unresolved thresholds stay `null` and never fabricate values. Zero manual inputs for Approved In/Out, Payable Minutes, or `claimedAdjustmentMinutes`. | `src/types/attendanceEvidence.ts`, `src/lib/evidenceValidation.ts`, `src/components/attendance-evidence/RawActualContextCard.tsx`, `src/context/AppContext.tsx`, `src/screens/Requests.tsx` |
| **Q02** | **Ad-hoc Ticket Explanation (`Đăng ký ca bổ sung`)** | No dedicated Ad-hoc ticket explanation entry or embedded Missing Out item showcase inside existing `"Đăng ký ca bổ sung"` ticket. | Seeded & wired existing Ad-hoc Ticket (`TK-ADHOC-501`, `"Đăng ký ca bổ sung"`) supporting `LATE_IN` + `EMBEDDED_MISSING_OUT` items under the single parent ticket without creating duplicate tickets. Preserves `STANDARD_SHIFT_OVERLAP` rules: `rawActualOutTime: null`, `systemClosedAt` clearly distinguished from Raw Actual Out, no standalone duplicate Missing Out ticket, no automatic `FORGOT_CHECKOUT` penalty, and no auto Check-in to Standard Shift B. | `src/types/attendanceEvidence.ts`, `src/components/attendance-evidence/RawActualContextCard.tsx`, `src/context/AppContext.tsx`, `src/screens/Requests.tsx` |
| **Q03** | **Multi-Item Submission Mode (`TicketItem` Ownership)** | `TicketExplanationForm` edited only a single explanation payload per Ticket; multi-item mixed-mode tickets had no per-item editor or multi-item immutable readback. | `submissionMode`, `exceptionCategory`, `reason`, and `attachments` are owned independently per `AttendanceTicketItem` (`TK-TV-401`, `TK-ADHOC-501`). Supports mixed modes (e.g., Item 1 `REASON_ONLY` + Item 2 `EVIDENCE_EXCEPTION`) with isolated attachments and per-item immutable submitted snapshots. Added explicit convenience button `"Áp dụng chế độ/lý do cho các mục chưa giải trình"` that never copies silently, never overwrites submitted items, and never mixes attachments. Full backward compatibility retained for legacy single-item tickets via `resolveTicketItemsForDisplay`. | `src/types/attendanceEvidence.ts`, `src/lib/evidenceValidation.ts`, `src/components/attendance-evidence/TicketExplanationForm.tsx`, `src/components/attendance-evidence/TicketSubmissionReadback.tsx`, `src/services/attendanceEvidenceAdapter.ts`, `src/context/AppContext.tsx` |
| **Q04** | **Mobile Evidence Source Action Sheet** | `EvidenceUploader` had a single generic file picker button. | Added shared `EvidenceSourceActionSheet` Bottom Sheet offering 4 options: `1. Chụp ảnh` (`image/*` + `capture="environment"`), `2. Chọn từ thư viện` (`image/*`), `3. Quay video` (`video/*` + `capture="environment"`), `4. Chọn tài liệu` (`.pdf,.doc,.docx`). Includes desktop/unsupported hardware fallback guidance (`detectEvidenceSourceCapabilities`). Strictly preserves `< 5 MB`, MIME+extension match, and `SERVER_VALIDATED` validation. | `src/components/attendance-evidence/EvidenceSourceActionSheet.tsx`, `src/components/attendance-evidence/EvidenceUploader.tsx` |
| **Q05** | **Interactive Evidence Preview** | `AttachmentPreviewCard` displayed static filename/size/thumbnail only; tapping did not open an interactive viewer. | Made `AttachmentPreviewCard` interactive (in draft, uploaded, and read-only submitted views) opening shared `EvidencePreviewModal`: **IMAGE** (full-screen + `100%–300%` zoom controls), **VIDEO** (play/pause, seek, duration, error state), **PDF** (inline iframe viewer + download fallback), **DOC/DOCX** (honest download/open fallback without faking Word rendering). Enforces owner/ticket/item authorization (`evaluateAttachmentPreviewAccess`), expired URL / missing local blob recovery messages, `URL.revokeObjectURL` cleanup, zero internal storage path leakage, zero `window.open`/`window.alert`, and strict read-only lock after submission. | `src/components/attendance-evidence/EvidencePreviewModal.tsx`, `src/components/attendance-evidence/AttachmentPreviewCard.tsx`, `src/components/attendance-evidence/EvidenceUploader.tsx`, `src/components/attendance-evidence/TicketSubmissionReadback.tsx`, `src/lib/evidenceValidation.ts` |
| **Q06** | **File Count Policy** | **OUT OF SCOPE** | **NOT MODIFIED.** Zero changes to max file count limits or attachment count rules. Verified via static guard `D07`. | *(Untouched)* |
| **Q07** | **Security Ticket Re-entry** | Attendance screen created/reused Security Tickets dynamically, while Requests tab lacked a pre-existing unexplained `PENDING` Security Ticket entry point transitioning cleanly into `TicketExplanationForm` with identical ID. | Seeded active `PENDING` Wi-Fi Security Ticket (`TK-SEC-601`) and unified entry across both `Chấm công -> Security Failure -> Existing Security Ticket` and `Yêu cầu -> Xử lý / Đã gửi -> Chi tiết phiếu -> Mở biểu mẫu giải trình`. Both entry points resolve to the exact same authoritative Ticket ID without calling `ensureSecurityTicket` again when an active `PENDING` ticket exists. Preserves HH-636 (`REASON_ONLY` 0 attachment; `EVIDENCE_EXCEPTION` requires Category + Reason + `SERVER_VALIDATED` attachment) and never bypasses security or creates a punch. | `src/context/AppContext.tsx`, `src/screens/Attendance.tsx`, `src/screens/Requests.tsx`, `src/services/attendanceEvidenceAdapter.ts` |
| **Q08** | **Final Submission Confirmation** | Clicking submit directly invoked submission without an explicit irreversible review confirmation Bottom Sheet. | Created shared `FinalSubmissionConfirmSheet` reused across both `TicketExplanationForm` and `TravelClaimExceptionForm`. Displays Ticket Type, Shift/Work Date, TicketItems, per-item Mode, Reason summary, Evidence count, and the exact irreversible warning copy (`"Vui lòng kiểm tra lại thông tin trước khi gửi. Sau khi gửi thành công, bạn không thể chỉnh sửa nội dung giải trình hoặc bằng chứng đã nộp."`) with `"Quay lại chỉnh sửa"` and `"Xác nhận gửi"`. Opening the sheet never submits; offline saves `WAITING_TO_SEND` draft without opening a false confirmation; button disables while submitting and preserves `idempotencyKey`; Missing Both C01 branch-commitment checkbox remains distinct and required beforehand. | `src/components/attendance-evidence/FinalSubmissionConfirmSheet.tsx`, `src/components/attendance-evidence/TicketExplanationForm.tsx`, `src/components/attendance-evidence/TravelClaimExceptionForm.tsx` |
| **Q09** | **Employee-Facing Content Refinement** | Technical strings (`SERVER_VALIDATED`, `WAITING_TO_SEND`, `APPROVE`, `REJECT_DEVIATION_ONLY`, `REJECT_FULL_TICKET`, `MOCK / QA`, `Controlled Correction (Audit)`, `Cost Center`, `MISSING_LOCAL_BLOB`, `Raw Actual`, `Normal Travel`, `Incident Exception`, `Claim-or-Zero`) appeared directly in Employee UI. | Added centralized `src/lib/attendancePresentationLabels.ts` mapping all statuses, modes, categories, ticket titles, Manager decisions, and runtime errors into natural, accurate Employee-facing Vietnamese **without modifying any technical enum, state value, or API payload field**. Preserved legacy `getTicketDisplayTitle("missing_both")` for backward compatibility while Employee screens render `getEmployeeTicketDisplayTitle`. | `src/lib/attendancePresentationLabels.ts`, `src/components/attendance-evidence/*.tsx`, `src/screens/Requests.tsx`, `src/screens/Attendance.tsx` |

---

## 3. File Inventory (Created & Modified)

### Created Files (5)
1. `src/lib/attendancePresentationLabels.ts` — Centralized Q09 Vietnamese presentation mappings, `EMPLOYEE_COPY`, and runtime error sanitizer (`formatEmployeeFriendlyMessage`).
2. `src/components/attendance-evidence/EvidenceSourceActionSheet.tsx` — Q04 shared mobile 4-source Bottom Sheet with platform capability detection.
3. `src/components/attendance-evidence/EvidencePreviewModal.tsx` — Q05 shared interactive media/document viewer modal with authorization guard and object URL cleanup.
4. `src/components/attendance-evidence/FinalSubmissionConfirmSheet.tsx` — Q08 shared final confirmation Bottom Sheet reused across Attendance Ticket and Travel Claim forms.
5. `scripts/verify-hh780-mobile-ux.ts` — Automated 59-scenario HH-780 QA verification suite (Groups A–I).

### Modified Files (14)
1. `src/types/attendanceEvidence.ts` — Extended item-level violation metadata (`TicketItemViolationType`, `TimeDeviationContext`, `MultiItemSubmissionContractStatus`, optional attachment `ticketItemId` / `authorizedAccessUrl` / `accessExpired`).
2. `src/lib/evidenceValidation.ts` — Added pure domain helpers (`computeEligibleLateOutOtMinutes`, `resolveTimeDeviationSummary`, `applyExplanationToUnsubmittedItems`, `resolveTicketItemsForDisplay`, `getAttachmentPreviewKind`, `isUnsafeInternalStorageReference`, `evaluateAttachmentPreviewAccess`, `formatFileSize`) and runtime `ExceptionCategory` allowlist check.
3. `src/components/attendance-evidence/AttachmentPreviewCard.tsx` — Clickable Q05 preview trigger + Q09 clean status badges + strict read-only lock.
4. `src/components/attendance-evidence/EvidenceUploader.tsx` — Q04 4-input source action sheet + Q05 preview modal + object URL lifecycle + Q09 labels.
5. `src/components/attendance-evidence/OfflineDraftBanner.tsx` — Q09 natural Vietnamese status/error messaging.
6. `src/components/attendance-evidence/RawActualContextCard.tsx` — Q01 read-only server-derived deviation/threshold/Late Out OT card + Q02 `STANDARD_SHIFT_OVERLAP` non-penalty clarity + Q09 wording.
7. `src/components/attendance-evidence/TravelComponentSummary.tsx` — Q09 natural Vietnamese component & cost-center wording.
8. `src/components/attendance-evidence/TicketSubmissionReadback.tsx` — Q03 multi-item immutable readback + Q05 read-only attachment preview + Q09 clean labels (removed `MOCK / QA` badge from Employee UI).
9. `src/components/attendance-evidence/TicketExplanationForm.tsx` — Q03 per-item independent editor & explicit convenience apply + Q08 shared confirmation sheet + Q09 wording.
10. `src/components/attendance-evidence/TravelClaimExceptionForm.tsx` — Q08 shared confirmation sheet + Q05 preview hydration + Q09 wording (dynamic ceiling preserved).
11. `src/services/attendanceEvidenceAdapter.ts` — Per-item (`itemId`) upload/submission support & per-item immutability/idempotency in `MockAttendanceEvidenceApiAdapter` (legacy single-item path preserved).
12. `src/context/AppContext.tsx` — Extended `AttendanceTicket` with `ticketItems`, `deviationContext`, `isAdhocTicket`; seeded realistic demo tickets (`TK-TV-401`, `TK-TV-402`, `TK-ADHOC-501`, `TK-SEC-601`).
13. `src/screens/Requests.tsx` — Surfaced actionable Time Violation, Ad-hoc, Security, and Missing In/Out tickets; wired multi-item/deviation props and Q07 re-entry CTA.
14. `src/screens/Attendance.tsx` — Wired shared props & Q09 labels; preserved existing `PENDING` Security Ticket reuse before `ensureSecurityTicket`.

---

## 4. Pending Backend Contracts (`CONTRACT_PENDING`)

The following server-side endpoints/schemas are explicitly modeled as `CONTRACT_PENDING` and are currently simulated only by `MockAttendanceEvidenceApiAdapter` (NOT live production APIs):

1. **Multi-Item Batch Explanation Submission (`POST /api/attendance-tickets/:ticketId/items/submit` or per-item `itemId` extension)**: Currently modeled cleanly per `itemId` in `MockAttendanceEvidenceApiAdapter` and typed with `MultiItemSubmissionContractStatus`.
2. **Server-Derived Deviation & Threshold Read Model (`TimeDeviationContext`)**: `actualDeviationMinutes`, `thresholdMinutes`, `isThresholdResolved`, `eligibleOtMinutes`, and `otApprovalPolicy` must be returned by Backend on Ticket detail retrieval; Mobile never fabricates unresolved thresholds.
3. **Authorized Attachment Preview / Presigned URL Refresh (`GET /api/attendance-tickets/:ticketId/attachments/:attachmentId/access-url`)**: Required for production CDN/object-storage viewing with expiration recovery (`accessExpired`).
4. **Live REST Synchronization (`RestAttendanceEvidenceApiAdapter`)**: Existing `CONTRACT_PENDING` production endpoints from CR `HMK-HRM-ATT-EVIDENCE-001` remain unchanged.

---

## 5. Preserved Business Invariants Confirmation

- No `TicketType = "EXCEPTION"` exists anywhere in types, adapters, or UI.
- `submissionMode` belongs strictly to `AttendanceTicketItem`.
- Zero Employee input fields for Approved In/Out, Payable Minutes, or `claimedAdjustmentMinutes`.
- `REASON_ONLY` never authorizes Missing Time Regularization.
- `EVIDENCE_EXCEPTION` strictly enforces Category + Reason + `SERVER_VALIDATED` attachment (`< 5 MB`, MIME+extension match).
- Submitted snapshots remain immutable; offline drafts (`WAITING_TO_SEND`) remain strictly separate from `SUBMITTED`.
- Security failures never create punches or bypass security guards.
- Travel T06 dynamic ceiling (no `max={60}`), Claim-or-Zero isolation, and Destination Branch Cost Center remain intact.
- Check-in outcomes (`NEW_PUNCH_COMMITTED` / `SAME_SHIFT_RESUMED` / `CHECK_IN_CONFLICT`), Shift Registration Cancel (`Thu hồi yêu cầu` / `Đã thu hồi`), Timesheet, Dashboard, and Notification deep-linking remain untouched.
