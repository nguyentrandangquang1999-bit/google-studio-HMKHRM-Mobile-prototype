# HMK HRM — HH-780 Mobile Ticket UX R1.2 Remediation Report

- **Release:** R1.2 — TicketItem Cardinality, Draft Lifecycle & Evidence Readback Integrity
- **Parent Baseline:** HH-780 Mobile Ticket UX R1.1 (`HMK_HRM_HH780_Mobile_Ticket_UX_R1_1_Source.zip`)
- **Business Authority:** Core FRS v1.4.2.1 + HH-764 + HH-780
- **Acceptance Authority:** Independent Human BA (**NOT GRANTED**)
- **Scope Mode:** Targeted Source Remediation (NO application rebuild, NO UI redesign, NO new backend contracts, NO PDF/DOCX)

---

## 1. Executive Summary

R1.2 resolves all five residual findings identified during Independent BA Review of R1.1 (`R11-F08` through `R11-F12`) while preserving 100% of the accepted R1.0 (`Q01`–`Q05`, `Q07`–`Q09`; `Q06` remains out of scope) and R1.1 (`F01`–`F07`) functionality, Manager-compatible data contracts, and HMK Mobile Design Language (`#558BAD`, `#446E8A`, `#F0F6FA`).

| Finding | Severity | Root Cause in R1.1 | R1.2 Remediation Summary | Status |
|---|---|---|---|---|
| **R11-F08** | HIGH | Single-item `ticketItems.length === 1` fell through `hasMultiItems = ticketItems.length > 1` into legacy single-item paths that omitted `itemId`, causing `ITEM_ID_REQUIRED` rejections on upload/submit/draft retry, and `ticketItems = []` was ambiguously treated as legacy. | Added unified `resolveTicketCardinalityModel(ticketItems)` & `computeTicketItemProgressSummary(...)` classifying `LEGACY_SINGLE`, `ITEMIZED_SINGLE`, `ITEMIZED_MULTI`, and `ITEMIZED_EMPTY_INVALID` consistently across Form, Requests, AppContext, and Adapter. | Remediated & Verified |
| **R11-F09** | HIGH | `submitTicketExplanation` mutated outer variables (`verifiedUpdatedTicket`) and relied on React state updater execution inside `setAttendanceTickets((prev) => ...)` before performing Draft Cleanup — unsafe under React 19 batching and `<React.StrictMode>` double invocation. | Refactored into 4 explicit stages: (1) Server Commit + Readback, (2) Deterministic post-commit derivation & ref sync outside updater, (3) 100% pure `setAttendanceTickets` updater, (4) Fault-isolated, item-scoped Draft Cleanup (`CLEANED \| SKIPPED \| FAILED`) that never fails an already-committed server submission. | Remediated & Verified |
| **R11-F10** | HIGH | Draft binary cleanup deleted `offlineDraftStore` blobs after submission while submitted snapshots still carried transient `localBlobKey` / `blob:` `previewUrl`, breaking readback preview across IMAGE, VIDEO, PDF, and DOC/DOCX after ticket reopen. | Separated Draft Binary Ownership (`offlineDraftStore`) from Submitted Evidence Retrieval Authority (`ATTACHED_TO_SUBMISSION`, `localBlobKey: undefined`, stripped `blob:` `previewUrl`). Mock adapter serves authorized submitted `Blob` via `getAuthorizedAttachmentBlob(...)` with ownership/scope/expiry enforcement; Production HTTP adapter remains explicitly `CONTRACT_PENDING` (never fabricates signed URLs). Modal mints and revokes modal-owned object URLs cleanly. | Remediated & Verified |
| **R11-F11** | MEDIUM | `offlineDraftStore` silently fell back to in-memory Maps when IndexedDB failed or was absent, while UI still presented generic durable-saved messaging. | Added client-only `OfflineStorageDurability = "DURABLE_SAVED" \| "MEMORY_ONLY" \| "SAVE_FAILED"` via `saveDraftWithDurability` & `saveBlobWithDurability`. Updated `TicketExplanationForm`, `OfflineDraftBanner`, `EvidenceUploader`, and `TravelClaimExceptionForm` to show explicit non-durable amber warnings for `MEMORY_ONLY` and red error states (never "saved") for `SAVE_FAILED`. | Remediated & Verified |
| **R11-F12** | MEDIUM | `vite.config.ts` contained `loadEnv` and `define: { 'process.env.GEMINI_API_KEY': ... }`, and prior source ZIP packaging lacked strict post-export SHA-256 verification against the frozen workspace. | Scrubbed `loadEnv` and `GEMINI_API_KEY` define from `vite.config.ts`. Froze workspace, exported clean `HMK_HRM_HH780_Mobile_Ticket_UX_R1_2_Source.zip` (excluding `.env`, `node_modules`, `dist`, `.git`, `.aistudio`, `*.zip`, `*.pdf`, `*.docx`), and verified 100% file-by-file SHA-256 identity & CRC integrity. | Remediated & Verified |

