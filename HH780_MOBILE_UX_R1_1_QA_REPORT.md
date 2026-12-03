# HMK HRM — HH-780 Mobile Ticket UX R1.1 QA Report

- **Patch Version**: R1.1 — Multi-Item Submission & Evidence Integrity Patch
- **Parent Baseline**: HH-780 Mobile Attendance Ticket UX Enhancement R1.0 (`HMK-HRM-ATT-EVIDENCE-001`)
- **Test Execution Runtime**: Node.js v22 + `tsx` + `happy-dom` + React 19 (`react-dom/client` + `React.act`) + `MockAttendanceEvidenceApiAdapter` + `offlineDraftStore`
- **Acceptance Status**: **HUMAN BA ACCEPTANCE: NOT GRANTED** (Pending Independent Human BA Review)

---

## 1. Build, Typecheck & Overall QA Execution Summary

| Verification Gate | Command | Result | Details |
| :--- | :--- | :--- | :--- |
| **TypeScript Typecheck** | `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors across `src/` and `scripts/` |
| **Production Bundle Build** | `npm run build` (`vite build && esbuild server.ts`) | **PASS** | Clean client + server production compilation |
| **Baseline Evidence CR Suite** | `npx tsx scripts/verify-evidence-cr.ts` | **149 PASS / 0 FAIL / 31 NOT_RUN** (180 total) | Zero regression across legacy CR business rules |
| **HH-780 R1.0 Mobile UX Suite** | `npx tsx scripts/verify-hh780-mobile-ux.ts` | **54 PASS / 0 FAIL / 5 NOT_RUN** (59 total) | Zero regression across Q01–Q09 (Q06 out of scope) |
| **HH-780 R1.1 React UI & Evidence Suite (NEW)** | `npx tsx scripts/verify-hh780-r11-ui-integration.tsx` | **27 PASS / 0 FAIL** (27 total: 20 React UI + 7 Evidence Matrix) | Real React 19 DOM + `AppProvider` + `MockAttendanceEvidenceApiAdapter` |
| **Combined Totals** | All 3 Executable Suites | **230 PASS / 0 FAIL / 36 NOT_RUN** (266 total) | All 36 `NOT_RUN` are strictly external environment boundaries |

---

## 2. New R1.1 Executable React UI Integration Results (`QA-01` – `QA-20`)

Executed via `npx tsx scripts/verify-hh780-r11-ui-integration.tsx` using real mounted React 19 trees (`createRoot`, `React.act`), real DOM input/click events, real `AppProvider` (`AppContext`), real `TicketExplanationForm` / `FinalSubmissionConfirmSheet` / `TicketSubmissionReadback` / `EvidencePreviewModal` / `TravelClaimExceptionForm`, `MockAttendanceEvidenceApiAdapter`, and `offlineDraftStore`.

| Case ID | Group | Scenario | Execution Layer | Status | Verified Outcome |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **QA-01** | `UI_MULTI_ITEM` | Mount `TicketExplanationForm` with 2-item Ticket (`TK-TV-401`) inside `AppProvider` | `REACT_UI_INTEGRATION` | **PASS** | Both `TicketItem` tabs rendered unlocked and independent |
| **QA-02** | `UI_MULTI_ITEM` | Distinct `submissionMode` & `reason` per item across tab switches | `REACT_UI_INTEGRATION` | **PASS** | Item 1 kept `Chỉ nêu lý do` + reason; Item 2 switched to `Kèm bằng chứng` with isolated reason |
| **QA-03** | `UI_MULTI_ITEM` | Sequential submit Item A then Item B via `FinalSubmissionConfirmSheet` -> `AppContext` -> `TicketSubmissionReadback` | `REACT_UI_INTEGRATION` | **PASS** | Both items submitted sequentially, locked (`isImmutable: true`), and rendered in Readback |
| **QA-04** | `F02_PARTIAL_RECOVERY` | Item A succeeds, Item B fails (HTTP 500) -> `PARTIALLY_SUBMITTED` recovery banner, A locked, B editable with preserved input | `REACT_UI_INTEGRATION` | **PASS** | Derived `PARTIALLY_SUBMITTED` banner shown (`Đã gửi 1/2 mục`), Item A read-only locked, Item B editable (`FAILED`) with preserved text, backend `status` unchanged (`PENDING`) |
| **QA-05** | `F02_PARTIAL_RECOVERY` | Retry failed Item B ONLY without resubmitting locked Item A (preserving `idempotencyKey`) | `REACT_UI_INTEGRATION` | **PASS** | Adapter invoked 1 additional time strictly for Item B (`total=3`, Item A calls=`1`) with identical `idempotencyKey`; partial banner cleared |
| **QA-06** | `F04_STALE_STATE` | Delayed response Item A + concurrent submit Item B -> zero stale-state overwrite | `REACT_UI_INTEGRATION` | **PASS** | Item B finished first, delayed Item A resolved second; both items locked & preserved in React Context and authoritative `getTicketDetail` |
| **QA-07** | `F03_ITEM_IDENTITY` | Unknown `itemId`, missing `itemId` on multi-item ticket, cross-ticket `itemId` rejected with zero parent fallback | `REACT_UI_INTEGRATION` | **PASS** | Rejected `ITEM_NOT_FOUND`, `ITEM_ID_REQUIRED`, `ITEM_TICKET_MISMATCH`; parent `explanationItem` remained `null` |
| **QA-08** | `F05_EVIDENCE_BINDING` | Evidence uploaded for Item A submitted under Item B via `AppContext` (untampered & tampered payload) | `REACT_UI_INTEGRATION` | **PASS** | Rejected both untampered and tampered client payloads (`ATTACHMENT_ITEM_MISMATCH`) |
| **QA-09** | `F01_OFFLINE_DRAFT` | Multi-item Offline Draft persisted cleanly AND `SAVE_FAILED` never falsely claims saved | `REACT_UI_INTEGRATION` | **PASS** | Persisted 2 mutable items into `payload.items`; on `simulateSaveFailureForQa`, surfaced `SAVE_FAILED` error and omitted saved notice |
| **QA-10** | `F01_OFFLINE_DRAFT` | Multi-item draft restored after remount WITHOUT overwriting already-submitted immutable Item A | `REACT_UI_INTEGRATION` | **PASS** | Item B restored draft reason & blob (`offline_proof.jpg`); locked Item A retained authoritative `SNAPSHOT_DA_GUI_BAT_BIEN` |
| **QA-11** | `Q08_CONFIRM_SHEET` | Mandatory `FinalSubmissionConfirmSheet` before final submit; cancel invokes 0 submit calls | `REACT_UI_INTEGRATION` | **PASS** | 0 calls on sheet open, 0 calls on cancel, 1 call on explicit confirm |
| **QA-12** | `IMMUTABILITY` | Already-submitted item renders read-only in DOM and rejects re-submit | `REACT_UI_INTEGRATION` | **PASS** | Blocked with `ITEM_ALREADY_SUBMITTED`; DOM rendered `locked-item-panel-*` |
| **QA-13** | `Q07_SECURITY` | Security Ticket re-entry reuses existing `ticketId` without duplicates | `REACT_UI_INTEGRATION` | **PASS** | Reused identical `ticketId` (`isNewlyCreated: false`) |
| **QA-14** | `LEGACY_SINGLE_ITEM` | Legacy single-item Ticket (`TK-TV-402`, no `ticketItems`) submits via DOM -> `AppContext` -> Readback | `REACT_UI_INTEGRATION` | **PASS** | Submitted & locked cleanly via legacy single-item path |
| **QA-15** | `F06_PREVIEW_LIFECYCLE` | `EvidencePreviewModal` recovers from revoked `blob:` URL via `localBlobKey`, reopens cleanly, blocks wrong item / missing blob / expired URL, and revokes on close/switch/unmount | `REACT_UI_INTEGRATION` | **PASS** | Ignored stale `blob:` URL, minted & revoked modal-owned URLs across open/close/reopen/switch/unmount, blocked wrong item, missing blob, and expired `authorizedAccessExpiresAt` |
| **QA-16** | `REGRESSION_TRAVEL` | `TravelClaimExceptionForm` mounts, validates, confirms, and submits 25m normal travel | `REACT_UI_INTEGRATION` | **PASS** | Validated & submitted via shared `FinalSubmissionConfirmSheet` with zero regression |
| **QA-17** | `REGRESSION_MISSING_BOTH` | Missing Both `EVIDENCE_EXCEPTION` enforces explicit C01 branch-commitment checkbox | `REACT_UI_INTEGRATION` | **PASS** | Branch commitment control rendered and gated submission |
| **QA-18** | `REGRESSION_ADHOC` | Ad-hoc `TK-ADHOC-501` renders & submits Late In + Embedded Missing Out (`STANDARD_SHIFT_OVERLAP`) with 0 duplicate tickets | `REACT_UI_INTEGRATION` | **PASS** | Operational overlap disclosure displayed; both items locked; ticket count unchanged |
| **QA-19** | `Q09_LABELS` | Rendered Employee form & readback expose Vietnamese labels with zero raw technical enums | `REACT_UI_INTEGRATION` | **PASS** | Zero raw enums (`REASON_ONLY`, `EVIDENCE_EXCEPTION`, `SERVER_VALIDATED`, `NOT_SUBMITTED`, `STANDARD_SHIFT_OVERLAP`, `PARTIALLY_SUBMITTED`) leaked in DOM |
| **QA-20** | `INVARIANT_NO_DUPLICATES` | Multi-item offline draft retry commits cleanly with zero duplicate Ticket or synthetic Attendance Punch | `REACT_UI_INTEGRATION` | **PASS** | Both items committed, draft cleared, ticket count unchanged, 0 synthetic attendance punches |

---

## 3. Per-TicketItem Evidence Binding Integrity Matrix (`EVID-01` – `EVID-07`, F05)

| Case ID | Scenario | Expected | Execution Layer | Status | Verified Error / Result |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **EVID-01** | Evidence uploaded for Item A attached to Item A | **PASS** | `MOCK_ADAPTER_EVIDENCE_MATRIX` | **PASS** | Accepted (`ticketItemId: "ITEM-A"`) |
| **EVID-02** | Evidence uploaded for Item A attached to Item B (same Ticket, untampered & tampered) | **REJECT** | `MOCK_ADAPTER_EVIDENCE_MATRIX` | **PASS** | Rejected (`ATTACHMENT_ITEM_MISMATCH`) |
| **EVID-03** | Evidence uploaded for Ticket 1 attached to Ticket 2 (tampered `ticketId`) | **REJECT** | `MOCK_ADAPTER_EVIDENCE_MATRIX` | **PASS** | Rejected (`ATTACHMENT_TICKET_MISMATCH`) |
| **EVID-04** | Evidence uploaded by Employee 1 attached by Employee 2 (tampered payload) | **REJECT** | `MOCK_ADAPTER_EVIDENCE_MATRIX` | **PASS** | Rejected (`OWNERSHIP_MISMATCH`) |
| **EVID-05** | Evidence in `UPLOADED` state (not `SERVER_VALIDATED`) | **REJECT** | `MOCK_ADAPTER_EVIDENCE_MATRIX` | **PASS** | Rejected (`ATTACHMENT_NOT_VALIDATED`) |
| **EVID-06** | Submitted Item A snapshot locks attachment ownership against rebinding to Item B | **REJECT** | `MOCK_ADAPTER_EVIDENCE_MATRIX` | **PASS** | Rejected (`ATTACHMENT_ALREADY_BOUND` / `ATTACHMENT_ITEM_MISMATCH`) |
| **EVID-07** | Legacy single-item Ticket (no `ticketItems`) upload & submit without `ticketItemId` | **PASS** | `MOCK_ADAPTER_EVIDENCE_MATRIX` | **PASS** | Accepted without `ticketItemId` |

---

## 4. Defect Found & Fixed During R1.1 QA Execution

Running the new executable React 19 UI integration suite surfaced **2 genuine defects** that static audits had not caught, both fixed and re-verified before final packaging:
1. **`AppContext.submitTicketExplanation()` Missing `errorCode` Propagation**: Failure returns previously omitted `errorCode`, preventing deterministic caller classification (`ITEM_NOT_FOUND`, `ITEM_ID_REQUIRED`, `ITEM_ALREADY_SUBMITTED`, `ATTACHMENT_ITEM_MISMATCH`). Fixed in `src/context/AppContext.tsx`.
2. **`evaluateAttachmentPreviewAccess()` Missing Timestamp Expiry Check (`F06`)**: Only checked boolean `att.accessExpired` and did not block past `att.authorizedAccessExpiresAt` ISO timestamps. Fixed in `src/types/attendanceEvidence.ts` and `src/lib/evidenceValidation.ts` and re-verified via `QA-15`.

---

## 5. Honest Execution Boundaries & Explicit `NOT_RUN` Disclosures

| Boundary | Status | Honest Disclosure |
| :--- | :--- | :--- |
| **Mock vs. Production API** | **MOCK / QA ONLY** | All runtime API tests ran against `MockAttendanceEvidenceApiAdapter` and in-memory/IndexedDB `offlineDraftStore`. Live Production REST endpoints remain `CONTRACT_PENDING` (`NOT_RUN` against production backend). |
| **Manager Workspace UI Regression** | **NOT_RUN (UI absent); DATA CONTRACTS PRESERVED** | `src/components/manager/` and `src/lib/managerPresentationLabels.ts` are **not present** in this workspace source baseline. Manager Workspace UI visual/interactive regression could not be executed and is explicitly reported as `NOT_RUN`. Shared data contracts (`TicketDecisionReadback`, `TravelResolutionReadback`, immutable snapshots) were verified intact. |
| **Physical Mobile Hardware & Native WebView** | **NOT_RUN** | Native iOS/Android camera capture, video recording, real IndexedDB quota exhaustion, and real mobile viewport touch gestures require physical device QA; simulated in `happy-dom` only. |
| **Baseline `NOT_RUN` Count** | **36 NOT_RUN** | 31 interactive-browser/production cases in `verify-evidence-cr.ts` + 5 environment-boundary cases (`D08`, `E07`, `I05`, `I10`, plus live device boundary) in `verify-hh780-mobile-ux.ts`. |

---

*Prepared for Independent Human BA Review — **HUMAN BA ACCEPTANCE: NOT GRANTED.***
