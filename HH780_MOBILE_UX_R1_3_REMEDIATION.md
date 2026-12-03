# HMK HRM — HH-780 MOBILE TICKET UX
## VERSION R1.3 — OFFLINE STORAGE CONSISTENCY & CLEANUP INTEGRITY REMEDIATION REPORT

- **Parent Baseline:** `HMK_HRM_HH780_Mobile_Ticket_UX_R1_2_Source.zip`
- **Target Artifact:** `HMK_HRM_HH780_Mobile_Ticket_UX_R1_3_Source.zip`
- **Business Authority:** Core FRS v1.4.2.1 + HH-764 + HH-780
- **Acceptance Authority:** Independent Human BA
- **Final Acceptance:** **NOT GRANTED** (Pending Independent Human BA Review)

---

## 1. EXECUTIVE SUMMARY & PRESERVED BASELINE

R1.3 is a narrow source-integrity and artifact-hygiene patch built directly on top of the verified R1.2 source baseline. No application rebuild, no UI redesign, no Manager decision changes, and no Core FRS business rule changes were introduced.

### Preserved HH-780 / HH-764 / Core FRS v1.4.2.1 Scope
- **Q01** — Time Violation Explanation (`LATE_IN`, `EARLY_OUT`, `LATE_OUT`).
- **Q02** — Ad-hoc Attendance Explanation (`ADHOC_ATTENDANCE` + embedded `MISSING_OUT`).
- **Q03** — Per-`TicketItem` `submissionMode` (`REASON_ONLY`, `EVIDENCE_EXCEPTION`, `PAPER_HANDOVER`).
- **Q04** — Four-source Evidence Action Sheet (`Chụp ảnh trực tiếp`, `Chọn ảnh từ thư viện`, `Chọn hoặc quay video`, `Tải tài liệu (PDF / Word)`).
- **Q05** — Shared Evidence Preview Modal across Image, Video, PDF, and DOC/DOCX.
- **Q06** — **OUT OF SCOPE** (Preserved existing 3-file / 20MB per-file policy).
- **Q07** — Security Ticket Re-entry & Two-Stage Provisional Binding.
- **Q08** — Shared Final Submission Confirmation Sheet (`FinalSubmissionConfirmSheet`).
- **Q09** — Centralized Natural Vietnamese Employee Labels (`attendancePresentationLabels.ts`).
- **R1.1 / R1.2 Remediations Preserved** — `F01`–`F07` and `R11-F08`–`R11-F12` remain 100% intact and passing.

---

## 2. ROOT CAUSE & REMEDIATION SUMMARY BY FINDING

