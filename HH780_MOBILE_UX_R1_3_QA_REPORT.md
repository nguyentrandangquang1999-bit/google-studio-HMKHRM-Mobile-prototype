# HMK HRM — HH-780 MOBILE TICKET UX
## VERSION R1.3 — EXECUTABLE QA & VERIFICATION REPORT

- **Parent Baseline:** `HMK_HRM_HH780_Mobile_Ticket_UX_R1_2_Source.zip`
- **Target Artifact:** `HMK_HRM_HH780_Mobile_Ticket_UX_R1_3_Source.zip`
- **Execution Environment:** Node.js v22.23.5 + TypeScript (`tsx`) + Real React 19 DOM (`react-dom/client` + `happy-dom` + `React.act` + `React.StrictMode`)
- **Acceptance Authority:** Independent Human BA
- **Final Acceptance:** **NOT GRANTED**

---

## 1. EXECUTED QA SUITE SUMMARY

All five executable verification suites plus TypeScript compilation (`npm run lint` / `tsc --noEmit`) and production bundle build (`npm run build`) were executed against the R1.3 source tree:

| Suite Command | Scope | Total Cases | PASS | FAIL | NOT_RUN | Disposition |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `npx tsx scripts/verify-hh780-r13-storage-cleanup.tsx` | R1.3 Offline Storage Consistency, Cleanup Transactions, UI Reconciliation, Fake IDB KeyPath, Terminology Hygiene, Concurrent Per-Item Cleanup (`R12-F01`..`R12-F05`, `R12-G01`) | **40** | **40** | **0** | **0** | **PASS (40/40)** |
| `npx tsx scripts/verify-hh780-r12-integrity.tsx` | R1.2 TicketItem Cardinality, Pure State Reconciliation, Submitted Evidence Preview Lifecycle, Storage Durability, Vite Config Scrub (`R11-F08`..`R11-F12`) | **44** | **44** | **0** | **0** | **PASS (44/44)** |
| `npx tsx scripts/verify-hh780-r11-ui-integration.tsx` | R1.1 Multi-Item Drafts, Sequential Partial Recovery, Strict Item Identity, Stale-State Guard, Per-Item Evidence Binding, Preview URL Lifecycle (`F01`..`F07`) | **27** | **27** | **0** | **0** | **PASS (27/27)** |
| `npx tsx scripts/verify-hh780-mobile-ux.ts` | R1.0 Q01–Q09 Mobile UX & Domain Contract Verification | **59** | **54** | **0** | **5** *(Physical Device / Live Backend)* | **PASS (54 PASS, 0 FAIL, 5 NOT_RUN)** |
| `npx tsx scripts/verify-evidence-cr.ts` | Core FRS v1.4.2.1 + HH-764 Parent Evidence & Travel Domain Regression Suite | **180** | **149** | **0** | **31** *(Live Backend / Device)* | **PASS (149 PASS, 0 FAIL, 31 NOT_RUN)** |

---

## 2. R1.3 EXECUTABLE TEST MATRIX (`scripts/verify-hh780-r13-storage-cleanup.tsx`)

### Group 1 — R12-F01: Stale IndexedDB Read After `MEMORY_ONLY` Fallback (`STORE-R13-01` .. `STORE-R13-08`)

