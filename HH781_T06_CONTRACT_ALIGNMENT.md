# HMK HRM — HH-781 / T06 Travel Incident Contract Alignment Report

- **Directive**: HMK HRM — HH-781 / T06 Travel Incident Alignment
- **Baseline**: Core FRS v1.4.2.1
- **Parent CR**: `HMK-HRM-ATT-EVIDENCE-001`
- **Source Scope**: Latest Verified HMK HRM Mobile Source (`src/` preserved untouched — zero unauthorized edits; HH-780 R1.3 work in progress preserved untouched)
- **Authority**: Human BA
- **Review Date**: 2026-12-03

---

## Executive Contract Governance Status

- `INCIDENT_ENUM: PENDING_BA_BE_CONFIRMATION`
- `FILE_COUNT_POLICY: OPEN` (`OPEN_BA_TECH_POLICY`)
- `OFFLINE_APP_RESTART_LOGOUT_POLICY: PENDING_BA_DECISION`
- `HUMAN_BA_ACCEPTANCE: NOT GRANTED.`
- **Production API Compatibility**: **NOT CLAIMED** (HTTP adapter targets pre-confirmation contract; Mock adapter simulates T05/T06 contract behaviors for QA verification only).

---

## 1. Incident Category Audit (`PENDING_BA_BE_CONFIRMATION`)

### 1.1 Current TypeScript Enum Values (`src/types/attendanceEvidence.ts:21-24`)

```ts
export type TravelIncidentCategory =
  | "FLAT_TIRE"
  | "TRAFFIC_ACCIDENT"
  | "POLICY_ALLOWED_TRAVEL_INCIDENT";
```

### 1.2 Current UI Options (`TRAVEL_INCIDENT_CATEGORY_OPTIONS`, `src/types/attendanceEvidence.ts:607-627` & `ExceptionCategorySelect.tsx`)

Rendered in `TravelClaimExceptionForm.tsx:711-719` via `<ExceptionCategorySelect variant="TRAVEL_INCIDENT" />` (and read back via `TicketSubmissionReadback.tsx:85-90`):

| Provisional Enum Value | UI Label (Vietnamese) | UI Helper Description | Status |
| :--- | :--- | :--- | :--- |
| `FLAT_TIRE` | `Thủng lốp / Hỏng xe giữa đường` | `Xe gặp sự cố kỹ thuật giữa đường (thủng lốp, chết máy...).` | `PROVISIONAL` |
| `TRAFFIC_ACCIDENT` | `Tai nạn / Va chạm giao thông` | `Xảy ra va chạm hoặc tai nạn giao thông cần xử lý.` | `PROVISIONAL` |
| `POLICY_ALLOWED_TRAVEL_INCIDENT` | `Sự cố bất khả kháng theo chính sách` | `Kẹt xe nghiêm trọng kéo dài, ngập lụt hoặc sự cố bất khả kháng khác.` | `PROVISIONAL` |

### 1.3 Current Adapter & Validation Behavior

- **Client Validation (`src/lib/evidenceValidation.ts:590-597`)**: Checks presence (`if (!input.incidentCategory) -> INCIDENT_CATEGORY_REQUIRED`) typed statically as `TravelIncidentCategory`. Does **not** perform any remapping or Backend enum translation.
- **Mock Adapter (`MockAttendanceEvidenceApiAdapter.submitTravelClaim`, `src/services/attendanceEvidenceAdapter.ts:3113-3250`)**: Re-validates via `validateTravelClaim`, echoes `req.incidentCategory` verbatim into `submittedSnapshot.travelSnapshot.incidentCategory` (`line 3210`), and enforces `EVIDENCE_EXCEPTION` + attachment registry locks.
- **HTTP Adapter (`HttpAttendanceEvidenceApiAdapter.submitTravelClaim`, `src/services/attendanceEvidenceAdapter.ts:439-460`)**: Sends `incidentCategory: req.incidentCategory` raw JSON to `POST /tickets/{ticketId}/travel-claim` with **no 3-to-2 mapping** and **no silent enum translation**.