| Finding ID | Severity | Title | Root Cause in R1.2 | R1.3 Source Remediation | Verification Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **R12-F01** | HIGH | Stale IndexedDB Read After `MEMORY_ONLY` Fallback | `getDraft()`, `listDraftsForEmployee()`, and `getBlob()` preferred `window.indexedDB` whenever `openDB()` succeeded. If an earlier `DURABLE_SAVED` record existed in IndexedDB and a later write failed into `memDrafts` / `memBlobs` (`MEMORY_ONLY`), subsequent reads returned the stale IndexedDB record once IndexedDB became readable again. | Added strictly monotonic in-session `sessionRevision` tracking (`sessionRevisionCounter`, `latestDraftRevisionByKey`, `latestBlobRevisionByKey`) and deterministic conflict resolution (`resolveAuthoritativeDraftRecord`, `resolveAuthoritativeBlobRecord`) across `saveDraftWithDurability`, `getDraft`, `listDraftsForEmployee`, `saveBlobWithDurability`, and `getBlob`. Older async writes or stale IndexedDB records can never overwrite or shadow a newer in-session `MEMORY_ONLY` record. | **SOURCE VERIFIED** (`STORE-R13-01` .. `STORE-R13-08`: 8/8 PASS) |
| **R12-F02** | HIGH | Silent IndexedDB Cleanup Transaction Failure | `deleteDraftRecordOnly()`, `deleteBlob()`, and `deleteDraftWithBlobs()` caught IndexedDB errors (`catch { // fall through }`), omitted `tx.onerror` / `tx.onabort` / `req.onerror` handlers, and still deleted `memDrafts` / `memBlobs`, falsely reporting cleanup completion when IndexedDB deletion failed or aborted. | Removed silent catch blocks; attached `req.onerror`, `tx.onerror`, and `tx.onabort` handlers on all IndexedDB delete/cleanup transactions; introduced `DraftCleanupLifecycleState` (`SERVER_COMMITTED`, `LOCAL_CLEANUP_COMPLETED`, `LOCAL_CLEANUP_FAILED`), `cleanupCommittedTicketDraft()`, `reconcileDraftAgainstAuthoritativeTicket()`, and `hasPendingCleanup()`. | **SOURCE VERIFIED** (`CLEAN-01` .. `CLEAN-12`: 12/12 PASS) |
| **R12-F03** | MEDIUM | Cleanup Failure Not Reconciled by UI | `AppContext.submitTicketExplanation()` treated post-submit cleanup as fire-and-forget and discarded `draftCleanupStatus`. If local IndexedDB cleanup failed after a confirmed server commit, reopening the Ticket could read stale persisted draft data from IndexedDB. | `AppContext.submitTicketExplanation()` now awaits `offlineDraftStore.cleanupCommittedTicketDraft()`, records per-ticket cleanup status, and returns `draftCleanupStatus` and `draftCleanupNotice`. `TicketExplanationForm.tsx` reconciles persisted drafts against authoritative submitted items on mount (`reconcileDraftAgainstAuthoritativeTicket`) and displays a non-alarming amber reconciliation notice (`data-testid="draft-cleanup-reconciliation-notice"`) when `draftCleanupStatus === "FAILED"`, while keeping the server commit `SUBMITTED` and immutable. | **SOURCE VERIFIED** (`UI-CLEAN-01` .. `UI-CLEAN-06`: 6/6 PASS) |
| **R12-F04** | MEDIUM | Inaccurate Fake IndexedDB Blob KeyPath | `createFakeIndexedDB()` in `scripts/verify-hh780-r12-integrity.tsx` keyed every objectStore using `const key = val.draftKey ?? val.blobKey`. Because `StoredLocalBlob` contains both `draftKey` and `blobKey`, blobs in the `blobs` store (`keyPath: "blobKey"`) were mistakenly stored under `draftKey`. | Updated `createFakeIndexedDB()` to track per-store metadata (`keyPath` and `indexes`) from `createObjectStore(name, { keyPath })`, store records strictly under `val[storeMeta.keyPath]`, roll back mutations on `tx.onabort`, and support fault injection (`failNextPut`, `failAllPuts`, `failNextDelete`, `failAllDeletes`, `abortNextTransaction`). | **SOURCE VERIFIED** (`IDB-HARNESS-01` .. `IDB-HARNESS-03` + `STORE-05`: PASS) |
| **R12-F05** | LOW | Technical Storage Enums Leaking into Employee UI | Employee-facing Vietnamese banners and error messages rendered raw technical enum literals `(MEMORY_ONLY)` and `(SAVE_FAILED)` in visible DOM text. | Kept `DURABLE_SAVED`, `MEMORY_ONLY`, `SAVE_FAILED`, and `LOCAL_CLEANUP_FAILED` in TypeScript types, internal state, and diagnostic DOM attributes (`data-storage-durability`, `data-storage-outcome`, `data-cleanup-status`), while replacing all employee-visible strings with natural Vietnamese copy in `EMPLOYEE_COPY` across `OfflineDraftBanner.tsx`, `TicketExplanationForm.tsx`, `EvidenceUploader.tsx`, `TravelClaimExceptionForm.tsx`, and `offlineDraftStore.ts`. | **SOURCE VERIFIED** (`TERM-01` .. `TERM-04`: 4/4 PASS) |
| **R12-G01** | VERIFICATION REQUIRED | Concurrent Per-Item Draft Cleanup | In R1.2, partial multi-item draft cleanup performed an unserialized `getDraft -> filter -> saveDraft` sequence. Overlapping concurrent commits of Item A and Item B on the same Ticket could both read `[ItemA, ItemB]`, causing the second writer to resurrect the first committed item in the persisted draft. | Implemented immediate pre-lock committed-item registration (`committedItemIdsByDraftKey`) plus a per-`draftKey` FIFO serialization lock (`withDraftKeyLock`) inside `offlineDraftStore.cleanupCommittedTicketDraft()`. Concurrent cleanups on the same `draftKey` serialize deterministically without blocking unrelated Tickets. | **SOURCE VERIFIED** (`RACE-01` .. `RACE-07`: 7/7 PASS) |