---

## 2. Detailed Remediation by Finding

### 2.1 R11-F08 — Unified `TicketItem` Cardinality Contract

**Unified Classifier (`src/lib/evidenceValidation.ts`):**
`resolveTicketCardinalityModel(ticketItems)` establishes one authoritative contract across UI (`TicketExplanationForm`, `Requests`), state (`AppContext`), and API adapter (`attendanceEvidenceAdapter`):

| `ticketItems` Input | Cardinality Kind | Visual Layout | Authoritative `itemId` Required? | Draft Payload Shape | Adapter / Context Behavior |
|---|---|---|---|---|---|
| `undefined` or `null` | `LEGACY_SINGLE` | Single-item form | **No** (`undefined` omitted) | Legacy single fields | Accepted on legacy path without `itemId` |
| `[singleItem]` (`length === 1`) | `ITEMIZED_SINGLE` | Clean single-item form (no multi-tab strip) | **Yes** (must transmit `singleItem.itemId` & `itemType`) | `payload.items: [singleDraftItem]` | Strict `itemId` validated on upload, submit, validation, retry & preview; locked read-only panel on reopen |
| `[itemA, itemB, ...]` (`length >= 2`) | `ITEMIZED_MULTI` | Multi-item segmented tab strip | **Yes** (per-item `itemId`) | `payload.items: [...]` | Strict per-item identity, sequential/partial submission recovery, monotonic reconciliation |
| `[]` (explicit empty array) | `ITEMIZED_EMPTY_INVALID` | Explicit error state (`data-testid="empty-ticket-items-error"`) | Blocked (`EMPTY_TICKET_ITEMS`) | Blocked (never saved/fabricated) | Explicit HTTP 422 / UI block `EMPTY_TICKET_ITEMS`; never fabricates a placeholder item |

**Key Changes:**
- `src/types/attendanceEvidence.ts`: Added `TicketItemCardinalityKind`.
- `src/lib/evidenceValidation.ts`: Added `TicketCardinalityModel`, `resolveTicketCardinalityModel`, `computeTicketItemProgressSummary`; updated `resolveTicketItemsForDisplay` so `[]` returns `[]` without fabricating an item.
- `src/components/attendance-evidence/TicketExplanationForm.tsx`: Wired `cardinality` across initialization, monotonic sync, validation, `EvidenceUploader` (`ticketItemId={activeSingleItemId}`), `buildDraftRecord`, draft restore, `handleConfirmedSubmit`, `FinalSubmissionConfirmSheet`, locked single-item read-only panel (`data-testid="locked-item-panel-${itemId}"`), and explicit `ITEMIZED_EMPTY_INVALID` block.
- `src/screens/Requests.tsx`: Replaced ad-hoc `ticketItems.length > 1 / > 0` branching with `computeTicketItemProgressSummary`.
- `src/context/AppContext.tsx` & `src/services/attendanceEvidenceAdapter.ts`: Enforced identical cardinality rules (`EMPTY_TICKET_ITEMS` on `[]`, strict `itemId` on `ITEMIZED_SINGLE` and `ITEMIZED_MULTI`, legacy compatibility on `undefined`/`null`), plus forwarded `resolutionBranchCommitment` in itemized offline retry when `missing_both + EVIDENCE_EXCEPTION`.

---

### 2.2 R11-F09 — Pure React State Updaters & Decoupled Draft Cleanup