### 1.4 Known Backend State & Semantic Mismatches

- **Known Backend State**: Current Backend reportedly defines **two** generic incident category enum values (exact Backend identifier names not committed in Mobile source / not confirmed in an approved Backend API spec).
- **Semantic Mismatches Identified**:
  1. **Cardinality Mismatch (3 UI vs 2 BE)**: Mobile exposes 3 specific categories (`FLAT_TIRE`, `TRAFFIC_ACCIDENT`, `POLICY_ALLOWED_TRAVEL_INCIDENT`), whereas Backend reportedly only accepts 2 generic enum values. Any unconfirmed 3-to-2 collapse on Mobile (e.g., folding `FLAT_TIRE` into `POLICY_ALLOWED_TRAVEL_INCIDENT` or a vehicle/traffic bucket) would cause audit/reporting semantics loss or HTTP 400/422 rejection against real BE.
  2. **Semantic Scope Ambiguity**: Without BA/BE sign-off, it is unresolved whether `FLAT_TIRE` maps to mechanical/vehicle incident, road incident, or force-majeure policy exception, and whether HR/Payroll Manager audit requires 2-way or 3-way breakdown.
  3. **Production API Compatibility**: **Unverified / NOT CLAIMED**. Live endpoint schema, enum identifiers, and validation error codes remain `PENDING_BA_BE_CONFIRMATION`.

### 1.5 Proposed Canonical Category Contract (`PENDING_BA_BE_CONFIRMATION`)

No code changes made. Three existing UI choices are retained strictly as `PROVISIONAL`. Before connecting Production HTTP integration, Human BA + Backend must formally confirm one of:

- **Option A (Expand BE to 3 Canonical Enum Values)**: Align BE enum to `["FLAT_TIRE", "TRAFFIC_ACCIDENT", "POLICY_ALLOWED_TRAVEL_INCIDENT"]` (zero Mobile loss of granularity).
- **Option B (Normalize Both FE & BE to 2 Approved Generic Categories + Reason/Subcategory Metadata)**: Define exact 2 canonical BE enums plus BA-approved UI labels (or an explicit BA-approved `subCategory` / 3-to-2 contract table in API v1).

**Status**: `INCIDENT_ENUM: PENDING_BA_BE_CONFIRMATION`

---

## 2. Zero-Minute Travel Validation (`VERIFIED` — Source Preserved)

Reviewed against Human BA clarification:

| Business Clarification Rule | Mobile Validation & State Enforcement | Evidence in Source | Verdict |
| :--- | :--- | :--- | :--- |
| **A. `hasIncident = false`**: `claimedTravelMinutes > 0` | Enforced (`<= 0 -> ZERO_TRAVEL_CLAIM`, `< 0 / NaN -> NEGATIVE_TRAVEL_MINUTES`); Submit button disabled in UI when `!validation.valid` | `evidenceValidation.ts:557-580`, `TravelClaimExceptionForm.tsx:350-362, 817` | `VERIFIED` |
| **A. `hasIncident = false`**: `claimedExceptionMinutes = 0` | Enforced via `effectiveIncidentMinutes = hasIncident ? claimedExceptionMinutes : 0`; UI toggle resets `setClaimedExceptionMinutes(0)`; `AppContext` & `MockAdapter` zero out incident minutes | `evidenceValidation.ts:565`, `TravelClaimExceptionForm.tsx:313, 479, 678`, `AppContext.tsx:4775, 4794, 4835`, `attendanceEvidenceAdapter.ts:3158` | `VERIFIED` |
| **B. `hasIncident = true`**: `claimedTravelMinutes >= 0` | `0` permitted when `hasIncident = true` (`< 0` rejected by `NEGATIVE_TRAVEL_MINUTES`; `ZERO_TRAVEL_CLAIM` checks `!input.hasIncident`) | `evidenceValidation.ts:557, 574` | `VERIFIED` |
| **B. `hasIncident = true`**: `claimedExceptionMinutes > 0` | Enforced (`<= 0 -> INCIDENT_MINUTES_REQUIRED`) | `evidenceValidation.ts:599-605` | `VERIFIED` |
| **Always**: `claimedTravelMinutes + claimedExceptionMinutes <= derivedActualAbsenceMinutes` (or `authorizedTravelWindowMinutes`) | Enforced via `resolveEffectiveTravelWindow` (`RAW_ACTUAL_PAIR` uses `derivedActualAbsenceMinutes`; `BACKEND_AUTHORIZED_REGULARIZED` uses `authorizedTravelWindowMinutes`) + `OVERCLAIM_EXCEEDS_WINDOW` | `evidenceValidation.ts:427-460, 548-555, 582-588` | `VERIFIED` |
| **Always**: Both components cannot be zero (`0 + 0` rejected) | Guaranteed: `!hasIncident` rejects `claimedTravelMinutes <= 0`; `hasIncident` rejects `claimedExceptionMinutes <= 0` | `evidenceValidation.ts:574, 599` | `VERIFIED` |
| **Always**: Unclaimed minutes permitted | `< effectiveWindowMinutes` allowed; `unclaimedMinutes = max(0, window - totalRequested)` displayed honestly | `evidenceValidation.ts:470-493`, `TravelComponentSummary.tsx:56-63`, `attendanceEvidenceAdapter.ts:3160` | `VERIFIED` |
| **Incident requires**: Valid category, reason, >= 1 valid attachment, completed upload/server validation (`SERVER_VALIDATED` + ownership/ticket binding) | Enforced cleanly across `validateTravelClaim` (`INCIDENT_CATEGORY_REQUIRED`, `INCIDENT_REASON_REQUIRED`, `MISSING_INCIDENT_EVIDENCE`, `ATTACHMENT_NOT_VALIDATED`, `ATTACHMENT_BINDING_INVALID`) + MockAdapter authoritative registry check (`validateAuthoritativeAttachments`) | `evidenceValidation.ts:590-647`, `attendanceEvidenceAdapter.ts:3113-3151` | `VERIFIED` |
| **Manager Claim-or-Zero** | Read-only `TravelResolutionReadback` preserves `APPROVED_CLAIMED` / `REJECTED_ZERO` / `PENDING` per component with zero Mobile edits or arbitrary third minutes | `attendanceEvidence.ts:371-389`, `TicketSubmissionReadback.tsx:397-430` | `VERIFIED` |

**Conclusion**: No defect found in Zero-Minute Travel Validation. Existing source is already compliant; source preserved cleanly without alteration.

---

## 3. Attachment Count Policy (`OPEN_BA_TECH_POLICY`)

- **Minimum Count for Incident**: Enforced as `>= 1` attachment (`incidentAttachments.length === 0 -> MISSING_INCIDENT_EVIDENCE` in `evidenceValidation.ts:615-621`).
- **Per-File Constraints Preserved**:
  - Size: strictly `> 0` bytes (`EMPTY_FILE`) and `< 5 * 1024 * 1024` (`5 MB`, `FILE_TOO_LARGE` at `>= 5 MB`, `evidenceValidation.ts:95-109`).
  - Format & Security: Extension allowlist (`jpg`, `jpeg`, `png`, `webp`, `pdf`, `doc`, `docx`, `mp4`, `mov`) + MIME allowlist + extension/MIME match + ownership/ticket binding + immutable submitted snapshot lock (`evidenceValidation.ts:27-193`).
- **Maximum File Count Restriction**: Confirmed **none exists** anywhere in `evidenceValidation.ts`, `EvidenceUploader.tsx`, `TravelClaimExceptionForm.tsx`, or `attendanceEvidenceAdapter.ts`. Per directive, no `maxAttachments = 3, 5, or 10` cap was invented.

