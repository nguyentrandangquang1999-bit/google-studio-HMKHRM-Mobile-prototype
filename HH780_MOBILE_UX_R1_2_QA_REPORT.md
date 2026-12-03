# HMK HRM — HH-780 Mobile Ticket UX R1.2 QA Execution Report

- **Release:** R1.2 — TicketItem Cardinality, Draft Lifecycle & Evidence Readback Integrity
- **Execution Environment:** Node.js + `tsx` + React 19 (`react-dom/client` + `React.act` + `<React.StrictMode>`) + `happy-dom` + Mock API Adapter (`isMockMode = true`) + Realistic Fake `window.indexedDB`
- **Acceptance Authority:** Independent Human BA (**NOT GRANTED**)

---

## 1. Executed Build, Static Typecheck & Test Suite Summary

| Verification Step | Executed Command | Total | PASS | FAIL | NOT_RUN | Result |
|---|---|---:|---:|---:|---:|---|
| **TypeScript Strict Check** | `npx tsc --noEmit` (`npm run lint`) | — | 0 errors | 0 | 0 | **PASS** |
| **Production Build** | `npm run build` (`vite build` + server bundle) | — | Compiled | 0 | 0 | **PASS** |
| **R1.2 Integrity Suite** | `npx tsx scripts/verify-hh780-r12-integrity.tsx` | 44 | **44** | **0** | 0 | **PASS** |
| **R1.1 UI Integration Regression** | `npx tsx scripts/verify-hh780-r11-ui-integration.tsx` | 27 | **27** | **0** | 0 | **PASS** |
| **R1.0 HH-780 Mobile UX Regression** | `npx tsx scripts/verify-hh780-mobile-ux.ts` | 59 | **54** | **0** | 5 | **PASS (0 FAIL)** |
| **Evidence CR Baseline Regression** | `npx tsx scripts/verify-evidence-cr.ts` | 180 | **149** | **0** | 31 | **PASS (0 FAIL)** |
| **ZIP CRC & File-by-File SHA-256 Verification** | Python `zipfile` + `hashlib.sha256` audit against frozen workspace | 66 files | **66** | **0** | 0 | **PASS** |

---

## 2. R1.2 Executable Integrity Suite Breakdown (`44 / 44 PASS`)

### 2.1 Group 1 — R11-F08: `TicketItem` Cardinality (`CARD-01` .. `CARD-10`: `10 / 10 PASS`)

| Case ID | Scenario | Status | Verified Result |
|---|---|---|---|
| `CARD-01` | Legacy single-item Ticket (`ticketItems = undefined`) submits without `itemId` | **PASS** | Legacy ticket omitted `itemId` and committed cleanly |
| `CARD-02` | Authoritative 1-item Ticket (`ticketItems = [itemA]`) classified consistently across Form/Context/Adapter | **PASS** | `resolveTicketCardinalityModel([itemA]).kind === "ITEMIZED_SINGLE"` with `requiresItemId === true` |
| `CARD-03` | Authoritative 2-item Ticket (`ticketItems = [itemA, itemB]`) renders multi-item UX | **PASS** | Multi-item tab strip rendered both tabs cleanly |
| `CARD-04` | Authoritative 3-item Ticket (`ticketItems = [itemA, itemB, itemC]`) preserves per-item identity & progress | **PASS** | `cardinality = ITEMIZED_MULTI`, progress `0/3` |
| `CARD-05` | Evidence upload on 1-item Ticket transmits authoritative `itemId` and binds attachment | **PASS** | Rejected missing `itemId` (`ITEM_ID_REQUIRED`) and succeeded with `ticketItemId = ITEM-SINGLE-UP` |
| `CARD-06` | Form submission on 1-item Ticket transmits authoritative `itemId` (never omits `itemId`) | **PASS** | `TicketExplanationForm` transmitted `itemId = ITEM-SINGLE-SUB` and `itemType = LATE_IN` |
| `CARD-07` | E2E 1-item Ticket submit (`Form -> AppContext -> MockAdapter`) succeeds without `ITEM_ID_REQUIRED` | **PASS** | Committed & locked `ITEM-E2E-1`, marked `isExplained = true` |
| `CARD-08` | 1-item Ticket readback & immutability lock verified on reopen after submission | **PASS** | Reopened 1-item ticket rendered locked panel with disabled submit |
| `CARD-09` | 1-item Ticket offline draft save, reopen & retry preserves authoritative `itemId` | **PASS** | Saved `payload.items[0].itemId = ITEM-DRAFT-1` and retried cleanly |
| `CARD-10` | Empty `ticketItems = []` rejects explicitly with `EMPTY_TICKET_ITEMS` (never fabricates an item) | **PASS** | Blocked consistently across UI (`empty-ticket-items-error`), AppContext, and MockAdapter (`422 EMPTY_TICKET_ITEMS`) |

### 2.2 Group 2 — R11-F09: Pure React State Updaters & Draft Cleanup (`STATE-01` .. `STATE-12`: `12 / 12 PASS`)