**4-Stage Commit Pipeline (`src/context/AppContext.tsx` — `submitTicketExplanation`):**
1. **Stage 1 — Authoritative Server Commit & Readback:** Calls `attendanceEvidenceApi.submitExplanation(...)` and authoritative `getTicketDetail(...)` readback. If server commit fails, returns failure immediately and preserves all drafts untouched.
2. **Stage 2 — Deterministic Post-Commit Derivation (Outside React Updater):** Computes `verifiedUpdatedTicket` monotonically against `attendanceTicketsRef.current` (using `reconcileTicketItemsMonotonically`) and updates `attendanceTicketsRef.current` synchronously BEFORE calling React `setAttendanceTickets`.
3. **Stage 3 — 100% Pure `setAttendanceTickets((prev) => ...)` Updater:** Pure array `.map(...)` merge with ZERO outer-variable assignments, ZERO ref mutations, and ZERO I/O side effects — safe under React 19 concurrent batching and `<React.StrictMode>` double invocation.
4. **Stage 4 — Decoupled, Fault-Isolated, Item-Scoped Draft Cleanup:** Runs strictly AFTER Stages 1–3 inside an isolated `try / catch`, deleting ONLY blobs & draft entry for `committedItemId` while preserving sibling pending items, reasons, modes, attachments, and stable `idempotencyKey`. Returns `{ success: true, ticket: verifiedUpdatedTicket, committedItemId, draftCleanupStatus: "CLEANED" | "SKIPPED" | "FAILED", draftCleanupError? }`. A draft cleanup failure NEVER rolls back or converts an already-committed server submission into a failure.

Also purified `retryOfflineDraft`'s `setAttendanceTickets` updater in `src/context/AppContext.tsx`.

---

### 2.3 R11-F10 — Submitted Evidence Preview Source Lifecycle

**Attachment Lifecycle State Machine:**
`LOCAL_SELECTED` -> `UPLOADED` -> `SERVER_VALIDATED` -> `ATTACHED_TO_SUBMISSION`

| Ownership Phase | Binary Source of Truth | Preview URL Strategy | Cleanup Policy |
|---|---|---|---|
| **Pre-Submit Draft** (`LOCAL_SELECTED` / `UPLOADED` / `SERVER_VALIDATED`) | `offlineDraftStore` (`localBlobKey`) | `EvidencePreviewModal` reads `localBlobKey` from `offlineDraftStore`, mints modal-owned `URL.createObjectURL(blob)`, revokes on close/switch/unmount | Deleted per committed item after submit & deleted per employee on logout |
| **Post-Submit Readback (Mock Mode)** (`ATTACHED_TO_SUBMISSION`) | Authoritative mock server registry (`attendanceEvidenceApi.getAuthorizedAttachmentBlob(...)`) | Snapshot clears `localBlobKey: undefined` & transient `blob:` `previewUrl`. Modal checks employee/ticket/item ownership & expiry, fetches authoritative `Blob`, mints & revokes modal-owned `URL.createObjectURL(blob)` across IMAGE, VIDEO, PDF, DOC/DOCX | Independent of client Draft Cleanup; remains previewable after draft deletion & ticket reopen |
| **Post-Submit Readback (Production HTTP Mode)** (`ATTACHED_TO_SUBMISSION`) | Backend-issued short-lived `authorizedAccessUrl` | `HttpAttendanceEvidenceApiAdapter.getAuthorizedAttachmentBlob(...)` truthfully returns `501 CONTRACT_PENDING` (NEVER fabricates signed URLs) | Backend-managed signed URL TTL (`CONTRACT_PENDING`) |

**Key Changes:**
- `src/services/attendanceEvidenceAdapter.ts`: Stored actual `Blob` on mock `uploadEvidence()`, transitioned committed snapshots in `submitExplanation()` and `submitTravelClaim()` to `uploadState: "ATTACHED_TO_SUBMISSION"` with `localBlobKey: undefined` and stripped `blob:` `previewUrl`, implemented `getAuthorizedAttachmentBlob(...)` (enforcing employee/ticket/item ownership + expiry) and `setAttachmentAccessStateForQa(...)`.
- `src/lib/evidenceValidation.ts`: Extended `evaluateAttachmentPreviewAccess(...)` with `hasAuthoritativeSubmittedBlob` and `sourceKind: "AUTHORITATIVE_SUBMITTED_BLOB"`.
- `src/components/attendance-evidence/EvidencePreviewModal.tsx`: Hydrates submitted attachments via `getAuthorizedAttachmentBlob(...)` when `isMockMode` and no `authorizedAccessUrl` is present; tracks & revokes strictly modal-owned object URLs on close, switch, or unmount; renders explicit Vietnamese error messaging for `UNAUTHORIZED_OWNER`, `TICKET_SCOPE_MISMATCH`, `ACCESS_EXPIRED`, `MISSING_LOCAL_BLOB`, `REVOKED_OBJECT_URL`, and unavailable sources.

---

### 2.4 R11-F11 — Offline Draft Storage Durability Reporting

- **Client-Only Classification (`src/types/attendanceEvidence.ts`):**
  `OfflineStorageDurability = "DURABLE_SAVED" | "MEMORY_ONLY" | "SAVE_FAILED"` (strictly client-side storage status — NOT a backend Ticket status or enum).
