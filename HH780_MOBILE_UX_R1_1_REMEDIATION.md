# HMK HRM — HH-780 Mobile Ticket UX R1.1 Remediation Report

- **Patch Version**: R1.1 — Multi-Item Submission & Evidence Integrity Patch
- **Parent Baseline**: HH-780 Mobile Attendance Ticket UX Enhancement R1.0 (`HMK-HRM-ATT-EVIDENCE-001`)
- **Business Authority**: Core FRS v1.4.2.1 + HH-764 + HH-780 + HH-636
- **Acceptance Status**: **HUMAN BA ACCEPTANCE: NOT GRANTED** (Pending Independent Human BA Review)

---

## 1. Executive Summary

R1.1 resolves all **7 source-integrity findings (`F01`–`F07`)** identified during Independent Human BA review of R1.0 without rebuilding the application, altering accepted R1.0 UX (`Q01`–`Q05`, `Q07`–`Q09`), changing established HRM business rules, or introducing `Q06` (file count policy remains **OUT OF SCOPE**).

| Finding | Area | Status | Summary of Remediation |
| :--- | :--- | :--- | :--- |
| **F01** | Multi-item Offline Draft Persistence | **RESOLVED** | Extended `OfflineDraftRecord` (`payload.items`) and `TicketExplanationForm` to persist, auto-save, hydrate, and retry multi-item drafts while preserving submitted immutable snapshots and surfacing `SAVE_FAILED` truthfully. |
| **F02** | Sequential Multi-item Partial Submission Recovery | **RESOLVED** | Added per-item submit outcome tracking (`IDLE`/`SUBMITTING`/`SUBMITTED`/`FAILED`), immediate locking of succeeded items, derived presentation-only `PARTIALLY_SUBMITTED` recovery banner, and focused retry for failed/remaining items only. |
| **F03** | Unknown `TicketItem` Identity Fallback | **RESOLVED** | Eliminated fallback from unknown/missing/cross-ticket `itemId` to parent `explanationItem` in both `MockAttendanceEvidenceApiAdapter.submitExplanation()` and `AppContext.submitTicketExplanation()`, returning explicit `ITEM_NOT_FOUND`, `ITEM_TICKET_MISMATCH`, `ITEM_ID_REQUIRED`, and `ITEM_ALREADY_SUBMITTED` codes while preserving legacy single-item compatibility. |
| **F04** | React Context Stale-State Overwrite Risk | **RESOLVED** | Refactored `AppContext.submitTicketExplanation()` to use `attendanceTicketsRef`, in-flight duplicate-target locking, authoritative `getTicketDetail` readback, functional `setAttendanceTickets((prev) => ...)` with `reconcileTicketItemsMonotonically()`, monotonic merge in `upsertMockTicket`, and derived `activeCorrectionTicket` in `Requests.tsx`. |
| **F05** | Per-TicketItem Evidence Binding Integrity | **RESOLVED** | Propagated `ticketItemId` from `EvidenceUploader` through `UploadEvidenceRequest` (`HttpAttendanceEvidenceApiAdapter` FormData and `MockAttendanceEvidenceApiAdapter`), enforced item ownership in `validateExplanationSubmission` and `validateAuthoritativeAttachments()`, and locked attachments to submitted items (`ATTACHED_TO_SUBMISSION` + `lockedToItemId`). |
| **F06** | Evidence Preview Reopen / URL Lifecycle | **RESOLVED** | Updated `EvidencePreviewModal`, `EvidenceUploader`, and `evaluateAttachmentPreviewAccess()` so `localBlobKey` always re-hydrates fresh blobs (never bypassed by stale/revoked `blob:` `previewUrl`), enforced `authorizedAccessExpiresAt` expiry checks, handled `REVOKED_OBJECT_URL` / missing blob / scope errors cleanly, and revoked only component-owned object URLs on close/switch/unmount. |
| **F07** | Executable React UI Integration Coverage | **RESOLVED** | Added `scripts/verify-hh780-r11-ui-integration.tsx` (+ `scripts/setup-happy-dom.ts`) executing real React 19 DOM rendering (`happy-dom` + `react-dom/client` + `React.act`) across `AppProvider`, `TicketExplanationForm`, `FinalSubmissionConfirmSheet`, `TicketSubmissionReadback`, `EvidencePreviewModal`, and `TravelClaimExceptionForm` covering `QA-01`–`QA-20` and `EVID-01`–`EVID-07`. |