| Case ID | Scenario | Status | Verified Result |
|---|---|---|---|
| `STATE-01` | Item A commits while Item B remains pending | **PASS** | Item A locked; Item B remains `NOT_SUBMITTED` |
| `STATE-02` | Item B commits after Item A; both locked & ticket marked all-submitted | **PASS** | Sequential A then B locked both items and set `isExplained = true` |
| `STATE-03` | Item A succeeds, Item B fails | **PASS** | Item A preserved locked; failed Item B remained mutable |
| `STATE-04` | Retry Item B without re-submitting already-committed Item A | **PASS** | Only `IT-B` submitted on retry; zero duplicate submit on `IT-A` |
| `STATE-05` | Delayed Item A response + concurrent Item B submission | **PASS** | Concurrent commits preserved both immutable snapshots monotonically |
| `STATE-06` | React 19 batched state updates preserve both commits & deterministic return values | **PASS** | Deterministic tickets returned without relying on updater execution timing |
| `STATE-07` | `<React.StrictMode>` double-invoked state updaters produce zero duplicate cleanup or corruption | **PASS** | `IT-A` locked cleanly and sibling `IT-B` draft preserved untouched |
| `STATE-08` | Draft cleanup scoped strictly to committed item only | **PASS** | Committed `blob-A` deleted while sibling `blob-B` and draft item B survived |
| `STATE-09` | Pending sibling draft survives partial commit with intact reason, mode & stable `idempotencyKey` | **PASS** | Sibling `IT-B` preserved exact reason & `stable-key-B` |
| `STATE-10` | Stale server readback never overwrites an already-submitted immutable item | **PASS** | Monotonic reconciliation protected immutable `IT-A` |
| `STATE-11` | Draft cleanup failure after server commit NEVER converts committed success into failure | **PASS** | Returned `success = true`, `draftCleanupStatus = "FAILED"`, committed state intact |
| `STATE-12` | Return value of `submitTicketExplanation` returns verified committed Ticket & `committedItemId` | **PASS** | Deterministic verified `ticket` & `committedItemId = IT-X` returned |

### 2.3 Group 3 — R11-F10: Submitted Evidence Preview Source Lifecycle (`PREVIEW-01` .. `PREVIEW-13`: `13 / 13 PASS`)

| Case ID | Scenario | Status | Verified Result |
|---|---|---|---|
| `PREVIEW-01` | Draft IMAGE preview before submit from local draft blob | **PASS** | Hydrated from `offlineDraftStore` `localBlobKey` cleanly |
| `PREVIEW-02` | Draft VIDEO preview before submit from local draft blob | **PASS** | Hydrated from `offlineDraftStore` `localBlobKey` cleanly |
| `PREVIEW-03` | Draft PDF preview before submit from local draft blob | **PASS** | Hydrated from `offlineDraftStore` `localBlobKey` cleanly |
| `PREVIEW-04` | Draft DOC/DOCX preview/download card from local draft blob | **PASS** | Rendered metadata card + authorized blob download link |
| `PREVIEW-05` | E2E Submitted IMAGE preview AFTER Draft Cleanup & ticket reopen | **PASS** | `ATTACHED_TO_SUBMISSION`, `localBlobKey = undefined`, previewed via mock adapter, URL revoked on close |
| `PREVIEW-06` | E2E Submitted VIDEO preview AFTER Draft Cleanup & ticket reopen | **PASS** | Video preview rendered via authoritative mock adapter after draft deletion, URL revoked on close |
| `PREVIEW-07` | E2E Submitted PDF preview AFTER Draft Cleanup & ticket reopen | **PASS** | PDF viewer rendered via authoritative mock adapter after draft deletion, URL revoked on close |
| `PREVIEW-08` | E2E Submitted DOC/DOCX preview/download AFTER Draft Cleanup & ticket reopen | **PASS** | Metadata + download link hydrated via authoritative mock adapter after draft deletion |
| `PREVIEW-09` | Repeated close & reopen submitted preview mints fresh modal-owned URLs & revokes each | **PASS** | URL #1 revoked on close; URL #2 minted fresh on reopen |
| `PREVIEW-10` | Expired/missing submitted source shows truthful unavailable/expired error | **PASS** | Zero broken blank boxes; explicit Vietnamese error messages shown |
| `PREVIEW-11` | Unauthorized employee/ticket/item access blocked cleanly | **PASS** | Wrong employee & wrong item rejected with `403 UNAUTHORIZED_OWNER` / `TICKET_SCOPE_MISMATCH` |
| `PREVIEW-12` | Draft blobs still cleaned up on submit and on logout (no unbounded retention) | **PASS** | Scoped logout removed `u1` draft + blob while preserving `u2` |
| `PREVIEW-13` | Production HTTP adapter keeps signed preview/download retrieval explicitly `CONTRACT_PENDING` | **PASS** | `HttpAttendanceEvidenceApiAdapter` returns `501 CONTRACT_PENDING` (zero fabricated signed URLs) |

### 2.4 Group 4 — R11-F11: Offline Storage Durability Reporting (`STORE-01` .. `STORE-08`: `8 / 8 PASS`)

