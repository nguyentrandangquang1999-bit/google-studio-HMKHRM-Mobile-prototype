# HMK HRM — HH-781 / T06 Travel Incident QA Verification Report

- **Directive**: HMK HRM — HH-781 / T06 Travel Incident Alignment (`PARENT CR: HMK-HRM-ATT-EVIDENCE-001`)
- **Baseline**: Core FRS v1.4.2.1 & Latest Verified HMK HRM Mobile Source (plus HH-780 R1.3 baseline regression suites)
- **Execution Environment**: Local Node v22.23.5 + `tsx` + `happy-dom` + Fake IndexedDB + React 19 DOM (`createRoot`) + Vite/ESLint/TSC build toolchain
- **Source Modification Status**: **NO SOURCE FILES MODIFIED** (`src/` and `HH-780` R1.3 files preserved 100% intact; no updated source ZIP required)
- **Verification Date**: 2026-12-03

---

## Governance & Open Contract Declarations

- `INCIDENT_ENUM: PENDING_BA_BE_CONFIRMATION`
- `FILE_COUNT_POLICY: OPEN` (`OPEN_BA_TECH_POLICY`)
- `OFFLINE_APP_RESTART_LOGOUT_POLICY: PENDING_BA_DECISION`
- `HUMAN_BA_ACCEPTANCE: NOT GRANTED.`

---

## 1. Targeted Verification Matrix (Section 6 Checks)

All 15 targeted verification items were executed directly against live TypeScript domain validators (`src/lib/evidenceValidation.ts`), `MockAttendanceEvidenceApiAdapter`, `HttpAttendanceEvidenceApiAdapter` (fetch-intercepted for request serialization inspection only — no live Production BE available), `offlineDraftStore` (with `createFakeIndexedDB`), mounted React components (`TravelClaimExceptionForm`, `TicketSubmissionReadback`), and the existing HH-780 / CR-001 verification suites.

| Check ID | Scenario Under Test | Execution Layer | Status | Actual Observed Evidence |
| :--- | :--- | :--- | :--- | :--- |
| `T06-01` | Normal Travel > 0 without Incident | Domain + MockAdapter | `PASS` | `validateTravelClaim.valid=true`; `MockAdapter.submitTravelClaim` returned HTTP 201 (`ticketId=TK-TRV-101`) with `claimedTravelMinutes=30`, `claimedExceptionMinutes=0`, `unclaimedMinutes=15/45`. |
| `T06-02` | Normal Travel = 0 without Incident rejected | Domain + MockAdapter | `PASS` | Rejected by both `validateTravelClaim` and `MockAdapter.submitTravelClaim` (HTTP 400) with `errorCode=ZERO_TRAVEL_CLAIM`. |
| `T06-03` | Normal Travel = 0 with valid Incident accepted | Domain + MockAdapter | `PASS` | HTTP 201 (`B_TO_A`); accepted `claimedTravelMinutes=0` + `claimedExceptionMinutes=25` (`FLAT_TIRE` + valid `SERVER_VALIDATED` attachment), `unclaimedMinutes=20/45`, `costCenter=HMK Quận 1`. |
| `T06-04` | Incident Minutes = 0 rejected | Domain + MockAdapter | `PASS` | Rejected (`hasIncident=true`, `claimedTravelMinutes=20`, `claimedExceptionMinutes=0`) with HTTP 400 `errorCode=INCIDENT_MINUTES_REQUIRED`. |
| `T06-05` | Both components = 0 rejected | Domain Unit | `PASS` | `0 + 0` rejected when `hasIncident=false` (`ZERO_TRAVEL_CLAIM`) and when `hasIncident=true` (`INCIDENT_MINUTES_REQUIRED`). |
| `T06-06` | Total Claim > Actual Absence rejected | Domain Unit | `PASS` | `claimedTravelMinutes=30 + claimedExceptionMinutes=20 = 50 > 45` rejected with `errorCode=OVERCLAIM_EXCEEDS_WINDOW`. |
| `T06-07` | Unclaimed Minutes calculated correctly | Domain Unit | `PASS` | `computeTravelSummaryRows(45, 20, true, 15)` returned `unclaimedMinutes=10`; `computeTravelSummaryRows(45, 0, true, 25)` returned `unclaimedMinutes=20` with `isOverclaimed=false`. |
| `T06-08` | Incident missing Evidence rejected | Domain Unit | `PASS` | `hasIncident=true` with `incidentAttachments=[]` rejected with `errorCode=MISSING_INCIDENT_EVIDENCE`. |
| `T06-09` | Invalid Evidence upload rejected | Domain + MockAdapter | `PASS` | `5MB -> FILE_TOO_LARGE`; `0B -> EMPTY_FILE`; `.exe -> UNSUPPORTED_EXTENSION`; `spoof.jpg (application/pdf) -> MIME_EXTENSION_MISMATCH`; attachment left in `UPLOADED` (not `SERVER_VALIDATED`) rejected by submit with `ATTACHMENT_NOT_VALIDATED`. |
| `T06-10` | Two component identities preserved | React DOM + Contract | `PASS` | Mounted `TravelClaimExceptionForm` + `TravelComponentSummary` rendered distinct `Di chuyển thông thường`, `Ngoại lệ sự cố`, `Phần chưa khai báo` rows plus all 3 provisional incident options on toggle; `Normal=0` without incident and incomplete incident kept submit disabled. |
| `T06-11` | Manager Claim-or-Zero unchanged | React DOM + Types | `PASS` / `CONTRACT_PENDING` | UI & TypeScript contract `PASS`: `TicketSubmissionReadback` renders read-only (`0` inputs/textareas), shows independent component decisions (`20 phút` approved vs `0 phút` rejected) and `REJECT_FULL_TICKET` shift-vs-travel independence. **Live Production Manager API integration remains `CONTRACT_PENDING`**. |
| `T06-12` | Existing Travel Draft preserved | IndexedDB Store + 12-Step Retry | `PASS` | `PROVISIONAL_UNBOUND` `TRAVEL_CLAIM` draft & attachment blob saved as `DURABLE_SAVED` in Fake IndexedDB, survived `simulateAppRestartForQa()` (`WAITING_TO_SEND != SUBMITTED`), recovered via 12-step `runOfflineDraftRevalidationAndRetry` -> `SUBMITTED` + scoped blob/draft cleanup; logout cleanup verified scoped strictly to signing-out `employeeId` without deleting other accounts' drafts. |
| `T06-13` | No new attachment-count limit | Domain + MockAdapter + Static Audit | `PASS` | Uploaded and submitted `12` valid `< 5 MB` attachments in one incident claim with HTTP 201 (`attachments.length=12`); static audit confirmed zero `maxAttachments` / `MAX_ATTACHMENTS` / `maxFiles` cap in `evidenceValidation.ts` and `EvidenceUploader.tsx` (`OPEN_BA_TECH_POLICY`). |
| `T06-14` | No unauthorized Backend enum mapping | HTTP Adapter + Contract | `CONTRACT_PENDING` | Adapter & enum preservation verified (`FLAT_TIRE`, `TRAFFIC_ACCIDENT`, `POLICY_ALLOWED_TRAVEL_INCIDENT` sent raw verbatim in `HttpAttendanceEvidenceApiAdapter.submitTravelClaim` JSON body without 3-to-2 remapping); reconciliation against live Production Backend 2-value enum remains `CONTRACT_PENDING` (`PENDING_BA_BE_CONFIRMATION`). |
| `T06-15` | No regression to HH-780 | Regression Suites | `PASS` | All existing CR-001 and HH-780 R1.0–R1.3 verification scripts executed cleanly with `0 FAIL` (exact breakdown in Section 2 below). |