| Test ID | Scenario | Expected Outcome | Actual Outcome | Status |
| :--- | :--- | :--- | :--- | :---: |
| `STORE-R13-01` | Old durable draft (`DURABLE_SAVED`), then newer memory fallback (`MEMORY_ONLY` via `failNextPut`), then `getDraft()` when IndexedDB is readable again | Returns newer `MEMORY_ONLY` draft (`sessionRevision` 2 > 1); never returns stale IndexedDB draft | `readBack.payload.reason === "Lý do MỚI lưu tạm trên bộ nhớ phiên"`, `storageDurability === "MEMORY_ONLY"` | **PASS** |
| `STORE-R13-02` | Old durable Blob (`DURABLE_SAVED`), then newer memory Blob fallback (`MEMORY_ONLY`) on same `blobKey`, then `getBlob()` | Returns newer `MEMORY_ONLY` Blob (`new-evidence.jpg`, 1024 bytes) | `readBlob.fileName === "new-evidence.jpg"`, `sizeBytes === 1024` | **PASS** |
| `STORE-R13-03` | IndexedDB recovers after `MEMORY_ONLY` fallback -> subsequent save persists durably | `v3.outcome === "DURABLE_SAVED"`, IndexedDB updated to V3, no stale overwrite | `v3.outcome === "DURABLE_SAVED"`, `rawIdb.payload.reason === "Phiên bản V3 (Durable Recovery)"` | **PASS** |
| `STORE-R13-04` | `listDraftsForEmployee("u1")` and `getDraft("u1::TK-F01-04")` after `MEMORY_ONLY` fallback over older IndexedDB record | Both APIs resolve the exact same authoritative newer version and `sessionRevision` | Both returned `"Bản nháp mới trên bộ nhớ phiên"` with matching `sessionRevision` | **PASS** |
| `STORE-R13-05` | Multiple Draft Keys (`u1::TK-A` in `MEMORY_ONLY`, `u1::TK-B` in `DURABLE_SAVED`) | Draft keys remain completely isolated | `TK-A` returned V2 (`MEMORY_ONLY`); `TK-B` returned V1 (`DURABLE_SAVED`) | **PASS** |
| `STORE-R13-06` | Employee ownership isolation (`u1` fallback vs `u2` durable on same ticket code) | `listDraftsForEmployee("u1")` and `listDraftsForEmployee("u2")` remain strictly isolated | `u1` returned `"Nhân viên U1 Memory New"`; `u2` returned `"Nhân viên U2 Durable"` | **PASS** |
| `STORE-R13-07` | Component unmount & remount (`TicketExplanationForm`) within active session after `MEMORY_ONLY` fallback | Form restores newer `MEMORY_ONLY` text and displays `data-storage-durability="MEMORY_ONLY"` banner | Textarea value = `"Lý do MỚI sau khi fallback bộ nhớ"`, `bannerDurability = "MEMORY_ONLY"` | **PASS** |
| `STORE-R13-08` | Full app process restart (`simulateAppRestartForQa()`) wiping volatile memory while preserving IndexedDB | `DURABLE_SAVED` draft survives restart; volatile `MEMORY_ONLY` draft does not survive process restart | `TK-DURABLE` restored after restart; `TK-VOLATILE` returned `null` after restart | **PASS** |

### Group 2 — R12-F02: IndexedDB Cleanup Transaction Integrity (`CLEAN-01` .. `CLEAN-12`)

| Test ID | Scenario | Expected Outcome | Actual Outcome | Status |
| :--- | :--- | :--- | :--- | :---: |
| `CLEAN-01` | Successful post-commit draft & blob cleanup (`cleanupCommittedTicketDraft`) | `status === "CLEANED"`, `lifecycleState === "LOCAL_CLEANUP_COMPLETED"`, 0 raw records in IndexedDB | Both `drafts` and `blobs` verified removed from IndexedDB and memory | **PASS** |
| `CLEAN-02` | IndexedDB transaction abort (`abortNextTransaction = true`) during deletion | Transaction rolls back, returns `status === "FAILED"`, `lifecycleState === "LOCAL_CLEANUP_FAILED"`, `hasPendingCleanup === true` | Returned `FAILED` / `LOCAL_CLEANUP_FAILED`; raw IndexedDB record rolled back and tracked as pending cleanup | **PASS** |
| `CLEAN-03` | Failed IndexedDB delete request (`failNextDelete = true`) | Direct `deleteDraftWithBlobs()` throws; `cleanupCommittedTicketDraft()` returns `FAILED` / `LOCAL_CLEANUP_FAILED` with `errorMessage` | Direct call threw; lifecycle call returned `FAILED` with error message | **PASS** |
| `CLEAN-04` | Old persisted Draft remaining in IndexedDB after failed post-submit delete | `getDraft()` and `listDraftsForEmployee()` return `null` / `[]` (tombstoned by `SERVER_COMMITTED` state) | Raw record still in IndexedDB, but `getDraft() === null` and `listDraftsForEmployee("u1").length === 0` | **PASS** |
| `CLEAN-05` | Server commit succeeds while local IndexedDB cleanup fails (`simulateCleanupFailureForQa = true`) | `submitTicketExplanation` returns `success: true`, item is `SUBMITTED` & immutable, `draftCleanupStatus: "FAILED"` | `submitRes.success === true`, `draftCleanupStatus === "FAILED"`, item locked as `SUBMITTED` | **PASS** |
| `CLEAN-06` | Cleanup retry / reconciliation (`reconcileDraftAgainstAuthoritativeTicket`) after IndexedDB recovery | Physical IndexedDB record is deleted and `hasPendingCleanup` becomes `false` | `retryAttempt.status === "CLEANED"`, `rawAfterRetry === false`, `hasPendingCleanup === false` | **PASS** |
| `CLEAN-07` | Partial multi-item commit (Item A committed, Item B pending) | Committed Item A is removed from persisted multi-item draft | `remainingDraft.payload.items` no longer contains `TK-C07-I1` | **PASS** |
| `CLEAN-08` | Partial multi-item commit preserves pending sibling Item B | Sibling Item B reason, `submissionMode` (`PAPER_HANDOVER`), and `idempotencyKey` remain intact | `TK-C07-I2` preserved with exact reason, mode, and idempotencyKey | **PASS** |
| `CLEAN-09` | Partial multi-item commit blob scoping | Committed Item A blob (`blob-c07-A`) is deleted; sibling Item B blob (`blob-c07-B`) is preserved | `blobAAfter === null`, `blobBAfter.fileName === "item-b.jpg"` | **PASS** |
| `CLEAN-10` | Multi-employee isolation during cleanup | Cleaning up `u1::TK-C10` leaves `u2::TK-C10` untouched | `u1After === null`, `u2After.payload.reason` preserved | **PASS** |
| `CLEAN-11` | Persistent delete failure (`failAllDeletes = true`) | Never produces a false `CLEANED` status | Returned `status === "FAILED"`, `lifecycleState === "LOCAL_CLEANUP_FAILED"` | **PASS** |
| `CLEAN-12` | Repeated cleanup calls on already-cleaned draft | Idempotent completion (`LOCAL_CLEANUP_COMPLETED`, 0 remaining items) | First call `CLEANED`, second call `SKIPPED` (`LOCAL_CLEANUP_COMPLETED`) | **PASS** |