---

## 3. DETAILED SOURCE CHANGES & BEFORE / AFTER EVIDENCE

### 3.1 R12-F01 — Deterministic Monotonic Read Consistency (`src/services/offlineDraftStore.ts`)
- **Before (R1.2):**
  - `saveDraftWithDurability()` fell back to `this.memDrafts.set(record.draftKey, memRecord)` when IndexedDB failed, leaving any older durable record intact inside IndexedDB.
  - `getDraft(draftKey)` queried IndexedDB first and returned `idbResult` without checking whether `this.memDrafts.get(draftKey)` held a newer `MEMORY_ONLY` revision written during an IndexedDB write failure.
- **After (R1.3):**
  - Every `saveDraftWithDurability()` and `saveBlobWithDurability()` call increments `sessionRevisionCounter` (`nextRevision()`) before starting async IndexedDB I/O and records the latest revision in `latestDraftRevisionByKey` / `latestBlobRevisionByKey`.
  - If an older async write finishes after a newer revision was already issued for the same key, it is guarded from overwriting `memDrafts` / `memBlobs`.
  - `resolveAuthoritativeDraftRecord(idbRec, memRec)` and `resolveAuthoritativeBlobRecord(idbRec, memRec)` compare `sessionRevision` (with timestamp tie-breaker) so `getDraft()`, `listDraftsForEmployee()`, and `getBlob()` always return the newest in-session record even when IndexedDB is readable again and still holds an older durable copy.
  - When IndexedDB recovers on a subsequent save, the new higher-revision `DURABLE_SAVED` record overwrites IndexedDB and clears the volatile `memDrafts` fallback entry.

### 3.2 R12-F02 — Truthful IndexedDB Cleanup Transactions (`src/services/offlineDraftStore.ts`, `src/types/attendanceEvidence.ts`)
- **Before (R1.2):**
  - `deleteDraftRecordOnly`, `deleteBlob`, and `deleteDraftWithBlobs` wrapped IndexedDB calls in `try { ... } catch { // fall through }` and unconditionally deleted from `memDrafts` / `memBlobs`.
- **After (R1.3):**
  - All IndexedDB delete transactions attach `req.onerror`, `tx.onerror`, and `tx.onabort` handlers and reject on transaction failure or abort.
  - `cleanupCommittedTicketDraft()` separates the post-commit lifecycle into:
    1. `SERVER_COMMITTED`: Immediately registers the committed item ID(s) in `committedItemIdsByDraftKey` (and `fullyCommittedDraftRevisionByKey` when all items on the ticket are committed). `sanitizeDraftAgainstCommittedState()` filters out committed items on every `getDraft()` / `listDraftsForEmployee()` call so a committed item can **never** reappear as an active editable draft even if IndexedDB deletion fails.
    2. `LOCAL_CLEANUP_COMPLETED` (`status: "CLEANED" | "SKIPPED"`): Physical IndexedDB deletion/update and memory cleanup succeeded.
    3. `LOCAL_CLEANUP_FAILED` (`status: "FAILED"`): Physical IndexedDB deletion/update failed or aborted; records a `PendingCleanupState` entry in `pendingCleanupByDraftKey` for subsequent reconciliation via `reconcileDraftAgainstAuthoritativeTicket()`.

### 3.3 R12-F03 — UI & Context Cleanup Failure Reconciliation (`src/context/AppContext.tsx`, `src/components/attendance-evidence/TicketExplanationForm.tsx`, `src/screens/Requests.tsx`, `src/screens/Attendance.tsx`)
- **Before (R1.2):**
  - `AppContext.submitTicketExplanation()` did not surface `draftCleanupStatus` to the UI, and `TicketExplanationForm` restored any draft returned by `getDraft(draftKey)` on mount without reconciling against authoritative submitted `ticketItems`.