- **Store Layer (`src/services/offlineDraftStore.ts`):**
  - Added `saveDraftWithDurability(...)` and `saveBlobWithDurability(...)` returning explicit `{ ok, outcome, storageTier, reasonCode, errorMessage }`.
  - Fixed `getDraft`, `getBlob`, `listDraftsForEmployee`, and `cleanupEmployeeDraftsOnLogout` to merge/clean both IndexedDB and in-memory fallback cleanly.
  - Added QA fault hooks (`simulateIndexedDbFailureForQa`, `simulateBlobSaveFailureForQa`, `simulateCleanupFailureForQa`, reset in `resetInMemoryForQa()`).
- **Truthful UI Surfaces:**
  - `OfflineDraftBanner.tsx`: Renders `data-testid="offline-draft-memory-only-warning"` (amber warning) whenever `draft.storageDurability === "MEMORY_ONLY"`.
  - `TicketExplanationForm.tsx`: Distinguishes `DURABLE_SAVED` (amber/info saved-on-device notice), `MEMORY_ONLY` (explicit warning that data is session-memory only and will be lost on reload/app close), and `SAVE_FAILED` (red error banner, NO saved notice, NEVER shows Submitted state).
  - `EvidenceUploader.tsx` & `TravelClaimExceptionForm.tsx`: Switched to `saveBlobWithDurability` / `saveDraftWithDurability` with matching truthful feedback.
- **OPEN Product Policy Item for Human BA:** Whether an offline draft stored only in `MEMORY_ONLY` (when IndexedDB is unavailable/quota-exceeded on a mobile WebView) should remain allowed with explicit non-durable warning or block offline drafting altogether remains **OPEN** pending Human BA confirmation.

---

### 2.5 R11-F12 — `vite.config.ts` Secret Scrub & Exported Source ZIP Integrity

- **`vite.config.ts`:** Removed `loadEnv` import/call and removed `define: { 'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY) }`. Preserved `plugins: [react(), tailwindcss()]`, `resolve.alias`, and `server.hmr`.
- **Clean Export Policy:**
  - **Excluded:** `node_modules/`, `dist/`, `.git/`, `.aistudio/`, `__pycache__/`, `.env`, `*.zip`, `*.pdf`, `*.docx`.
  - **Included:** `.env.example` (verified placeholder-only, zero real secrets), all source/config/script files, and both R1.2 Markdown reports (`HH780_MOBILE_UX_R1_2_REMEDIATION.md`, `HH780_MOBILE_UX_R1_2_QA_REPORT.md`).
- **Deterministic Source-Tree Manifest (64 non-R1.2-report files frozen prior to ZIP export):**
  - **Manifest SHA-256:** `674c5309f566269f7fc7e970dfab3cd983cbcf3b9318541b3f2629fc393a84c6`
  - **Total Exported ZIP Entries:** `66` (64 code/config/script/prior-report files + 2 R1.2 Markdown reports)

---

## 3. Complete File-by-File Remediation Inventory & Verified SHA-256 Digests