---

## 2. Detailed Remediation by Finding (Before vs. After)

### F01 — Multi-Item Offline Draft Persistence
- **Root Cause (R1.0)**: `TicketExplanationForm.tsx` short-circuited draft restoration and auto-save when `isMultiItemMode` was true (`if (isMultiItemMode) return;`), and its offline submit handler skipped `offlineDraftStore.saveDraft()` while still showing a draft-saved message.
- **Implementation Changes**:
  - `src/types/attendanceEvidence.ts`: Added `OfflineDraftItemPayload` and optional `items?: OfflineDraftItemPayload[]` on `OfflineDraftRecord["payload"]`.
  - `src/services/offlineDraftStore.ts`: Extended `deleteDraftWithBlobs()` to collect `localBlobKey` values from `payload.items`; added `deleteBlob(blobKey)` selective cleanup helper and `simulateSaveFailureForQa` fault-injection flag throwing `Error("SAVE_FAILED")` for QA verification.
  - `src/components/attendance-evidence/TicketExplanationForm.tsx`:
    - Removed `isMultiItemMode` early returns in both draft restoration and auto-save `useEffect`s (guarded by `draftRestoreDone` to prevent mount race overwrites).
    - Serialized only mutable items (`!isImmutable && !isSubmitted`) with isolated `itemId`, `itemType`, `submissionMode`, `exceptionCategory`, `reason`, `attachments` (stripping transient `blob:` `previewUrl` while retaining `localBlobKey`), `idempotencyKey`, and draft status.
    - On remount restoration, strictly skipped already-submitted immutable items so submitted snapshots are never overwritten, while hydrating local blobs for mutable items and revoking minted object URLs on cleanup.
    - Wrapped every `offlineDraftStore.saveDraft()` call in `try/catch`; when persistence fails (`SAVE_FAILED`), clears `draftSavedNotice` and surfaces explicit `formError` / `draftSaveError` — never falsely claiming a draft was saved.
    - Updated `handleDiscardDraft()` in multi-item mode to reset only mutable items without touching immutable submitted items.
  - `src/services/attendanceEvidenceAdapter.ts`: Extended `runOfflineDraftRevalidationAndRetry()` to validate, upload pending per-item blobs with `ticketItemId`, sequentially submit mutable items, prune committed items from the draft on partial success, and return `PARTIALLY_SUBMITTED` or `SUBMITTED` with `itemResults`.

### F02 — Sequential Multi-Item Partial Submission Recovery
- **Root Cause (R1.0)**: Multi-item sequential submission returned immediately on first item failure with only a single inline error string, lacked explicit per-item submit status, had no derived partial-recovery UX, and risked confusing employees about which items were locked vs. still editable.
- **Implementation Changes**:
  - `src/types/attendanceEvidence.ts`: Added presentation-only `DerivedMultiItemUiState = "NOT_SUBMITTED" | "PARTIALLY_SUBMITTED" | "ALL_SUBMITTED"` (explicitly NOT a new persisted backend Ticket status).
  - `src/lib/evidenceValidation.ts`: Added `deriveMultiItemSubmissionProgress()` computing derived UI state and counts (`totalCount`, `submittedCount`, `failedCount`, `remainingCount`).
  - `src/components/attendance-evidence/TicketExplanationForm.tsx`:
    - Added `submitStatus` (`IDLE` | `SUBMITTING` | `SUBMITTED` | `FAILED`) and `lastSubmitError` per item in `InternalItemEditorState`.
    - Immediately locks each item in React state (`isImmutable: true, isSubmitted: true, submitStatus: "SUBMITTED"`) as soon as `onSubmit` succeeds for that item.
    - On failure, marks only the failed item `FAILED` with its error, stops the sequential loop so remaining items stay editable with preserved inputs and stable `idempotencyKey`, focuses the failed item tab, and renders the amber `PARTIALLY_SUBMITTED` recovery banner (`data-derived-ui-state="PARTIALLY_SUBMITTED"`).
    - Added focused retry CTA (`Gửi lại X mục chưa gửi`) that opens `FinalSubmissionConfirmSheet` strictly scoped to remaining mutable items — never resubmitting already-locked items.
  - `src/context/AppContext.tsx` & `src/screens/Requests.tsx`: Preserved partial retry state (`partialSuccess: true`) so the modal stays open with partial recovery feedback instead of showing a false all-items success toast.