| Case ID | Scenario | Status | Verified Result |
|---|---|---|---|
| `STORE-01` | Normal IndexedDB draft save reports `DURABLE_SAVED` | **PASS** | Fake IndexedDB write succeeded with `outcome = "DURABLE_SAVED"` |
| `STORE-02` | Simulated IndexedDB failure falls back to `MEMORY_ONLY` (never `DURABLE_SAVED`) | **PASS** | Classified honestly as `outcome = "MEMORY_ONLY"` |
| `STORE-03` | UI never displays misleading durable-saved message on `MEMORY_ONLY` or `SAVE_FAILED` | **PASS** | Amber non-durable warning for `MEMORY_ONLY`; red error & no saved notice for `SAVE_FAILED` |
| `STORE-04` | Restore saved draft works within supported scope (`DURABLE_SAVED` & `MEMORY_ONLY`) | **PASS** | Both IndexedDB and session-memory drafts restored cleanly |
| `STORE-05` | Blob persistence distinguishes `DURABLE_SAVED`, `MEMORY_ONLY`, and `SAVE_FAILED` | **PASS** | All three outcomes verified |
| `STORE-06` | Scoped logout cleanup removes only signing-out employee's drafts & blobs across IndexedDB + memory | **PASS** | Cleaned `u1` while preserving `u2` IndexedDB draft |
| `STORE-07` | Draft failure never displays false Submitted state | **PASS** | Displayed explicit error and zero Submitted indicators |
| `STORE-08` | Non-browser / QA runtime without `window.indexedDB` classifies honestly as `MEMORY_ONLY` | **PASS** | Preserved fallback and reported `MEMORY_ONLY` honestly |

### 2.5 Group 5 — R11-F12: Packaging & Secret Scrub (`PACK-01`: `1 / 1 PASS`)

| Case ID | Scenario | Status | Verified Result |
|---|---|---|---|
| `PACK-01` | `vite.config.ts` contains zero `GEMINI_API_KEY` define or `loadEnv` secret injection | **PASS** | Verified clean |

---

## 3. Source ZIP Integrity & SHA-256 Verification

- **Exported Archive:** `HMK_HRM_HH780_Mobile_Ticket_UX_R1_2_Source.zip`
- **Source-Tree Code/Config Manifest (64 files, excluding the 2 R1.2 reports):**
  - `CODE_FILE_COUNT = 64`
  - `CODE_MANIFEST_SHA256 = 674c5309f566269f7fc7e970dfab3cd983cbcf3b9318541b3f2629fc393a84c6`
- **Full Archive Verification (66 files = 64 workspace files + 2 R1.2 Markdown reports):**
  - ZIP CRC self-test (`zipfile.ZipFile.testzip()`): **PASS (`None` — zero corrupt entries)**
  - File-by-file SHA-256 comparison (every ZIP entry vs authoritative workspace file): **66 / 66 IDENTICAL (0 missing, 0 extra, 0 hash mismatches)**
  - Secret hygiene verification inside ZIP: `.env` **EXCLUDED**, `.env.example` **INCLUDED (placeholders only)**, `vite.config.ts` **0 occurrences of `GEMINI_API_KEY` / `loadEnv`**, `node_modules` / `dist` / `.git` / `.aistudio` / `*.zip` / `*.pdf` / `*.docx` **EXCLUDED**.

---

## 4. Truthful Environment Boundaries, `NOT_RUN` & `OPEN` Disclosures

To preserve strict audit honesty, the following items are **explicitly NOT claimed as PASS**:

| Area | Status | Truthful Boundary Explanation |
|---|---|---|
| **Live Production Backend REST APIs** | **NOT_RUN** | Backend endpoints remain `CONTRACT_PENDING`; all executable runs executed against `MockAttendanceEvidenceApiAdapter` (`isMockMode = true`). |
| **Production Signed Attachment Preview/Download URLs** | **CONTRACT_PENDING** | `HttpAttendanceEvidenceApiAdapter.getAuthorizedAttachmentBlob(...)` truthfully returns `501 CONTRACT_PENDING`; backend signed URL minting/TTL contract is required for production. |
| **Real iOS / Android Mobile Browser & WebView Execution** | **NOT_RUN** | Executed in Node.js `happy-dom` + React 19 DOM (with realistic fake IndexedDB); physical iOS Safari / Android Chrome / native camera & file-picker integration not executed in this environment. |
| **Manager Workspace UI Visual Regression** | **NOT_RUN** | `src/components/manager/` is not present in this mobile workspace; Manager-compatible data contracts and decision semantics were preserved and verified at contract/adapter level only. |
| **App-Restart Offline Draft Durability Policy (`MEMORY_ONLY`)** | **OPEN** | Pending Human BA confirmation on whether `MEMORY_ONLY` fallback should remain allowed with explicit non-durable warning or block offline draft creation when IndexedDB is unavailable/quota-exceeded. |

---

**HUMAN BA ACCEPTANCE: NOT GRANTED.**
