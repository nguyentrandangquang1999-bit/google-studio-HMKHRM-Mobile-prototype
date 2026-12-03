# HMK HRM — HH-780 Mobile Attendance Ticket UX Enhancement
## Functional & Regression QA Execution Report (R1.0)

- **Parent CR**: `HMK-HRM-ATT-EVIDENCE-001`
- **Primary Task**: `HH-780 / T02` (Related: `HH-764`, `T06 Travel`, `Security Ticket HH-636`, `Ad-hoc`)
- **Business Baseline**: Core FRS `v1.4.2.1`
- **Acceptance Status**: **HUMAN BA ACCEPTANCE: NOT GRANTED**

---

## 1. Build, Typecheck & Regression Summary

| Verification Gate | Command / Tool | Outcome | Actual Counts |
| :--- | :--- | :--- | :--- |
| **TypeScript Static Check (`lint`)** | `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors |
| **Production Build (`build`)** | `npm run build` (`vite build && esbuild server.ts ...`) | **PASS** | Bundle built cleanly (`dist/` + `dist/server.cjs`) |
| **Existing CR Baseline Regression Suite** | `npx tsx scripts/verify-evidence-cr.ts` | **PASS (0 FAIL)** | **180 Total**: 149 PASS, 0 FAIL, 31 NOT_RUN (interactive browser boundary), 0 BLOCKED |
| **HH-780 Mobile UX Verification Suite** | `npx tsx scripts/verify-hh780-mobile-ux.ts` | **PASS (0 FAIL)** | **59 Total**: 54 PASS, 0 FAIL, 5 NOT_RUN (env/contract boundaries) |

> **Honest Execution Boundary Disclosure**: All executable tests ran against TypeScript source, pure domain validation helpers, `MockAttendanceEvidenceApiAdapter`, and static source audits in Node.js (`tsx`). **No live Production REST API calls and no physical iOS/Android WebView camera launches were executed**, and every such boundary scenario is explicitly recorded as `NOT_RUN` below.

---

## 2. HH-780 QA Scenario Matrix (Groups A–I — 59 Scenarios)

### Group A — Q01 Time Violations (`LATE_IN`, `EARLY_OUT`, `LATE_OUT`) (5/5 PASS)
| ID | Scenario | Execution Kind | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| A01 | `LATE_IN` `REASON_ONLY` and `EVIDENCE_EXCEPTION` submission | `MOCK_ADAPTER_SIMULATION` | **PASS** | Both modes succeed with immutable snapshots (`isImmutable: true`). |
| A02 | `EARLY_OUT` explanation preserves Raw Actual read-only | `STATIC_SOURCE_AUDIT` | **PASS** | `ITEM-TV-401-EARLY` seeded; `RawActualContextCard` renders read-only deviation; zero `type="time"` inputs. |
| A03 | `LATE_OUT` OT rule `MAX(0, LateOutMinutes - LateOutThreshold)` & all-or-none policy | `DOMAIN_UNIT` | **PASS** | `(48,15)->33`, `(10,15)->0`, `(48,null)->null`, `(null,15)->null`; `ALL_OR_NONE` policy displayed. |
| A04 | Unresolved threshold never fabricated by frontend | `DOMAIN_UNIT` | **PASS** | `isThresholdResolved: false` keeps `hasThreshold: false` and `eligibleOtMinutes: null`. |
| A05 | No Employee input for Approved In/Out, Payable Minutes, or `claimedAdjustmentMinutes` | `STATIC_SOURCE_AUDIT` | **PASS** | Zero manual time or adjustment input fields across `TicketExplanationForm` and `RawActualContextCard`. |

### Group B — Q02 Ad-hoc Ticket Explanation (`Đăng ký ca bổ sung`) (5/5 PASS)
| ID | Scenario | Execution Kind | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| B01 | Existing Ad-hoc Ticket uses `"Đăng ký ca bổ sung"` without duplicate ticket creation | `STATIC_SOURCE_AUDIT` | **PASS** | `TK-ADHOC-501` uses authoritative title without duplication. |
| B02 | Ad-hoc supports Late In + Embedded Missing Out items inside parent Ad-hoc ticket | `MOCK_ADAPTER_SIMULATION` | **PASS** | Invalid category rejected (`CATEGORY_REQUIRED`); both `ITEM-ADHOC-501-LATE` and `ITEM-ADHOC-501-MISS-OUT` submit independently under `TK-ADHOC-501`. |
| B03 | `STANDARD_SHIFT_OVERLAP` `systemClosedAt` is NOT displayed as Raw Actual Out | `STATIC_SOURCE_AUDIT` | **PASS** | `rawActualOutTime: null` preserved; UI clarifies operational closure is not Raw Actual Out. |
| B04 | No standalone duplicate Missing Out ticket created for embedded Ad-hoc overlap | `STATIC_SOURCE_AUDIT` | **PASS** | `isEmbeddedMissingOut: true` & `isOperationalNonPenaltyClosure: true` reside inside `TK-ADHOC-501`. |
| B05 | No automatic `FORGOT_CHECKOUT` penalty & no auto Check-in to Standard Shift B | `STATIC_SOURCE_AUDIT` | **PASS** | Non-penalty and manual check-in invariants preserved in closure copy and state. |

### Group C — Q03 Multi-Item Submission Mode (5 PASS, 1 NOT_RUN)
| ID | Scenario | Execution Kind | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| C01 | Parent Ticket displays multiple `TicketItem`s with independent `submissionMode` | `STATIC_SOURCE_AUDIT` | **PASS** | `TicketExplanationForm` renders multi-item selector and per-item `SubmissionModeSelector`. |
| C02 | Item 1 `REASON_ONLY` + Item 2 `EVIDENCE_EXCEPTION` in same Ticket with isolated attachments | `MOCK_ADAPTER_SIMULATION` | **PASS** | Mixed-mode submission and per-item immutability enforced; attachments remain isolated per item. |
| C03 | Explicit convenience action copies mode/reason ONLY to unsubmitted items, skips immutable items, isolates attachments | `DOMAIN_UNIT` | **PASS** | `applyExplanationToUnsubmittedItems` updates mutable items only, leaves immutable items & attachments untouched. |
| C04 | Legacy single-item tickets continue working via `resolveTicketItemsForDisplay` | `DOMAIN_UNIT` | **PASS** | Single `explanationItem` resolves cleanly with full backward compatibility. |
| C05 | Multi-item readback displays per-item snapshots in `TicketSubmissionReadback` | `STATIC_SOURCE_AUDIT` | **PASS** | `TicketSubmissionReadback` renders each submitted item's immutable snapshot. |
| C06 | Production backend multi-item batch submission persistence (`CONTRACT_PENDING`) | `NOT_RUN_ENV_BOUNDARY` | **NOT_RUN** | Multi-item batch REST endpoint is `CONTRACT_PENDING`; verified locally against `MockAttendanceEvidenceApiAdapter` only. |

### Group D — Q04 Mobile Evidence Source Action Sheet (7 PASS, 1 NOT_RUN)
| ID | Scenario | Execution Kind | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| D01 | `EvidenceSourceActionSheet` provides all 4 required mobile options | `STATIC_SOURCE_AUDIT` | **PASS** | `Chụp ảnh`, `Chọn từ thư viện`, `Quay video`, `Chọn tài liệu` all present. |
| D02 | `EvidenceUploader` wires 4 dedicated platform file inputs with `accept` and `capture` | `STATIC_SOURCE_AUDIT` | **PASS** | Separate refs/inputs for camera (`capture="environment"`), gallery, video (`capture="environment"`), and document. |
| D03 | File validation accepts valid IMAGE, DOCUMENT, VIDEO `< 5 MB` | `DOMAIN_UNIT` | **PASS** | Valid `.jpg`, `.pdf`, `.docx`, `.mp4` under 5 MB pass `validateEvidenceFile`. |
| D04 | Strict `< 5 MB` enforcement rejects exact 5 MB and `> 5 MB` files | `DOMAIN_UNIT` | **PASS** | Exact `5,242,880` bytes rejected with `FILE_TOO_LARGE`. |
| D05 | MIME & extension mismatch rejected cleanly | `DOMAIN_UNIT` | **PASS** | Spoofed `fake.jpg` with `application/pdf` rejected with `MIME_EXTENSION_MISMATCH`. |
| D06 | Desktop/unsupported camera platform fallback guidance present | `STATIC_SOURCE_AUDIT` | **PASS** | `detectEvidenceSourceCapabilities`, `isDesktopFallback`, and `disabledSources` implemented. |
| D07 | Q06 Out-of-Scope guard: file count policy NOT altered | `STATIC_SOURCE_AUDIT` | **PASS** | Zero `MAX_EVIDENCE_COUNT` or `maxFiles` limits introduced. |
| D08 | Native iOS/Android physical camera & video recorder launch | `NOT_RUN_ENV_BOUNDARY` | **NOT_RUN** | Requires physical mobile browser/WebView device testing; HTML `capture="environment"` inputs verified statically. |

### Group E — Q05 Interactive Evidence Preview (6 PASS, 1 NOT_RUN)
| ID | Scenario | Execution Kind | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| E01 | Attachment preview kind classification covers IMAGE, VIDEO, PDF, DOC/DOCX | `DOMAIN_UNIT` | **PASS** | `getAttachmentPreviewKind` classifies all 4 formats accurately. |
| E02 | `EvidencePreviewModal` supports IMAGE zoom, VIDEO playback, PDF viewer, DOC/DOCX download fallback | `STATIC_SOURCE_AUDIT` | **PASS** | All 4 viewers implemented with `URL.revokeObjectURL` cleanup and zero `window.open`. |
| E03 | `AttachmentPreviewCard` clickable in both draft and submitted read-only views | `STATIC_SOURCE_AUDIT` | **PASS** | Wired to `EvidencePreviewModal` in both `EvidenceUploader` and `TicketSubmissionReadback`. |
| E04 | Authorization check blocks cross-employee, cross-ticket, expired URL, and internal storage path leakage | `DOMAIN_UNIT` | **PASS** | `evaluateAttachmentPreviewAccess` rejects `UNAUTHORIZED_OWNER`, `TICKET_SCOPE_MISMATCH`, `ACCESS_EXPIRED`, and `UNSAFE_STORAGE_PATH`. |
| E05 | Missing local blob produces clean Q09 Employee-facing message | `DOMAIN_UNIT` | **PASS** | Returns `MISSING_LOCAL_BLOB` mapped to Vietnamese recovery guidance (`EMPLOYEE_COPY.MISSING_LOCAL_BLOB_MESSAGE`). |
| E06 | Read-only submitted context strictly hides remove/retry/edit controls | `STATIC_SOURCE_AUDIT` | **PASS** | `readOnly` omits retry/remove controls in `AttachmentPreviewCard` and marks modal `"Chỉ xem"`. |
| E07 | Signed production CDN/presigned URL expiration & refresh flow | `NOT_RUN_ENV_BOUNDARY` | **NOT_RUN** | Production presigned URL refresh endpoint is `CONTRACT_PENDING`; `accessExpired` handling verified in E04. |

### Group F — Q07 Security Ticket Re-entry & HH-636 (6/6 PASS)
| ID | Scenario | Execution Kind | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| F01 | Security Ticket seeded & surfaced in both Attendance and Requests with identical Ticket ID | `STATIC_SOURCE_AUDIT` | **PASS** | `TK-SEC-601` resolves to the exact same Ticket ID from both entry points. |
| F02 | Re-entry from Attendance reuses active `PENDING` Security Ticket without duplicating | `MOCK_ADAPTER_SIMULATION` | **PASS** | Repeated `ensureSecurityTicket` returns identical `ticketId` with `isNewlyCreated: false`; Attendance checks active `PENDING` first. |
| F03 | HH-636: Security Ticket `REASON_ONLY` allowed without attachment | `MOCK_ADAPTER_SIMULATION` | **PASS** | Submitted cleanly with `attachments: []`. |
| F04 | HH-636: Security Ticket `EVIDENCE_EXCEPTION` requires category + reason + validated attachment | `DOMAIN_UNIT` | **PASS** | Missing attachment rejected with `EVIDENCE_REQUIRED`. |
| F05 | Security failure never creates a punch or bypasses security guard | `STATIC_SOURCE_AUDIT` | **PASS** | Guard never bypassed; failure routes strictly to explanation ticket. |
| F06 | Requests detail view allows opening explanation form for unexplained `PENDING` Security Ticket | `STATIC_SOURCE_AUDIT` | **PASS** | Unexplained ticket detail transitions directly into `TicketExplanationForm` with same Ticket ID. |

### Group G — Q08 Final Submission Confirmation (6/6 PASS)
| ID | Scenario | Execution Kind | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| G01 | Shared `FinalSubmissionConfirmSheet` displays Ticket Type, Shift/Date, Items, Mode, Reason, Evidence count, and exact irreversible warning | `STATIC_SOURCE_AUDIT` | **PASS** | Exact Q08 Vietnamese warning copy and `"Quay lại chỉnh sửa"` / `"Xác nhận gửi"` buttons verified. |
| G02 | `TicketExplanationForm` opens confirmation sheet before calling `onSubmit` (opening sheet != submit) | `STATIC_SOURCE_AUDIT` | **PASS** | Form validates first, opens sheet; only `"Xác nhận gửi"` executes `onSubmit`. |
| G03 | `TravelClaimExceptionForm` reuses shared `FinalSubmissionConfirmSheet` | `STATIC_SOURCE_AUDIT` | **PASS** | Shared sheet wired into Travel Claim submission flow. |
| G04 | Offline submit saves `WAITING_TO_SEND` draft without opening false final confirmation | `STATIC_SOURCE_AUDIT` | **PASS** | Offline path persists draft and returns before confirmation sheet state. |
| G05 | Double-submit prevented via disabled state & stable `idempotencyKey` preserved | `STATIC_SOURCE_AUDIT` | **PASS** | Confirm CTA locks on `isSubmitting` and reuses stable `idempotencyKey`. |
| G06 | Missing Both distinct branch-commitment checkbox preserved alongside `FinalSubmissionConfirmSheet` | `STATIC_SOURCE_AUDIT` | **PASS** | C01 branch-commitment confirmation stays distinct and required prior to final sheet. |

### Group H — Q09 Employee-Facing Content & UX Consistency (6/6 PASS)
| ID | Scenario | Execution Kind | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| H01 | Centralized `attendancePresentationLabels` maps all technical statuses to natural Vietnamese without altering technical enums | `DOMAIN_UNIT` | **PASS** | All attachment, draft, mode, category, and Manager decision enums map cleanly to Vietnamese. |
| H02 | Employee-facing UI components contain zero raw technical jargon strings | `STATIC_SOURCE_AUDIT` | **PASS** | `SERVER_VALIDATED`, `WAITING_TO_SEND`, `MOCK / QA`, `Controlled Correction (Audit)`, `MISSING_LOCAL_BLOB`, `Raw Actual`, `Claim-or-Zero` eliminated from Employee copy. |
| H03 | `formatEmployeeFriendlyMessage` sanitizes technical codes from runtime error messages | `DOMAIN_UNIT` | **PASS** | Raw error tokens translated into clean Vietnamese messages. |
| H04 | Single design language preserved (`#558BAD` / `#446E8A` / `#F0F6FA`, zero duplicate forms) | `STATIC_SOURCE_AUDIT` | **PASS** | Single shared `TicketExplanationForm` and `SubmissionModeSelector` reused across all ticket types. |
| H05 | No `TicketType = 'EXCEPTION'` literal anywhere in attendance-evidence or labels | `STATIC_SOURCE_AUDIT` | **PASS** | Zero forbidden literals found. |
| H06 | No `window.alert` or `window.open` introduced in new/modified evidence components | `STATIC_SOURCE_AUDIT` | **PASS** | Zero `window.alert` / `window.open` calls across all evidence components. |