**Status**: `FILE_COUNT_POLICY: OPEN` (`OPEN_BA_TECH_POLICY`)

---

## 4. Offline Draft Policy (`PENDING_BA_DECISION`)

Reviewed across `src/services/offlineDraftStore.ts`, `src/components/attendance-evidence/TravelClaimExceptionForm.tsx`, `src/components/attendance-evidence/OfflineDraftBanner.tsx`, `src/services/attendanceEvidenceAdapter.ts` (`runOfflineDraftRevalidationAndRetry`), `src/context/AppContext.tsx`, `src/screens/Login.tsx`, and `src/screens/Profile.tsx`.

### 4.1 `CURRENT_BEHAVIOR`

| Lifecycle Area | Observed Source Behavior | Source Reference |
| :--- | :--- | :--- |
| **App Close / Reopen** | IndexedDB (`hmk_hrm_offline_drafts_v1`: `drafts`, `blobs`) persists `DURABLE_SAVED` drafts & local attachment `Blob`s across app restarts. `AppContext` auto-authenticates default `mockUser` (`id: "u1"`) unless previously logged out (`user` state resets to `null` only on `logout()`). | `offlineDraftStore.ts:15-16, 100-150`, `AppContext.tsx:2974-2979` |
| **Same Employee Login** | `draftKey` (`${employeeId}::${ticketId}` or `provisional-travel::${employeeId}::${segmentId}`) and all queries/cleanup are scoped by `employeeId`. If durable drafts exist in IndexedDB for that `employeeId` (without having logged out), opening `TravelClaimExceptionForm` restores fields and re-hydrates `localBlobKey` object URLs. | `evidenceValidation.ts:652-678`, `TravelClaimExceptionForm.tsx:217-259` |
| **Offline Storage & Persistence Classification** | Auto-saves when offline or editing an existing draft via `offlineDraftStore.saveDraftWithDurability` and `saveBlobWithDurability`, classifying outcome explicitly as `DURABLE_SAVED`, `MEMORY_ONLY`, or `SAVE_FAILED` (with monotonic `sessionRevision` race protection). | `offlineDraftStore.ts:248-355, 462-545`, `TravelClaimExceptionForm.tsx:321-348` |
| **`MEMORY_ONLY` Fallback** | When `window.indexedDB` is unavailable or IndexedDB open/read/write fails, records fall back to in-memory `Map` (`memDrafts` / `memBlobs`), return `outcome: "MEMORY_ONLY"`, and `OfflineDraftBanner` warns the employee drafts are temporary and may be lost on app close. | `offlineDraftStore.ts:103-107, 281-303`, `OfflineDraftBanner.tsx:86-99`, `attendancePresentationLabels.ts:39-40, 43-44` |
| **Logout** | `Profile.tsx` invokes `AppContext.logout()` immediately **with NO confirmation prompt or warning about unsent drafts**. `logout()` triggers fire-and-forget `void offlineDraftStore.cleanupEmployeeDraftsOnLogout(user.id)` and `setUser(null)`. This cleans ONLY IndexedDB + in-memory drafts and blobs scoped to `user.id` without calling `localStorage.clear()` / `sessionStorage.clear()`. | `Profile.tsx:265-271`, `AppContext.tsx:2974-2979`, `offlineDraftStore.ts:1114-1135` |
| **Local Attachment Cleanup** | Blobs remain in IndexedDB (`blobs`) while draft is `WAITING_TO_SEND` / `FAILED`. Removed strictly upon: (a) user pressing Discard (`handleDiscardDraft`), (b) successful 12-step retry (`deleteDraftWithBlobs`), (c) terminal/already-submitted revalidation stop, or (d) logout (`cleanupEmployeeDraftsOnLogout`). Note: direct online resubmit inside `TravelClaimExceptionForm` (`AppContext.submitTravelComponentsClaim`) does not explicitly clear an already-stored offline draft if bypassed outside `OfflineDraftBanner`'s `retryOfflineDraft`. | `offlineDraftStore.ts:718-860`, `attendanceEvidenceAdapter.ts:3489-3550`, `TravelClaimExceptionForm.tsx:416-424` |
| **Recovery After Network Restoration** | **Manual / user-initiated only**. There is **no** `window.addEventListener("online", ...)` automatic background submission trigger anywhere in `src/`. Upon clicking retry in `OfflineDraftBanner`, `AppContext.retryOfflineDraft` runs `runOfflineDraftRevalidationAndRetry` (12-step atomic pipeline: restore -> auth check -> provisional `ensureTravelTicket` + bind key -> refresh detail -> eligibility/ownership/cross-device check -> period lock -> travel revalidation -> re-upload local blobs to `SERVER_VALIDATED` -> atomic idempotent submit -> scoped cleanup). | `attendanceEvidenceAdapter.ts:3350-3750`, `OfflineDraftBanner.tsx:102-119`, `AppContext.tsx:3180-3350` |
| **Draft vs Submitted Invariant** | `Offline Draft != Submitted` strictly enforced (`DRAFT` / `WAITING_TO_SEND` / `FAILED` never promoted to `SUBMITTED`; server HTTP/adapter acknowledgment required before `SUBMITTED` state & snapshot lock). | `TravelClaimExceptionForm.tsx:441-504`, `OfflineDraftBanner.tsx:33-53`, `attendanceEvidenceAdapter.ts:3650-3730` |