### F03 — Unknown `TicketItem` Identity Fallback
- **Root Cause (R1.0)**: `MockAttendanceEvidenceApiAdapter.submitExplanation()` fell back to parent `ticket.explanationItem` when a supplied `itemId` was not found in `ticket.ticketItems`, risking silent corruption of parent snapshots.
- **Implementation Changes**:
  - `src/services/attendanceEvidenceAdapter.ts`: Enforced strict `TicketItem` identity resolution in `submitExplanation()`:
    - Missing `itemId` on a multi-item ticket -> HTTP `400` `ITEM_ID_REQUIRED`.
    - `itemId` belonging to another ticket -> HTTP `403` `ITEM_TICKET_MISMATCH`.
    - Unknown `itemId` not belonging to target ticket -> HTTP `404` `ITEM_NOT_FOUND`.
    - Already-submitted item (with a different `idempotencyKey`) -> HTTP `409` `ITEM_ALREADY_SUBMITTED`.
    - Legacy single-item tickets (no `ticketItems` array, omitted `itemId`) remain 100% backward-compatible.
  - `src/context/AppContext.tsx`: Mirrored identical strict F03 identity checks in `submitTicketExplanation()` and propagated structured `errorCode` on all rejection paths.

### F04 — React Context Stale-State Overwrite Risk
- **Root Cause (R1.0)**: `AppContext.submitTicketExplanation()` captured `targetTicket` before awaiting network calls and replaced `ticketItems` from that stale closure snapshot; `Requests.tsx` also held a separate `correctionTicket` copy in modal state. Under delayed/interleaved multi-item responses, an earlier request could overwrite a later-committed sibling item.
- **Implementation Changes**:
  - `src/lib/evidenceValidation.ts`: Added `reconcileTicketItemsMonotonically()` so already-locked local items or authoritative server-locked items can never be downgraded back to `NOT_SUBMITTED`.
  - `src/context/AppContext.tsx`:
    - Added `attendanceTicketsRef` (kept synchronously updated) and `inFlightSubmitTargetsRef` (guards rapid duplicate submits on the same `ticketId::itemId` target).
    - Fetches authoritative `getTicketDetail()` after commit and updates `attendanceTickets` via functional `setAttendanceTickets((prev) => ...)` using `reconcileTicketItemsMonotonically()`.
  - `src/services/attendanceEvidenceAdapter.ts`: Applied monotonic `ticketItems` merge inside `upsertMockTicket()` so React `useEffect` sync calls can never downgrade server-committed items during concurrent tests.
  - `src/screens/Requests.tsx`: Derived `activeCorrectionTicket` via `React.useMemo` from latest `attendanceTickets` by ID instead of reading a stale modal state copy.

### F05 — Per-TicketItem Evidence Binding Integrity
- **Root Cause (R1.0)**: `UploadEvidenceRequest` lacked `ticketItemId`, allowing attachments uploaded for Item A to be attached to Item B on the same multi-item ticket without server-registry ownership rejection.
- **Implementation Changes**:
  - `src/services/attendanceEvidenceAdapter.ts`:
    - Added optional `ticketItemId?: string | null` to `UploadEvidenceRequest` (forwarded in `HttpAttendanceEvidenceApiAdapter` FormData and stored/validated in `MockAttendanceEvidenceApiAdapter.attachmentsRegistry`).
    - Rejected uploads to multi-item tickets when `ticketItemId` is missing (`ITEM_ID_REQUIRED`) or invalid (`ITEM_NOT_FOUND`).
    - Extended `validateAuthoritativeAttachments()` to enforce authoritative `ticketItemId`, `ticketId`, `employeeId`, `SERVER_VALIDATED` state, and submission lock (`ATTACHED_TO_SUBMISSION`, `lockedToTicketId`, `lockedToItemId`), returning `ATTACHMENT_ITEM_MISMATCH` / `ATTACHMENT_ALREADY_BOUND` / `ATTACHMENT_TICKET_MISMATCH` / `OWNERSHIP_MISMATCH` / `ATTACHMENT_NOT_VALIDATED`.
    - Locked attachments on successful submission so submitted snapshots cannot be rebound to another item.
  - `src/lib/evidenceValidation.ts`: Extended `isAttachmentSubmissionEligible()` and `validateExplanationSubmission()` with optional `ticketItemId` binding check.
  - `src/components/attendance-evidence/EvidenceUploader.tsx` & `TicketExplanationForm.tsx`: Forwarded `ticketItemId` into `uploadEvidence()` and client-side per-item validation.