### Group 3 — R12-F03: UI Reconciliation of Cleanup Outcomes (`UI-CLEAN-01` .. `UI-CLEAN-06`)

| Test ID | Scenario | Expected Outcome | Actual Outcome | Status |
| :--- | :--- | :--- | :--- | :---: |
| `UI-CLEAN-01` | Server Commit success + Cleanup success in `TicketExplanationForm` | Completes with `draftCleanupStatus === "CLEANED"`, no deferred notice, 0 raw records in IndexedDB | `CLEANED`, `deferredBanner === null`, `rawDraftExists === false` | **PASS** |
| `UI-CLEAN-02` | Server Commit success + Cleanup failure in `TicketExplanationForm` | Displays `data-testid="draft-cleanup-reconciliation-notice"` (`data-cleanup-status="FAILED"`) and never shows `form-error-banner` | Friendly amber reconciliation notice rendered; `errorBanner === null` | **PASS** |
| `UI-CLEAN-03` | Submitted Item 1 immutability when cleanup failed | Reopening Ticket renders `locked-item-panel-TK-UIC-02-I1` and no editable textarea for Item 1 | `lockedPanelItem1 !== null`, `editableInputItem1 === null` | **PASS** |
| `UI-CLEAN-04` | Reopening Ticket after failed cleanup does not restore stale editable draft for Submitted Item 1 | `getDraft()` and UI editor state exclude committed Item 1 | Committed Item 1 absent from restored draft and non-editable in UI | **PASS** |
| `UI-CLEAN-05` | Pending sibling Item 2 when Item 1 cleanup failed | Sibling Item 2 remains editable with its preserved draft reason | `editableInputItem2.value === "Lý do mục 2 vẫn đang soạn thảo"` | **PASS** |
| `UI-CLEAN-06` | Subsequent Ticket reopen after IndexedDB recovery | Automatically reconciles physical IndexedDB draft to remove Item 1 and clears `hasPendingCleanup` | `hasPendingCleanup === false`, raw IndexedDB draft contains only `TK-UIC-02-I2` | **PASS** |

### Group 4 — R12-F04: Fake IndexedDB KeyPath & Fault Fidelity (`IDB-HARNESS-01` .. `IDB-HARNESS-03`)