**HH-781 Targeted Summary**: `15` items inspected & executed — `12 PASS` (strictly client/domain/mock/IndexedDB/HH-780 checks), `1 PASS (UI/Types) / CONTRACT_PENDING (Live Manager API)` (`T06-11`), `1 CONTRACT_PENDING (Production BE enum reconciliation)` (`T06-14`), `0 FAIL`, plus explicit environment boundaries noted below.

---

## 2. Existing CR-001 & HH-780 R1.3 Baseline Regression Results

All pre-existing project verification scripts were executed unchanged to guarantee zero regression to HH-780 R1.3 work in progress:

| Verification Script | Total Cases | PASS | FAIL | NOT_RUN | Exit Code | Notes |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `scripts/verify-evidence-cr.ts` | 180 | 149 | 0 | 31 | 0 | `31 NOT_RUN` represent live browser DOM / live HTTP server boundaries intentionally marked `NOT_RUN` in CLI. |
| `scripts/verify-hh780-mobile-ux.ts` | 59 | 54 | 0 | 5 | 0 | `5 NOT_RUN` represent interactive browser / live API smoke tests (`I10` etc.). |
| `scripts/verify-hh780-r11-ui-integration.tsx` | 27 | 27 | 0 | 0 | 0 | React 19 + Happy-DOM integration & 7-case Evidence Matrix (`EVID-01..07`). |
| `scripts/verify-hh780-r12-integrity.tsx` | 44 | 44 | 0 | 0 | 0 | Multi-item cardinality (`CARD-01..10`), preview lifecycle (`PREVIEW-01..13`), state safety (`STATE-01..12`), store durability (`STORE-01..08`), build (`PACK-01`). |
| `scripts/verify-hh780-r13-storage-cleanup.tsx` | 40 | 40 | 0 | 0 | 0 | R1.3 IndexedDB atomic cleanup, concurrency & retry isolation. |

---

## 3. Environment & Scope Boundaries (`NOT_RUN` / `CONTRACT_PENDING`)

- **Live Production Backend API (`HttpAttendanceEvidenceApiAdapter`)**: `CONTRACT_PENDING` / `NOT_RUN` against live BE server (no live Backend environment or finalized BE Travel Incident 2-enum contract exists in this workspace). Production API compatibility is explicitly **NOT claimed**.
- **Interactive Real Device Browser / Touch Smoke**: `NOT_RUN` in CLI harness; verified via `happy-dom` React 19 DOM mounts + Vite TypeScript/ESLint build verification.
- **Unresolved Policy Clarifications Preserved Without Unauthorized Mutation**:
  - `INCIDENT_ENUM: PENDING_BA_BE_CONFIRMATION`
  - `FILE_COUNT_POLICY: OPEN`
  - `OFFLINE_APP_RESTART_LOGOUT_POLICY: PENDING_BA_DECISION`
  - `HUMAN_BA_ACCEPTANCE: NOT GRANTED.`