| File | Finding(s) | Summary of Change | SHA-256 (Workspace = Exported ZIP) |
|---|---|---|---|
| `vite.config.ts` | R11-F12 | Removed `loadEnv` & `GEMINI_API_KEY` define | `10d243d0217972f7a4f03fefbac51269e2428121324eb82f5a228d6f3ee520a1` |
| `.env.example` | R11-F12 | Verified template-only placeholders, zero secrets | `b6d12c728de0aac8b0bc6239e53aa8088c1431bcb4f9a3d61e5e8a2df1c7c400` |
| `src/types/attendanceEvidence.ts` | R11-F08, R11-F11 | Added `TicketItemCardinalityKind`, `OfflineStorageDurability`, `OfflineStorageSaveResult`, optional `storageDurability` | `f004dc5c6485f518284f857850f48beb439217c940c6b9c4aa404d47ef769b21` |
| `src/lib/evidenceValidation.ts` | R11-F08, R11-F10 | Added `resolveTicketCardinalityModel`, `computeTicketItemProgressSummary`, empty `[]` preservation, `AUTHORITATIVE_SUBMITTED_BLOB` preview access | `aff29e32a76b9828437b453c19c339d056147cef335f03ae8281950f4fb4c0c9` |
| `src/services/offlineDraftStore.ts` | R11-F09, R11-F11 | Added durability-classified saves, IndexedDB+memory read/cleanup merge, QA fault hooks | `4e9f5a04e7bb183c6a1ae5fdea395686a70c2104548839329d5e5688d6932dda` |
| `src/services/attendanceEvidenceAdapter.ts` | R11-F08, R11-F10 | Enforced cardinality contract (`EMPTY_TICKET_ITEMS`, 1-item `itemId`), `ATTACHED_TO_SUBMISSION` transition, authorized mock blob retrieval, HTTP `501 CONTRACT_PENDING` | `537f05830288126631c6d955336bb5deef9a5c340d26dce171d0dee2da8442b1` |
| `src/context/AppContext.tsx` | R11-F08, R11-F09 | 4-stage submit pipeline, 100% pure React state updaters, decoupled fault-isolated item-scoped draft cleanup, strict cardinality enforcement | `31b8a0a016f841455c433ea3b4af4f92ef4b87af0c6346e84344a3351fd50264` |
| `src/screens/Requests.tsx` | R11-F08 | Unified progress & immutability checks via `computeTicketItemProgressSummary` | `c11fd9857e468b30b6a4f3c79dbfb7e2219445a753bdc4c9fa9be73aa0b49207` |
| `src/components/attendance-evidence/TicketExplanationForm.tsx` | R11-F08, R11-F11 | Unified 1-item/multi-item/legacy/empty cardinality handling + truthful `DURABLE_SAVED`/`MEMORY_ONLY`/`SAVE_FAILED` UX | `5f6c99af868f79a7d5dfbbef316971996f17457983b74921a88be2b84aac6773` |
| `src/components/attendance-evidence/EvidencePreviewModal.tsx` | R11-F10 | Authoritative submitted blob hydration in mock mode, strict modal-owned URL revoke lifecycle, truthful auth/expiry/missing error states | `bbe4c0859689f16d3f4ebeb6094b2c0ff0f9808fd7a20283b1f16339f6510dad` |
| `src/components/attendance-evidence/EvidenceUploader.tsx` | R11-F11 | Durability-aware blob persistence (`SAVE_FAILED` error + `MEMORY_ONLY` warning) | `cc844ffe9bab41e71bb5ec254f6815f96749f886ef037f05b5f7cf479fe0cfba` |
| `src/components/attendance-evidence/OfflineDraftBanner.tsx` | R11-F11 | Explicit `MEMORY_ONLY` amber warning badge/copy | `f2bc1c182579b5bada0290a9b5c1cca793354be7ffce1cf7b18eaaf1ad25e470` |
| `src/components/attendance-evidence/TravelClaimExceptionForm.tsx` | R11-F11 | Durability-aware draft saving (`DURABLE_SAVED` / `MEMORY_ONLY` / `SAVE_FAILED`) | `4d382a40c69b2c7d83e43af89f7db6e7d93c7a8bc5e439db55eba3e9233d6074` |
| `src/components/attendance-evidence/FinalSubmissionConfirmSheet.tsx` | R11-F08 | Added `data-testid="confirm-final-submit-btn"` for deterministic React DOM QA (no visual/behavioral change) | `f5ad2851ccdf32eadfb039a98a9ae414e0f150ed26149878470b1dd61875305e` |
| `scripts/verify-hh780-r12-integrity.tsx` | R11-F08..F12 | New 44-case executable React 19 DOM + Adapter + IndexedDB-mock QA suite | `f98eaa9075ee20e0dfa3e1fd19fcbfe3302de78ea5386545cebc4f92026cc087` |

---

## 4. Preserved R1.0 / R1.1 Baseline Confirmation

- **Preserved R1.0 Features:** `Q01` (Time Violation Explanation), `Q02` (Ad-hoc Explanation), `Q03` (Per-TicketItem `submissionMode`), `Q04` (Four-Source Evidence Action Sheet), `Q05` (Shared Evidence Preview Modal), `Q07` (Security Ticket Re-entry), `Q08` (Shared Final Submission Confirmation Sheet), `Q09` (Centralized Vietnamese Employee Labels).
- **Out-of-Scope Preserved:** `Q06` (File Count Policy) remains strictly OUT OF SCOPE; no max-file-count restriction was added.
- **Preserved R1.1 Fixes:** `F01`–`F07` preserved and regression-verified (`27/27 PASS`).
- **Design Language & Manager Compatibility:** Colors (`#558BAD`, `#446E8A`, `#F0F6FA`), shared Cards/Bottom Sheets/Buttons/Navigation, Ticket lifecycle, Manager decision semantics, Travel logic, and API adapter boundaries remain intact.

---

**HUMAN BA ACCEPTANCE: NOT GRANTED.**