### F06 — Evidence Preview Reopen / URL Lifecycle
- **Root Cause (R1.0)**: `EvidencePreviewModal` skipped `offlineDraftStore.getBlob(localBlobKey)` whenever a non-empty `previewUrl` string was present — even if that `blob:` URL had already been revoked after item switch, modal close, or remount. `evaluateAttachmentPreviewAccess()` also did not verify `authorizedAccessExpiresAt` timestamps.
- **Implementation Changes**:
  - `src/types/attendanceEvidence.ts`: Added optional `authorizedAccessExpiresAt?: string` on `EvidenceAttachment`.
  - `src/lib/evidenceValidation.ts`: Updated `evaluateAttachmentPreviewAccess()` to return `sourceKind` (`AUTHORIZED_REMOTE` | `LOCAL_BLOB` | `LIVE_PREVIEW_URL`), prioritize `localBlobKey` hydration over transient `blob:` `previewUrl`, check `authorizedAccessExpiresAt <= Date.now()` (`ACCESS_EXPIRED`), and handle `REVOKED_OBJECT_URL`.
  - `src/components/attendance-evidence/EvidencePreviewModal.tsx`: Always prefers `authorizedAccessUrl`; when `localBlobKey` exists without remote URL, unconditionally loads fresh Blob from `offlineDraftStore.getBlob()` and mints a modal-owned object URL; probes raw `blob:` URLs if no `localBlobKey` exists; revokes ONLY modal-owned URLs on close/switch/unmount.
  - `src/components/attendance-evidence/EvidenceUploader.tsx`: Hydrates fresh thumbnail object URLs (`hydratedThumbUrls`) from `offlineDraftStore.getBlob()` across item switches and ticket reopens, revoking only effect-owned URLs on cleanup.

### F07 — Executable React UI Integration Coverage
- **Root Cause (R1.0)**: R1.0 verification relied on domain unit tests, mock adapter calls, and static source audits without executing rendered React component trees + React Context state transitions.
- **Implementation Changes**:
  - Installed `happy-dom` as a `devDependency`.
  - Added `scripts/setup-happy-dom.ts` and `scripts/verify-hh780-r11-ui-integration.tsx` executing 27 automated cases (`QA-01`–`QA-20` real React 19 DOM integration + `EVID-01`–`EVID-07` attachment ownership matrix).
  - Updated `scripts/verify-hh780-mobile-ux.ts` (`B02`, `C02`) to pass `ticketItemId` on multi-item uploads and align duplicate-item error assertions with F03/F05 hardening.

---

## 3. Changed Files Inventory

| File | Category | Role in R1.1 |
| :--- | :--- | :--- |
| `package.json` / `package-lock.json` | DevDependency | Added `happy-dom` for executable React 19 DOM UI integration tests (F07) |
| `src/types/attendanceEvidence.ts` | Types | `DerivedMultiItemUiState`, `OfflineDraftItemPayload`, `OfflineDraftRecord.payload.items`, `EvidenceAttachment.authorizedAccessExpiresAt` (F01, F02, F06) |
| `src/services/offlineDraftStore.ts` | Storage | Multi-item blob cleanup, `deleteBlob()`, `simulateSaveFailureForQa` (F01) |
| `src/lib/evidenceValidation.ts` | Domain Logic | `deriveMultiItemSubmissionProgress`, `reconcileTicketItemsMonotonically`, per-item `ticketItemId` validation, F06 preview source/expiry evaluation (F02, F04, F05, F06) |
| `src/services/attendanceEvidenceAdapter.ts` | API Adapter | Strict F03 `itemId` guard, F05 `ticketItemId` upload/registry/immutability lock, F01 multi-item offline retry, F04 monotonic `upsertMockTicket`, authoritative `ticketItems` in `getTicketDetail` |
| `src/context/AppContext.tsx` | State | `attendanceTicketsRef`, `inFlightSubmitTargetsRef`, functional monotonic reconciliation, authoritative readback, structured `errorCode` propagation, multi-item draft retry reconciliation (F01–F05) |
| `src/components/attendance-evidence/TicketExplanationForm.tsx` | UI Form | F01 multi-item draft save/restore/truthful `SAVE_FAILED`, F02 per-item status + `PARTIALLY_SUBMITTED` recovery banner + retry failed items only, F05 per-item validation, F06 blob hydration cleanup |
| `src/components/attendance-evidence/EvidenceUploader.tsx` | UI Uploader | F05 `ticketItemId` upload binding, F06 thumbnail hydration & cleanup across item switches |
| `src/components/attendance-evidence/EvidencePreviewModal.tsx` | UI Preview | F06 fresh `localBlobKey` re-hydration, revoked URL probe, strict modal-owned URL cleanup |
| `src/screens/Requests.tsx` | Screen | F04 derived `activeCorrectionTicket` from latest `attendanceTickets`, F02 partial retry handling |
| `scripts/setup-happy-dom.ts` | QA Infra | Pre-ReactDOM `happy-dom` environment bootstrap (F07) |
| `scripts/verify-hh780-r11-ui-integration.tsx` | QA Suite | 27 executable React 19 DOM + Evidence Integrity Matrix tests (`QA-01`–`QA-20`, `EVID-01`–`EVID-07`) |
| `scripts/verify-hh780-mobile-ux.ts` | QA Suite | Updated `B02`/`C02` helper to supply `ticketItemId` per F05 |