### 4.2 `PROPOSED_BEHAVIOR` (Human BA — Pending Formal Acceptance)

- **Clarification A**: Durable drafts (`DURABLE_SAVED`) may be restored after App restart/reopen on the same device and same authenticated employee account.
- **Clarification B**: Logout should warn the employee if unsent drafts exist (`WAITING_TO_SEND` / `FAILED` / `DRAFT`) and clean up account-scoped local data (`drafts` + `blobs` for that `employeeId`) upon confirmed logout.

### 4.3 `IMPLEMENTATION_DELTA`

1. **Clarification A (App Restart Restore)**:
   - **Already Aligned**: IndexedDB `hmk_hrm_offline_drafts_v1` + `TravelClaimExceptionForm` mount restore + `TicketExplanationForm` mount restore already restore `DURABLE_SAVED` drafts & blobs for matching `(employeeId, segmentId/ticketId)` across app close/reopen.
   - **Minor Delta (If Strict Auth / Direct-Submit UX Required)**: (i) If session requires explicit re-login rather than default `mockUser`, auth hydration must preserve `employeeId` continuity until user explicitly logs out; (ii) direct submit inside `TravelClaimExceptionForm` (when returning online without tapping `OfflineDraftBanner` Retry) should also call `cleanupSubmittedDraftWithGuarantee` after confirmed backend submission ACK.
2. **Clarification B (Logout Warning + Scoped Cleanup)**:
   - **Cleanup Already Implemented**: `offlineDraftStore.cleanupEmployeeDraftsOnLogout(employeeId)` already performs account-scoped IndexedDB + memory draft & blob removal without disturbing other accounts or global storage.
   - **Delta Not Implemented (`PENDING_BA_DECISION`)**: (i) `Profile.tsx` currently lacks an unsent-draft inspection (`listDraftsByEmployee`) + confirmation dialog warning the employee before calling `logout()`; (ii) `AppContext.logout()` fires `void offlineDraftStore.cleanupEmployeeDraftsOnLogout(user.id)` unawaited before `setUser(null)` — BA/Tech confirmation needed on whether logout UI awaits cleanup completion before transitioning to `/login` to avoid rapid re-login race conditions.

### 4.4 `PENDING_BA_DECISION`