- **After (R1.3):**
  - `AppContext.submitTicketExplanation()` awaits `offlineDraftStore.cleanupCommittedTicketDraft(...)`, stores the result in `draftCleanupStatusByTicketRef`, and returns `draftCleanupStatus`, `draftCleanupError`, and `draftCleanupNotice`.
  - When `res.ok === true` and `res.draftCleanupStatus === "FAILED"`, the submission remains **`SUBMITTED` (immutable)** and never displays a submission error. Instead, `TicketExplanationForm` renders a friendly amber notice (`data-testid="draft-cleanup-reconciliation-notice"`, `data-cleanup-status="FAILED"`):
    > *"Đã gửi giải trình thành công. Bản nháp cục bộ trên thiết bị sẽ được tự động dọn dẹp ở lần đồng bộ tiếp theo."*
  - On Ticket reopen/mount, `TicketExplanationForm` invokes `offlineDraftStore.reconcileDraftAgainstAuthoritativeTicket(...)` for any authoritative submitted item(s), physically removing stale IndexedDB draft data once IndexedDB has recovered.

### 3.4 R12-F04 — Accurate Fake IndexedDB KeyPath & Historical R1.2 Impact Disclosure (`scripts/verify-hh780-r12-integrity.tsx`)
- **Before (R1.2):**
  - In `scripts/verify-hh780-r12-integrity.tsx`, `makeStore` inside `createFakeIndexedDB()` executed:
    ```ts
    const key = val.draftKey ?? val.blobKey;
    storeMap.set(key, structuredCloneIfPossible(val));
    ```
  - Because `StoredLocalBlob` has both `draftKey` and `blobKey`, `val.draftKey ?? val.blobKey` evaluated to `val.draftKey`, storing blobs under `draftKey` instead of `blobKey`.
- **After (R1.3) & Historical Test Disposition Disclosure:**
  - `createFakeIndexedDB()` now inspects each objectStore's configured `keyPath` (`"draftKey"` for `drafts`, `"blobKey"` for `blobs`) and stores records strictly under `val[storeMeta.keyPath]`.
  - **Exact Historical Test Case Disposition Change (`STORE-05`)**:
    - In R1.2, `STORE-05` (*"Blob save durability classification distinguishes DURABLE_SAVED, MEMORY_ONLY, and SAVE_FAILED"*) passed only because it checked `r1.outcome === "DURABLE_SAVED"` without calling `offlineDraftStore.getBlob("blob-st05")`.
    - When `await offlineDraftStore.getBlob("blob-st05")` is asserted against the unpatched R1.2 fake IndexedDB, `STORE-05` **FAILS** (`getBlob("blob-st05")` returns `null` because the blob was keyed under `"u1::TK-ST05"`).
    - With the R1.3 `keyPath`-accurate fake IndexedDB, `STORE-05` (now strengthened to assert `getBlob("blob-st05") !== null` and `getBlob("u1::TK-ST05") === null`) **PASSES**.
  - **Exact Historical Test Cases Updated for R12-F05 Employee Copy (`STORE-03`, `STORE-07`, `QA-09`)**:
    - `STORE-03` and `STORE-07` in `scripts/verify-hh780-r12-integrity.tsx` and `QA-09` in `scripts/verify-hh780-r11-ui-integration.tsx` previously asserted that visible DOM text included raw `"MEMORY_ONLY"` / `"SAVE_FAILED"` enum tokens. After R12-F05 scrubbed raw enum literals from employee-facing Vietnamese copy, those 3 tests were updated to assert both the technical DOM attributes (`data-storage-durability="MEMORY_ONLY"`, `data-storage-outcome="SAVE_FAILED"`) and natural Vietnamese copy while asserting `!textContent.includes("MEMORY_ONLY")` and `!textContent.includes("SAVE_FAILED")`.