| Test ID | Scenario | Expected Outcome | Actual Outcome | Status |
| :--- | :--- | :--- | :--- | :---: |
| `IDB-HARNESS-01` | `drafts` uses `keyPath="draftKey"` and `blobs` uses `keyPath="blobKey"` when blob record also contains `draftKey` | `fakeIdb.drafts.get("u1::TK-HARNESS-01")` exists; `fakeIdb.blobs.get("blob-key-distinct-01")` exists; `fakeIdb.blobs.get("u1::TK-HARNESS-01")` is `undefined` | Verified distinct keying by each objectStore's configured `keyPath` | **PASS** |
| `IDB-HARNESS-02` | Failed write (`failNextPut`) followed by read of prior durable record | Write returns `MEMORY_ONLY`; prior durable record in `fakeIdb.drafts` remains intact | `failedWrite.outcome === "MEMORY_ONLY"`, raw IndexedDB record preserved | **PASS** |
| `IDB-HARNESS-03` | Aborted delete transaction (`abortNextTransaction`) | Delete rejects and atomic snapshot rollback preserves record in IndexedDB | Transaction rejected and `rawStillPresent === true` | **PASS** |

### Group 5 — R12-F05: Employee UI Terminology Hygiene (`TERM-01` .. `TERM-04`)

| Test ID | Scenario | Expected Outcome | Actual Outcome | Status |
| :--- | :--- | :--- | :--- | :---: |
| `TERM-01` | `OfflineDraftBanner` for `DURABLE_SAVED` and `MEMORY_ONLY` | Renders natural Vietnamese warning; keeps `MEMORY_ONLY` strictly in `data-storage-durability`; zero raw enum tokens in `textContent` | `data-storage-durability="MEMORY_ONLY"`, natural Vietnamese copy present, `leaksRawEnum === false` | **PASS** |
| `TERM-02` | `TicketExplanationForm` on `SAVE_FAILED` | Renders `EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE` with `data-storage-outcome="SAVE_FAILED"`; zero raw enum tokens in `textContent` | `attr === "SAVE_FAILED"`, natural Vietnamese error shown, no `"SAVE_FAILED"` or `"MEMORY_ONLY"` in `textContent` | **PASS** |
| `TERM-03` | `EvidenceUploader` on blob `SAVE_FAILED` | Renders `EMPLOYEE_COPY.BLOB_SAVE_FAILED_MESSAGE`; zero raw enum tokens in `textContent` | Natural Vietnamese message shown, zero leaked enum strings | **PASS** |
| `TERM-04` | `TravelClaimExceptionForm` on draft `SAVE_FAILED` | Renders `EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE`; zero raw enum tokens in `textContent` | Natural Vietnamese message shown, zero leaked enum strings | **PASS** |

### Group 6 — R12-G01: Concurrent Per-Item Draft Cleanup (`RACE-01` .. `RACE-07`)

| Test ID | Scenario | Expected Outcome | Actual Outcome | Status |
| :--- | :--- | :--- | :--- | :---: |
| `RACE-01` | Sequential cleanup: Item A then Item B | Step 1 leaves only Item B; Step 2 deletes entire draft and both blobs | `midCount === 1 (I2)`, `finalDraft === null`, `blobA === null`, `blobB === null` | **PASS** |
| `RACE-02` | Reverse sequential cleanup: Item B then Item A | Step 1 leaves only Item A; Step 2 deletes entire draft and both blobs | `midItem === "TK-RACE-02-I1"`, `finalDraft === null`, `blobA === null`, `blobB === null` | **PASS** |
| `RACE-03` | Overlapping concurrent Item A + Item B cleanup (`Promise.all` with `simulateCleanupReadDelayMsForQa = 25`) | Per-`draftKey` FIFO serialization + cumulative committed set prevents second writer from resurrecting first item; draft and both blobs deleted | `afterConcurrentDraft === null`, `rawInIdb === false`, `blobA === null`, `blobB === null` | **PASS** |
| `RACE-04` | Concurrent cleanup where one item succeeds and the second encounters an IndexedDB delete fault | Neither committed item is returned as an active draft (`activeDraft === null`), and subsequent reconciliation deletes the raw record cleanly | `r2.status === "FAILED"`, `activeDraft === null`, `reconcileRes.status === "CLEANED"`, `rawInIdbAfterReconcile === false` | **PASS** |
| `RACE-05` | 3-item Ticket (`[ItemA, ItemB, ItemC]`) with concurrent Item A + Item B cleanup while Item C remains pending | Final persisted draft contains **only** `ItemC` (`PAPER_HANDOVER`, `idem-r05-I3`, `blob-r05-C`), while `blob-r05-A` and `blob-r05-B` are deleted | `remainingDraft.payload.items` = `[TK-RACE-05-I3]`, `blobA === null`, `blobB === null`, `blobC.fileName === "c.jpg"` | **PASS** |
| `RACE-06` | Attempted duplicate submission of already-committed item after cleanup | Rejected cleanly (`duplicateAttempt.success === false`) without corrupting committed snapshot | `submit1.success === true`, `duplicateAttempt.success === false` | **PASS** |
| `RACE-07` | Concurrent cleanups across different Tickets (`TK-RACE-07A`, `TK-RACE-07B`, `TK-UNTOUCHED`) | Per-key locks isolate each Ticket without cross-ticket interference | `7A` kept `I2`, `7B` kept `I1`, `TK-UNTOUCHED` remained intact | **PASS** |