Security/logout flow (`Profile.tsx` & `AppContext.logout()`) was **NOT** modified. Pending explicit Human BA decision on:
- Exact Vietnamese copy & UX flow (Cancel Logout vs Confirm Logout & Discard Local Drafts) for unsent-draft logout warning.
- Confirmation on whether cleanup awaits completion synchronously before clearing session user state, and whether app-restart draft restore applies automatically after force-kill without prior logout.

**Status**: `OFFLINE_APP_RESTART_LOGOUT_POLICY: PENDING_BA_DECISION`

---

## 5. Travel Business Invariants Verification Matrix

| Business Invariant (Section 5) | Source Verification Result | Evidence Reference |
| :--- | :--- | :--- |
| `NORMAL_TRAVEL` component preserved | `VERIFIED` | `TravelClaimExceptionForm.tsx:630-659`, `TravelComponentSummary.tsx:38-45` |
| `TRAVEL_INCIDENT_EXCEPTION` component preserved | `VERIFIED` | `TravelClaimExceptionForm.tsx:661-779`, `TravelComponentSummary.tsx:47-54` |
| Read-only Actual Absence Window | `VERIFIED` | `TravelClaimExceptionForm.tsx:561-587`, `evidenceValidation.ts:427-460` |
| Source / Destination Branch identity | `VERIFIED` | `TravelClaimExceptionForm.tsx:542-559`, `attendanceEvidenceAdapter.ts:1692-1707, 3067-3082` |
| Independent component claims | `VERIFIED` | `TravelComponentClaim` (`claimedTravelMinutes`, `claimedExceptionMinutes`) & `validateTravelClaim` |
| No overlapping minutes | `VERIFIED` | `claimedTravelMinutes + effectiveIncidentMinutes <= effectiveWindowMinutes` (`evidenceValidation.ts:582`) |
| Claim-or-Zero per component (`APPROVED_CLAIMED` \| `REJECTED_ZERO` \| `PENDING`) | `VERIFIED` | `TravelResolutionReadback` (`attendanceEvidence.ts:371-389`), `TicketSubmissionReadback.tsx:397-430` |
| No Manager arbitrary third minutes | `VERIFIED` | `TicketSubmissionReadback.tsx` read-only display; no arbitrary minute input/field exists |
| Destination Cost Center (`costCenterBranchId === destinationBranchId`) | `VERIFIED` | `attendanceEvidence.ts:322, 349`, `attendanceEvidenceAdapter.ts:1681, 3084`, `TravelComponentSummary.tsx:80-83` |
| Travel independence from Shift `NON_PAYABLE` | `VERIFIED` | `TicketDecisionReadback.travelEvaluatedIndependently` (`TicketSubmissionReadback.tsx:377-395`) |
| Mid-shift (`A_TO_B`) & Sandwich Dispatch (`B_TO_A`) | `VERIFIED` | `TravelSegmentDirection`, `TravelClaimExceptionForm.tsx:366-369` |
| Immutable submitted Evidence | `VERIFIED` | `ATTACHED_TO_SUBMISSION`, `lockedToTicketId` / `lockedToItemId`, `isImmutable: true` (`attendanceEvidenceAdapter.ts:3164-3240`) |
| No new `EXCEPTION` Ticket Type | `VERIFIED` | Travel uses `ticketType: "travel_return"` (`AppContext.tsx:4860`, `attendanceEvidenceAdapter.ts:3001`) |
| No fabricated Raw Actual time | `VERIFIED` | `classifySystemClosure`, `TravelClaimExceptionForm.tsx:127-131` (distinguishes `systemClosedAt` / `regularizedTime` from `rawActualTime`) |

---

## Final Declaration

- `INCIDENT_ENUM: PENDING_BA_BE_CONFIRMATION`
- `FILE_COUNT_POLICY: OPEN`
- `OFFLINE_APP_RESTART_LOGOUT_POLICY: PENDING_BA_DECISION`
- `HUMAN_BA_ACCEPTANCE: NOT GRANTED.`