### Group I — Cross-Module Regression & Compatibility (8 PASS, 2 NOT_RUN)
| ID | Scenario | Execution Kind | Status | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| I01 | Missing In / Missing Out / Missing Both contracts preserved | `STATIC_SOURCE_AUDIT` | **PASS** | OB-08 & C01 branching invariants preserved (also passed 180-case baseline suite). |
| I02 | Travel T06 no hardcoded `max={60}` and Cost Center = Destination Branch preserved | `STATIC_SOURCE_AUDIT` | **PASS** | Dynamic ceiling and Destination Cost Center intact. |
| I03 | Offline draft storage separation (`WAITING_TO_SEND != SUBMITTED`) preserved | `STATIC_SOURCE_AUDIT` | **PASS** | Drafts strictly separated from submitted records. |
| I04 | Manager readback data contracts (`TicketDecisionReadback`, `TravelResolutionReadback`) preserved intact | `STATIC_SOURCE_AUDIT` | **PASS** | 3-level decision & Travel resolution readback contracts untouched. |
| I05 | Manager Workspace UI visual regression (`src/components/manager/`) | `NOT_RUN_ENV_BOUNDARY` | **NOT_RUN** | `src/components/manager/` and `src/lib/managerPresentationLabels.ts` are **NOT present** in this workspace baseline; only data contracts were verified. |
| I06 | Check-In commit outcomes (`NEW_PUNCH_COMMITTED` / `SAME_SHIFT_RESUMED` / `CHECK_IN_CONFLICT`) preserved | `STATIC_SOURCE_AUDIT` | **PASS** | Check-in state machine untouched. |
| I07 | Shift Registration Cancel (`"Thu hồi yêu cầu"` / `"Đã thu hồi"`) preserved | `STATIC_SOURCE_AUDIT` | **PASS** | Shift cancel flow untouched. |
| I08 | Timesheet & Dashboard Payable projection untouched | `STATIC_SOURCE_AUDIT` | **PASS** | Timesheet and Dashboard screens unmodified. |
| I09 | Notifications deep-linking to `Requests` `ticketId` preserved | `STATIC_SOURCE_AUDIT` | **PASS** | Notification deep-linking preserved. |
| I10 | End-to-end live Production REST API & real mobile browser visual smoke test | `NOT_RUN_ENV_BOUNDARY` | **NOT_RUN** | Live backend REST APIs are `CONTRACT_PENDING`; requires staging backend & real mobile browser verification. |

---

## 3. Known Limitations & Mock vs Production Boundaries

1. **Mock Adapter vs Production Backend**: Multi-item submission (`itemId`), evidence upload validation (`SERVER_VALIDATED`), and `ensureSecurityTicket` idempotency were tested against `MockAttendanceEvidenceApiAdapter`. Production backend endpoints remain `CONTRACT_PENDING`.
2. **Physical Device Capture & Native Pickers**: HTML `<input type="file" capture="environment">` behavior on iOS Safari, Android Chrome, and native WebViews requires physical device QA (`D08`).
3. **Presigned URL Refresh**: Attachment viewer authorization and expired-URL messaging are verified in unit tests (`E04`), while live CDN/presigned URL regeneration awaits backend contract implementation (`E07`).
4. **Manager Workspace Absence**: Because `src/components/manager/` is not part of this repository baseline, Manager UI visual checks (`I05`) must be executed once combined with the Manager Workspace branch.

---

**HUMAN BA ACCEPTANCE: NOT GRANTED** — Independent Human BA review and staging end-to-end sign-off remain required.