---

## 3. HISTORICAL TEST DISPOSITION CHANGES AFTER FIXING FAKE INDEXEDDB (`R12-F04`) & ENUM HYGIENE (`R12-F05`)

1. **`STORE-05` (`scripts/verify-hh780-r12-integrity.tsx`)**:
   - **Under R1.2 Fake IndexedDB:** `createFakeIndexedDB()` keyed every objectStore by `val.draftKey ?? val.blobKey`. Because `StoredLocalBlob` has both `draftKey: "u1::TK-ST05"` and `blobKey: "blob-st05"`, the blob was stored in the `blobs` map under `"u1::TK-ST05"` instead of `"blob-st05"`. `STORE-05` passed in R1.2 only because it asserted `r1.outcome === "DURABLE_SAVED"` without calling `getBlob("blob-st05")`. When `getBlob("blob-st05")` is asserted against the unpatched R1.2 fake IndexedDB, `STORE-05` **FAILS** (`null`).
   - **Under R1.3 KeyPath-Accurate Fake IndexedDB:** `blobs` uses `keyPath: "blobKey"` and `drafts` uses `keyPath: "draftKey"`. `STORE-05` (with added assertions `getBlob("blob-st05") !== null` and `getBlob("u1::TK-ST05") === null`) **PASSES**.
2. **`STORE-03` & `STORE-07` (`scripts/verify-hh780-r12-integrity.tsx`) and `QA-09` (`scripts/verify-hh780-r11-ui-integration.tsx`)**:
   - When first executed after removing raw `MEMORY_ONLY` and `SAVE_FAILED` enum strings from visible Vietnamese UI copy (R12-F05), those 3 historical tests failed because their R1.1/R1.2 assertions checked `textContent.includes("MEMORY_ONLY")` and `textContent.includes("SAVE_FAILED")`.
   - Those 3 tests were updated in R1.3 to assert the diagnostic DOM attributes (`data-storage-durability="MEMORY_ONLY"`, `data-storage-outcome="SAVE_FAILED"`), natural Vietnamese copy, and absence of raw enum tokens in visible `textContent`. All 44/44 R1.2 tests and 27/27 R1.1 tests now **PASS**.

---

## 4. BUILD, LINT & PACKAGING INTEGRITY VERIFICATION

- **TypeScript & Lint Check (`npm run lint` / `tsc --noEmit`):** **PASS** (0 errors).
- **Production Bundle Compilation (`npm run build`):** **PASS** (0 errors).
- **Source Packaging (`HMK_HRM_HH780_Mobile_Ticket_UX_R1_3_Source.zip`):**
  - Excludes `.env`, `node_modules`, `dist`, `.git`, `.aistudio`, `__pycache__`, `*.zip`, `*.pdf`, `*.docx`.
  - Includes `.env.example`, clean `vite.config.ts`, all application source files, all 5 executable QA scripts, and both R1.3 Markdown reports.
  - Verified 100% file-by-file SHA-256 identity and 0 CRC errors (`zf.testzip() === None`).

---

## 5. HONEST VERIFICATION BOUNDARIES

- **Production REST & Presigned URL Endpoints (`HttpAttendanceEvidenceApiAdapter`):** `CONTRACT_PENDING` (not fabricated).
- **Physical iOS / Android WebView Camera, File Picker & Process Kill Testing:** `NOT_RUN` (verified in Node + `happy-dom` React 19 DOM harness).
- **App-Restart Policy for `MEMORY_ONLY` Fallback Drafts:** `OPEN` (Pending Human BA Decision; truthfully disclosed to employees as volatile session-only storage).
- **Final Acceptance:** **NOT GRANTED** (Reserved for Independent Human BA).