### 3.5 R12-F05 — Employee UI Terminology Hygiene (`src/lib/attendancePresentationLabels.ts`, `OfflineDraftBanner.tsx`, `TicketExplanationForm.tsx`, `EvidenceUploader.tsx`, `TravelClaimExceptionForm.tsx`)
- Replaced all employee-visible `(MEMORY_ONLY)` and `(SAVE_FAILED)` text with natural Vietnamese copy in `EMPLOYEE_COPY`:
  - `DRAFT_DURABLE_SAVED_NOTICE`: *"Đã lưu bản nháp trên thiết bị. Bạn có thể gửi lại khi kết nối mạng ổn định."*
  - `DRAFT_MEMORY_ONLY_NOTICE`: *"Bản nháp chỉ được lưu tạm trong phiên hiện tại và có thể bị mất nếu bạn đóng hoặc tải lại ứng dụng."*
  - `DRAFT_SAVE_FAILED_MESSAGE`: *"Không thể lưu bản nháp trên thiết bị. Vui lòng kiểm tra dung lượng bộ nhớ hoặc giữ màn hình mở và thử gửi lại khi có mạng."*
  - `BLOB_MEMORY_ONLY_NOTICE`: *"Tệp đính kèm chỉ đang được giữ tạm trong phiên làm việc hiện tại. Nếu đóng ứng dụng trước khi gửi, bạn sẽ cần chọn lại tệp."*
  - `BLOB_SAVE_FAILED_MESSAGE`: *"Không thể lưu tệp đính kèm trên thiết bị. Vui lòng kiểm tra dung lượng bộ nhớ hoặc chọn lại tệp khi kết nối mạng ổn định."*
  - `CLEANUP_DEFERRED_RECONCILIATION_NOTICE`: *"Đã gửi giải trình thành công. Bản nháp cục bộ trên thiết bị sẽ được tự động dọn dẹp ở lần đồng bộ tiếp theo."*

### 3.6 R12-G01 — Concurrent Per-Item Draft Cleanup (`src/services/offlineDraftStore.ts`)
- Implemented per-`draftKey` FIFO promise queue (`withDraftKeyLock(draftKey, task)`) combined with pre-lock cumulative committed item registration (`committedItemIdsByDraftKey`).
- When Item A and Item B on the same Ticket commit concurrently, both item IDs are immediately registered in `committedItemIdsByDraftKey.get(draftKey)`, and their IndexedDB read-modify-write / delete transactions execute sequentially on that `draftKey` without blocking unrelated Tickets (`u1::TK-OTHER`, `u2::TK-*`).

---

## 4. CHANGED FILES IN R1.3

1. `src/types/attendanceEvidence.ts`
2. `src/lib/attendancePresentationLabels.ts`
3. `src/services/offlineDraftStore.ts`
4. `src/context/AppContext.tsx`
5. `src/components/attendance-evidence/OfflineDraftBanner.tsx`
6. `src/components/attendance-evidence/EvidenceUploader.tsx`
7. `src/components/attendance-evidence/TravelClaimExceptionForm.tsx`
8. `src/components/attendance-evidence/TicketExplanationForm.tsx`
9. `src/screens/Requests.tsx`
10. `src/screens/Attendance.tsx`
11. `scripts/verify-hh780-r12-integrity.tsx`
12. `scripts/verify-hh780-r11-ui-integration.tsx`
13. `scripts/verify-hh780-r13-storage-cleanup.tsx` *(new executable R1.3 QA suite)*
14. `HH780_MOBILE_UX_R1_3_REMEDIATION.md`
15. `HH780_MOBILE_UX_R1_3_QA_REPORT.md`

---

## 5. OPEN ITEMS & TRUTHFUL BOUNDARIES

1. **App-Restart Policy for `MEMORY_ONLY` Drafts:** **OPEN (Pending Human BA Decision)** — By definition, `MEMORY_ONLY` fallback records live in volatile session memory when `window.indexedDB` is unavailable or quota-blocked. They survive component remounts and screen navigation within the active app session (`STORE-R13-07`), and `OfflineDraftBanner` / `TicketExplanationForm` truthfully warn the employee that the draft may be lost if the app process is closed (`STORE-R13-08`).
2. **Q06 File Count Policy:** **OUT OF SCOPE** — Preserved at max 3 files / 20MB per file per Core FRS v1.4.2.1.
3. **Production Backend REST / Signed URL Retrieval:** **CONTRACT_PENDING** — `HttpAttendanceEvidenceApiAdapter` explicitly returns `CONTRACT_PENDING` until production backend endpoints are provisioned.
4. **Physical Mobile Device (iOS/Android WebView) & Manager Workspace Live Regression:** **NOT_RUN** in headless Node/happy-dom environment.
5. **Final Acceptance:** **NOT GRANTED** (Reserved exclusively for Independent Human BA).