---

## 4. Preserved Design Language & Business Non-Regression

- **Design Language**: 100% preserved (`#558BAD`, `#446E8A`, `#F0F6FA`, existing rounded card surfaces, existing bottom-sheet patterns, single reusable `TicketExplanationForm` & `SubmissionModeSelector`). No UI redesign performed.
- **Accepted R1.0 Scope Preserved**: `Q01` (Late In / Early Out / Late Out), `Q02` (Ad-hoc + Embedded Missing Out), `Q03` (TicketItem-level `submissionMode`), `Q04` (Four-source Evidence Action Sheet), `Q05` (Shared Evidence Preview Modal), `Q07` (Security Ticket re-entry), `Q08` (Shared Final Submission Confirmation Sheet), `Q09` (Centralized Vietnamese presentation labels).
- **Q06 File Count Policy**: Explicitly **OUT OF SCOPE** — not introduced or modified.
- **Established Business Rules**:
  - Zero manual Missing Time inputs (`type="time"` absent) and zero client-claimed adjustment minutes (`OB-02`).
  - Zero `TicketType = "EXCEPTION"` literals anywhere in the codebase.
  - `PARTIALLY_SUBMITTED` is strictly a derived presentation state (`DerivedMultiItemUiState`); persisted backend Ticket status remains `PENDING` until backend/manager transitions occur.
  - Missing Both (`C01`), Travel (`T06`), Check-In commit outcomes, Shift Registration cancel, Timesheet/Dashboard payable projections, and Manager data readback contracts (`TicketDecisionReadback`, `TravelResolutionReadback`) remain intact.

---

## 5. Remaining `CONTRACT_PENDING` Backend Contracts

The following backend REST contracts are **NOT** implemented on a live production server in this workspace and remain explicitly marked `CONTRACT_PENDING`:

1. **Multi-Item Atomic / Batch Explanation Submission API**: Current production-typed `HttpAttendanceEvidenceApiAdapter` executes per-item sequential `POST /api/v1/attendance/tickets/{ticketId}/explanations` calls; an atomic multi-item batch endpoint remains `CONTRACT_PENDING`.
2. **Server-Authoritative Per-Item Attachment Ownership Binding**: `HttpAttendanceEvidenceApiAdapter.uploadEvidence()` now appends `ticketItemId` in multipart `FormData`, but production server enforcement of `ticketItemId` ownership and post-submit `ATTACHED_TO_SUBMISSION` locking remains `CONTRACT_PENDING` (verified in `MockAttendanceEvidenceApiAdapter` only).
3. **Presigned / Authorized Evidence Access URL Issuance & Refresh**: Client expiry validation (`authorizedAccessExpiresAt` / `accessExpired`) is enforced, while production signed-URL issuance/refresh endpoints remain `CONTRACT_PENDING`.
4. **Live Production Attendance/Travel REST Endpoints**: All physical endpoints in `HttpAttendanceEvidenceApiAdapter` remain `CONTRACT_PENDING`; runtime QA executed against `MockAttendanceEvidenceApiAdapter` and `offlineDraftStore`.

---

*Prepared for Independent Human BA Review — **HUMAN BA ACCEPTANCE: NOT GRANTED.***
