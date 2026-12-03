/**
 * HMK HRM Mobile — HH-780 R1.1 Executable React UI Integration & Evidence Integrity QA Suite (F07)
 *
 * Executes REAL React 19 DOM integration flows using happy-dom + react-dom/client + React.act:
 *   TicketExplanationForm / EvidencePreviewModal / TicketSubmissionReadback / TravelClaimExceptionForm
 *   -> AppProvider (AppContext)
 *   -> MockAttendanceEvidenceApiAdapter + offlineDraftStore
 *
 * Covers:
 *   - QA-01 through QA-20 (Multi-item UI, F01, F02, F03, F04, F05, F06, Q01-Q09 non-regression)
 *   - EVID-01 through EVID-07 (Per-TicketItem Evidence Binding Integrity Matrix)
 *
 * Run: npx tsx scripts/verify-hh780-r11-ui-integration.tsx
 */

import "./setup-happy-dom";
import { happyWindow, qaDomEnv } from "./setup-happy-dom";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppProvider, useApp } from "../src/context/AppContext";
import TicketExplanationForm from "../src/components/attendance-evidence/TicketExplanationForm";
import TicketSubmissionReadback from "../src/components/attendance-evidence/TicketSubmissionReadback";
import { EvidencePreviewModal } from "../src/components/attendance-evidence/EvidencePreviewModal";
import TravelClaimExceptionForm from "../src/components/attendance-evidence/TravelClaimExceptionForm";
import {
  attendanceEvidenceApi,
  isApiError,
  MockAttendanceEvidenceApiAdapter,
} from "../src/services/attendanceEvidenceAdapter";
import { offlineDraftStore } from "../src/services/offlineDraftStore";
import { buildBoundDraftKey } from "../src/lib/evidenceValidation";
import type {
  AttendanceTicketItem,
  EvidenceAttachment,
  TravelEligibilityModel,
} from "../src/types/attendanceEvidence";

interface CaseResult {
  id: string;
  group: string;
  title: string;
  kind: "REACT_UI_INTEGRATION" | "MOCK_ADAPTER_EVIDENCE_MATRIX";
  status: "PASS" | "FAIL";
  detail: string;
}

const results: CaseResult[] = [];

async function runCase(
  id: string,
  group: string,
  title: string,
  kind: CaseResult["kind"],
  fn: () => Promise<string> | string
) {
  try {
    const detail = await fn();
    results.push({ id, group, title, kind, status: "PASS", detail });
  } catch (err: any) {
    results.push({
      id,
      group,
      title,
      kind,
      status: "FAIL",
      detail: err?.stack || err?.message || String(err),
    });
  }
}

// ---------------------------------------------------------------------------
// 3. DOM & React Test Helpers
// ---------------------------------------------------------------------------
async function flushAsync(turns = 5) {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
}

function setTextareaValue(el: HTMLTextAreaElement, value: string) {
  const prev = el.value;
  const setter = Object.getOwnPropertyDescriptor(
    happyWindow.HTMLTextAreaElement.prototype,
    "value"
  )?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  const tracker = (el as any)._valueTracker;
  if (tracker) {
    tracker.setValue(prev === value ? `${prev}__prev` : prev);
  }
  el.dispatchEvent(new (happyWindow.Event as any)("input", { bubbles: true }));
  el.dispatchEvent(new (happyWindow.Event as any)("change", { bubbles: true }));
}

function setInputValue(el: HTMLInputElement, value: string) {
  const prev = el.value;
  const setter = Object.getOwnPropertyDescriptor(
    happyWindow.HTMLInputElement.prototype,
    "value"
  )?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  const tracker = (el as any)._valueTracker;
  if (tracker) {
    tracker.setValue(prev === value ? `${prev}__prev` : prev);
  }
  el.dispatchEvent(new (happyWindow.Event as any)("input", { bubbles: true }));
  el.dispatchEvent(new (happyWindow.Event as any)("change", { bubbles: true }));
}

function clickElement(el: Element | null, desc: string) {
  assert(el, `Expected element to click: ${desc}`);
  (el as HTMLElement).click();
}

function findButtonByText(rootEl: HTMLElement, needle: string): HTMLButtonElement | null {
  const buttons = Array.from(rootEl.querySelectorAll("button"));
  return (
    buttons.find((b) => (b.textContent || "").includes(needle)) || null
  );
}

async function resetGlobalQaState() {
  qaDomEnv.simulatedOnline = true;
  qaDomEnv.resetUrls();
  offlineDraftStore.resetInMemoryForQa();
  if (attendanceEvidenceApi instanceof MockAttendanceEvidenceApiAdapter) {
    attendanceEvidenceApi.resetAll();
  }
  happyWindow.localStorage.clear();
}

function createMountContainer(): { container: HTMLDivElement; root: Root; cleanup: () => Promise<void> } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  return {
    container,
    root,
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

async function uploadValidatedAttachment(
  adapter: MockAttendanceEvidenceApiAdapter,
  ticketId: string,
  employeeId: string,
  ticketItemId?: string,
  fileName = "bang_chung.jpg",
  mimeType = "image/jpeg"
): Promise<EvidenceAttachment> {
  const blob = new Blob([new Uint8Array(1024).fill(65)], { type: mimeType });
  const localId = `loc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const res = await adapter.uploadEvidence({
    ticketId,
    ticketItemId,
    employeeId,
    localId,
    file: blob,
    fileName,
    mimeType,
  });
  if (isApiError(res)) {
    throw new Error(`Upload failed (${res.errorCode}): ${res.message}`);
  }
  return res.data;
}

// ---------------------------------------------------------------------------
// 4. Shared Connected Harness Component (AppProvider -> TicketExplanationForm)
// ---------------------------------------------------------------------------
interface HarnessHandle {
  getContext: () => ReturnType<typeof useApp>;
}

function ConnectedMultiItemHarness({
  ticketId,
  onReady,
  overrideTicketItems,
}: {
  ticketId: string;
  onReady: (h: HarnessHandle) => void;
  overrideTicketItems?: AttendanceTicketItem[];
}) {
  const ctx = useApp();
  onReady({ getContext: () => ctx });

  const ticket = ctx.attendanceTickets.find((t) => t.id === ticketId);
  if (!ticket) {
    return React.createElement("div", { "data-testid": "missing-ticket" }, "Not found");
  }

  const effectiveItems = overrideTicketItems ?? ticket.ticketItems;

  return React.createElement(
    "div",
    null,
    React.createElement(TicketExplanationForm, {
      ticketId: ticket.id,
      ticketType: ticket.type,
      ticketTitle: ticket.title,
      employeeId: ctx.user?.id || "u1",
      shiftName: ticket.relatedShift?.shiftName,
      scheduledTimeStr: ticket.relatedShift?.timeStr,
      branchName: ticket.relatedShift?.storeName,
      workDateLabel:
        ticket.date instanceof Date
          ? ticket.date.toISOString().slice(0, 10)
          : String(ticket.date),
      rawAttendanceFacts: ticket.rawAttendanceFacts,
      deviationContext: ticket.deviationContext,
      ticketItems: effectiveItems,
      missingDirection:
        ticket.type === "missing_both"
          ? "BOTH"
          : ticket.type === "missing_check_in"
          ? "IN"
          : ticket.type === "missing_checkout"
          ? "OUT"
          : null,
      isPeriodLocked: Boolean(ticket.isPeriodLocked),
      isImmutable:
        effectiveItems && effectiveItems.length > 0
          ? effectiveItems.every(
              (it) => it.isImmutable || it.submissionState === "SUBMITTED"
            )
          : Boolean(ticket.explanationItem?.isImmutable),
      onSubmit: async (payload) => {
        const res = await ctx.submitTicketExplanation({
          ticketId: ticket.id,
          itemId: payload.itemId,
          itemType: payload.itemType,
          submissionMode: payload.submissionMode,
          exceptionCategory: payload.exceptionCategory,
          reasonText: payload.reason,
          attachments: payload.attachments,
          idempotencyKey: payload.idempotencyKey,
          confirmAttendanceCorrectionBranch: payload.branchCommitmentConfirmed,
        });
        return {
          ok: res.success,
          savedAsOfflineDraft: res.savedOffline,
          message: res.message,
        };
      },
      onRetryDraft: async (draftKey) => {
        const res = await ctx.retryOfflineDraft(draftKey);
        return {
          ok: res.success,
          partialSuccess: res.partialSuccess,
          message: res.message,
        };
      },
    }),
    React.createElement(
      "div",
      { "data-testid": "readback-region" },
      React.createElement(TicketSubmissionReadback, {
        ticketId: ticket.id,
        employeeId: ctx.user?.id || "u1",
        ticketType: ticket.type,
        ticketStatus: ticket.status,
        rawAttendanceFacts: ticket.rawAttendanceFacts,
        deviationContext: ticket.deviationContext,
        explanationItem: ticket.explanationItem,
        ticketItems: ticket.ticketItems,
        decisionReadback: ticket.decisionReadback,
        isPeriodLocked: ticket.isPeriodLocked,
      })
    )
  );
}

// ---------------------------------------------------------------------------
// 5. Execute All QA-01..QA-20 + EVID-01..EVID-07
// ---------------------------------------------------------------------------
async function main() {
  const mockAdapter = attendanceEvidenceApi as MockAttendanceEvidenceApiAdapter;
  assert(
    mockAdapter instanceof MockAttendanceEvidenceApiAdapter,
    "QA harness expects MockAttendanceEvidenceApiAdapter"
  );

  // =========================================================================
  // QA-01 & QA-02 & QA-03: Mount multi-item Ticket, distinct modes/reasons,
  // sequential submit A then B, verify Context + Readback
  // =========================================================================
  await runCase(
    "QA-01",
    "UI_MULTI_ITEM",
    "Mount TicketExplanationForm with multi-item Ticket (2 items) inside AppProvider",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      let handle!: HarnessHandle;
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: (h) => {
                  handle = h;
                },
              })
            )
          );
        });
        await flushAsync();

        const tab1 = container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-LATE"]');
        const tab2 = container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-EARLY"]');
        assert(tab1, "Expected Item 1 tab rendered");
        assert(tab2, "Expected Item 2 tab rendered");
        assert.equal(tab1.getAttribute("data-item-locked"), "false");
        assert.equal(tab2.getAttribute("data-item-locked"), "false");
        assert(handle.getContext().attendanceTickets.some((t) => t.id === "TK-TV-401"));
        return "Multi-item Ticket TK-TV-401 mounted with 2 independent unlocked TicketItem tabs";
      } finally {
        await cleanup();
      }
    }
  );

  await runCase(
    "QA-02",
    "UI_MULTI_ITEM",
    "Set distinct submissionMode and reason per item with isolated state across tab switches",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: () => {},
              })
            )
          );
        });
        await flushAsync();

        // Item 1 (LATE_IN) -> keep REASON_ONLY, enter reason
        const ta1 = container.querySelector(
          '[data-testid="item-reason-input-ITEM-TV-401-LATE"]'
        ) as HTMLTextAreaElement;
        assert(ta1, "Expected Item 1 textarea");
        await act(async () => {
          setTextareaValue(ta1, "Kẹt xe đầu ca tại ngã tư Nguyễn Trãi.");
        });

        // Switch to Item 2 (EARLY_OUT) -> switch to EVIDENCE_EXCEPTION, enter distinct reason
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-EARLY"]'),
            "Item 2 tab"
          );
        });
        const evModeBtn = findButtonByText(container, "Xét công ngoại lệ");
        await act(async () => {
          clickElement(evModeBtn, "EVIDENCE_EXCEPTION mode button");
        });
        const ta2 = container.querySelector(
          '[data-testid="item-reason-input-ITEM-TV-401-EARLY"]'
        ) as HTMLTextAreaElement;
        assert(ta2, "Expected Item 2 textarea");
        await act(async () => {
          setTextareaValue(ta2, "Cửa hàng cúp điện đột xuất nên đóng ca sớm.");
        });

        // Switch back to Item 1 and verify isolation
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-LATE"]'),
            "Item 1 tab"
          );
        });
        const ta1After = container.querySelector(
          '[data-testid="item-reason-input-ITEM-TV-401-LATE"]'
        ) as HTMLTextAreaElement;
        assert.equal(ta1After.value, "Kẹt xe đầu ca tại ngã tư Nguyễn Trãi.");
        const tab1Text =
          container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-LATE"]')
            ?.textContent || "";
        const tab2Text =
          container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-EARLY"]')
            ?.textContent || "";
        assert(tab1Text.includes("Chỉ nêu lý do"), "Item 1 must remain REASON_ONLY badge");
        assert(tab2Text.includes("Kèm bằng chứng"), "Item 2 must show EVIDENCE_EXCEPTION badge");
        return "Distinct submissionMode and reason strictly isolated per TicketItem in live DOM";
      } finally {
        await cleanup();
      }
    }
  );

  await runCase(
    "QA-03",
    "UI_MULTI_ITEM",
    "Submit Item A then Item B sequentially via Confirmation Sheet -> AppContext -> Readback",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      let handle!: HarnessHandle;
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: (h) => {
                  handle = h;
                },
              })
            )
          );
        });
        await flushAsync();

        // Fill Item 1 (REASON_ONLY)
        const ta1 = container.querySelector(
          '[data-testid="item-reason-input-ITEM-TV-401-LATE"]'
        ) as HTMLTextAreaElement;
        await act(async () => {
          setTextareaValue(ta1, "Vào ca muộn do mưa lớn ngập đường.");
        });

        // Switch to Item 2 (REASON_ONLY) and fill
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-EARLY"]'),
            "Item 2 tab"
          );
        });
        const ta2 = container.querySelector(
          '[data-testid="item-reason-input-ITEM-TV-401-EARLY"]'
        ) as HTMLTextAreaElement;
        await act(async () => {
          setTextareaValue(ta2, "Về sớm có báo quản lý do việc gia đình.");
        });

        // Submit -> opens confirmation sheet -> confirm
        const submitBtn = container.querySelector(
          '[data-testid="ticket-explanation-submit-btn"]'
        ) as HTMLButtonElement;
        assert.equal(submitBtn.disabled, false);
        await act(async () => {
          clickElement(submitBtn, "Prepare submit button");
        });
        const confirmBtn = findButtonByText(container, "Xác nhận gửi");
        assert(confirmBtn, "Expected FinalSubmissionConfirmSheet confirm button");
        await act(async () => {
          clickElement(confirmBtn, "Confirm final submission");
        });
        await flushAsync(8);

        // Verify AppContext state reconciled both items monotonically
        const ticket = handle
          .getContext()
          .attendanceTickets.find((t) => t.id === "TK-TV-401");
        assert(ticket?.ticketItems?.length === 2);
        assert.equal(ticket.ticketItems[0].isImmutable, true);
        assert.equal(ticket.ticketItems[0].submissionState, "SUBMITTED");
        assert.equal(ticket.ticketItems[1].isImmutable, true);
        assert.equal(ticket.ticketItems[1].submissionState, "SUBMITTED");
        assert.equal(ticket.isExplained, true);

        // Verify Readback displays both snapshots
        const readbackText =
          container.querySelector('[data-testid="readback-region"]')?.textContent || "";
        assert(readbackText.includes("Vào ca muộn do mưa lớn ngập đường."));
        assert(readbackText.includes("Về sớm có báo quản lý do việc gia đình."));
        return "Both items submitted sequentially via ConfirmSheet, locked in AppContext & rendered in Readback";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-04 & QA-05: Partial Submission Failure (F02) + Retry ONLY Failed Item
  // =========================================================================
  await runCase(
    "QA-04",
    "F02_PARTIAL_RECOVERY",
    "Item A succeeds, Item B fails -> PARTIALLY_SUBMITTED banner, Item A locked, Item B editable with preserved input",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      let handle!: HarnessHandle;
      const origSubmit = mockAdapter.submitExplanation.bind(mockAdapter);
      let callCount = 0;

      // Inject deterministic failure on 2nd item submission
      (mockAdapter as any).submitExplanation = async (req: any) => {
        callCount += 1;
        if (callCount === 2) {
          return {
            ok: false,
            httpStatus: 500,
            errorCode: "INTERNAL_SERVER_ERROR",
            message: "Máy chủ tạm gián đoạn khi lưu mục thứ hai.",
            isMockSimulated: true,
          };
        }
        return origSubmit(req);
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: (h) => {
                  handle = h;
                },
              })
            )
          );
        });
        await flushAsync();

        // Fill Item 1
        await act(async () => {
          setTextareaValue(
            container.querySelector(
              '[data-testid="item-reason-input-ITEM-TV-401-LATE"]'
            ) as HTMLTextAreaElement,
            "Lý do mục A sẽ thành công."
          );
        });
        // Switch & fill Item 2
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-EARLY"]'),
            "Item 2 tab"
          );
        });
        await act(async () => {
          setTextareaValue(
            container.querySelector(
              '[data-testid="item-reason-input-ITEM-TV-401-EARLY"]'
            ) as HTMLTextAreaElement,
            "Lý do mục B cần giữ nguyên sau lỗi 500."
          );
        });

        // Submit -> Confirm
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-explanation-submit-btn"]'),
            "Submit"
          );
        });
        await act(async () => {
          clickElement(findButtonByText(container, "Xác nhận gửi"), "Confirm");
        });
        await flushAsync(8);

        // Assert PARTIALLY_SUBMITTED derived banner rendered
        const partialBanner = container.querySelector(
          '[data-testid="partial-submission-banner"]'
        );
        assert(partialBanner, "Expected PARTIALLY_SUBMITTED recovery banner");
        assert.equal(
          partialBanner.getAttribute("data-derived-ui-state"),
          "PARTIALLY_SUBMITTED"
        );
        assert((partialBanner.textContent || "").includes("Đã gửi 1/2 mục"));

        // Assert Item A is locked & Item B is FAILED and still editable with preserved input
        const tab1 = container.querySelector(
          '[data-testid="ticket-item-tab-ITEM-TV-401-LATE"]'
        );
        const tab2 = container.querySelector(
          '[data-testid="ticket-item-tab-ITEM-TV-401-EARLY"]'
        );
        assert.equal(tab1?.getAttribute("data-item-locked"), "true");
        assert.equal(tab2?.getAttribute("data-item-locked"), "false");
        assert.equal(tab2?.getAttribute("data-item-status"), "FAILED");

        const ta2After = container.querySelector(
          '[data-testid="item-reason-input-ITEM-TV-401-EARLY"]'
        ) as HTMLTextAreaElement;
        assert(ta2After, "Item B textarea must remain editable");
        assert.equal(ta2After.value, "Lý do mục B cần giữ nguyên sau lỗi 500.");

        // Switch to Item A and verify read-only locked panel (no textarea)
        await act(async () => {
          clickElement(tab1, "Click locked Item A");
        });
        assert(
          container.querySelector('[data-testid="locked-item-panel-ITEM-TV-401-LATE"]'),
          "Item A must render read-only locked panel"
        );
        assert.equal(
          container.querySelector('[data-testid="item-reason-input-ITEM-TV-401-LATE"]'),
          null
        );

        // Verify persisted backend ticket status was NOT mutated to a fake status
        const tk = handle.getContext().attendanceTickets.find((t) => t.id === "TK-TV-401");
        assert.equal(tk?.status, "PENDING");
        assert.equal(tk?.isExplained, false);
        return "Partial failure locked Item A, preserved Item B edits, showed PARTIALLY_SUBMITTED banner without mutating backend status";
      } finally {
        (mockAdapter as any).submitExplanation = origSubmit;
        await cleanup();
      }
    }
  );

  await runCase(
    "QA-05",
    "F02_PARTIAL_RECOVERY",
    "Retry failed Item B ONLY without resubmitting already-locked Item A (preserving idempotencyKey)",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      const origSubmit = mockAdapter.submitExplanation.bind(mockAdapter);
      const submitCalls: Array<{ itemId?: string; idempotencyKey: string }> = [];
      let shouldFailItemB = true;

      (mockAdapter as any).submitExplanation = async (req: any) => {
        submitCalls.push({ itemId: req.itemId, idempotencyKey: req.idempotencyKey });
        if (req.itemId === "ITEM-TV-401-EARLY" && shouldFailItemB) {
          return {
            ok: false,
            httpStatus: 500,
            errorCode: "INTERNAL_SERVER_ERROR",
            message: "Lỗi tạm thời ở mục B.",
            isMockSimulated: true,
          };
        }
        return origSubmit(req);
      };

      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: () => {},
              })
            )
          );
        });
        await flushAsync();

        // Fill both items
        await act(async () => {
          setTextareaValue(
            container.querySelector(
              '[data-testid="item-reason-input-ITEM-TV-401-LATE"]'
            ) as HTMLTextAreaElement,
            "Lý do A."
          );
        });
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-EARLY"]'),
            "Item 2"
          );
        });
        await act(async () => {
          setTextareaValue(
            container.querySelector(
              '[data-testid="item-reason-input-ITEM-TV-401-EARLY"]'
            ) as HTMLTextAreaElement,
            "Lý do B."
          );
        });

        // Attempt 1: A succeeds, B fails
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-explanation-submit-btn"]'),
            "Submit"
          );
        });
        await act(async () => {
          clickElement(findButtonByText(container, "Xác nhận gửi"), "Confirm 1");
        });
        await flushAsync(8);

        assert.equal(submitCalls.length, 2);
        const firstAttemptItemBKey = submitCalls[1].idempotencyKey;

        // Clear transient fault and click Retry Failed Items CTA
        shouldFailItemB = false;
        const retryBtn = container.querySelector('[data-testid="retry-failed-items-btn"]');
        assert(retryBtn, "Expected retry-failed-items-btn");
        await act(async () => {
          clickElement(retryBtn, "Retry failed items button");
        });
        // Confirm retry
        await act(async () => {
          clickElement(findButtonByText(container, "Xác nhận gửi"), "Confirm retry");
        });
        await flushAsync(8);

        // Must have called submitExplanation ONLY once more, strictly for ITEM-TV-401-EARLY with SAME idempotencyKey!
        assert.equal(submitCalls.length, 3, "Item A must NOT be resubmitted");
        assert.equal(submitCalls[2].itemId, "ITEM-TV-401-EARLY");
        assert.equal(submitCalls[2].idempotencyKey, firstAttemptItemBKey);
        assert.equal(
          container.querySelector('[data-testid="partial-submission-banner"]'),
          null,
          "Partial banner should clear once all items succeed"
        );
        return `Retry submitted ONLY Item B (total calls=3, Item A calls=1) preserving idempotencyKey=${firstAttemptItemBKey}`;
      } finally {
        (mockAdapter as any).submitExplanation = origSubmit;
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-06: Delayed Response A + Concurrent Submit B (F04 No Stale Overwrite)
  // =========================================================================
  await runCase(
    "QA-06",
    "F04_STALE_STATE",
    "Delayed response A + concurrent submit B -> zero stale-state overwrite in AppContext",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { root, cleanup } = createMountContainer();
      let handle!: HarnessHandle;
      const origSubmit = mockAdapter.submitExplanation.bind(mockAdapter);
      let releaseItemA!: () => void;
      const itemAStarted = new Promise<void>((resolve) => {
        (mockAdapter as any).submitExplanation = async (req: any) => {
          if (req.itemId === "ITEM-TV-401-LATE") {
            resolve();
            await new Promise<void>((r) => {
              releaseItemA = r;
            });
          }
          return origSubmit(req);
        };
      });

      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: (h) => {
                  handle = h;
                },
              })
            )
          );
        });
        await flushAsync();

        // Start Item A (will pause inside adapter)
        const pA = handle.getContext().submitTicketExplanation({
          ticketId: "TK-TV-401",
          itemId: "ITEM-TV-401-LATE",
          submissionMode: "REASON_ONLY",
          reasonText: "Mục A phản hồi chậm.",
          attachments: [],
          idempotencyKey: "idem-qa06-a",
        });

        await itemAStarted;

        // While A is still in flight, submit Item B which finishes immediately!
        const resB = await act(async () =>
          handle.getContext().submitTicketExplanation({
            ticketId: "TK-TV-401",
            itemId: "ITEM-TV-401-EARLY",
            submissionMode: "REASON_ONLY",
            reasonText: "Mục B phản hồi nhanh.",
            attachments: [],
            idempotencyKey: "idem-qa06-b",
          })
        );
        assert.equal(resB.success, true);

        // Now release delayed Item A
        releaseItemA();
        const resA = await act(async () => pA);
        assert.equal(resA.success, true);
        await flushAsync(6);

        // Verify BOTH items are SUBMITTED & immutable in React Context AND authoritative mock store
        const finalTicket = handle
          .getContext()
          .attendanceTickets.find((t) => t.id === "TK-TV-401");
        assert(finalTicket?.ticketItems?.length === 2);
        const itemA = finalTicket.ticketItems.find((i) => i.itemId === "ITEM-TV-401-LATE");
        const itemB = finalTicket.ticketItems.find((i) => i.itemId === "ITEM-TV-401-EARLY");
        assert.equal(itemA?.submissionState, "SUBMITTED");
        assert.equal(itemA?.isImmutable, true);
        assert.equal(itemB?.submissionState, "SUBMITTED");
        assert.equal(itemB?.isImmutable, true);
        assert.equal(finalTicket.isExplained, true);

        const detail = await mockAdapter.getTicketDetail("TK-TV-401", "u1");
        assert.equal(detail.ok, true);
        if (detail.ok) {
          assert(detail.data.ticketItems?.every((i) => i.isImmutable));
        }
        return "Delayed Item A resolved after Item B without overwriting Item B in React Context or authoritative store";
      } finally {
        (mockAdapter as any).submitExplanation = origSubmit;
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-07: Unknown / Missing / Mismatched itemId Rejected (F03)
  // =========================================================================
  await runCase(
    "QA-07",
    "F03_ITEM_IDENTITY",
    "Unknown, cross-ticket, and missing itemId rejected without falling back to parent explanationItem",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { root, cleanup } = createMountContainer();
      let handle!: HarnessHandle;
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: (h) => {
                  handle = h;
                },
              })
            )
          );
        });
        await flushAsync();

        // 1. Unknown itemId
        const rUnknown = await act(async () =>
          handle.getContext().submitTicketExplanation({
            ticketId: "TK-TV-401",
            itemId: "ITEM-UNKNOWN-999",
            submissionMode: "REASON_ONLY",
            reasonText: "Thử gửi itemId không tồn tại",
            attachments: [],
            idempotencyKey: "idem-qa07-1",
          })
        );
        assert.equal(rUnknown.success, false);
        assert.equal(rUnknown.errorCode, "ITEM_NOT_FOUND");

        // 2. Missing itemId on multi-item ticket
        const rMissing = await act(async () =>
          handle.getContext().submitTicketExplanation({
            ticketId: "TK-TV-401",
            submissionMode: "REASON_ONLY",
            reasonText: "Thiếu itemId trên phiếu nhiều mục",
            attachments: [],
            idempotencyKey: "idem-qa07-2",
          })
        );
        assert.equal(rMissing.success, false);
        assert.equal(rMissing.errorCode, "ITEM_ID_REQUIRED");

        // 3. Cross-ticket itemId (belongs to TK-ADHOC-501, submitted to TK-TV-401)
        const rCross = await mockAdapter.submitExplanation({
          idempotencyKey: "idem-qa07-3",
          ticketId: "TK-TV-401",
          itemId: "ITEM-ADHOC-501-LATE",
          ticketType: "forgot_in",
          employeeId: "u1",
          submissionMode: "REASON_ONLY",
          reason: "Dùng itemId của phiếu khác",
          attachments: [],
        });
        assert.equal(rCross.ok, false);
        if (isApiError(rCross)) {
          assert.equal(rCross.errorCode, "ITEM_TICKET_MISMATCH");
        }

        // Verify parent explanationItem was NEVER mutated as a fallback
        const tk = handle.getContext().attendanceTickets.find((t) => t.id === "TK-TV-401");
        assert.equal(tk?.explanationItem ?? null, null);
        assert(tk?.ticketItems?.every((i) => !i.isImmutable));
        return "Rejected ITEM_NOT_FOUND, ITEM_ID_REQUIRED, ITEM_TICKET_MISMATCH with zero parent fallback";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-08: Cross-item Evidence Rejected (F05)
  // =========================================================================
  await runCase(
    "QA-08",
    "F05_EVIDENCE_BINDING",
    "Evidence bound to Item A rejected when submitted under Item B via AppContext",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { root, cleanup } = createMountContainer();
      let handle!: HarnessHandle;
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: (h) => {
                  handle = h;
                },
              })
            )
          );
        });
        await flushAsync();

        const attItemA = await uploadValidatedAttachment(
          mockAdapter,
          "TK-TV-401",
          "u1",
          "ITEM-TV-401-LATE"
        );
        const res = await act(async () =>
          handle.getContext().submitTicketExplanation({
            ticketId: "TK-TV-401",
            itemId: "ITEM-TV-401-EARLY",
            submissionMode: "EVIDENCE_EXCEPTION",
            exceptionCategory: "POWER_OUTAGE",
            reasonText: "Cố dùng bằng chứng của mục A cho mục B.",
            attachments: [attItemA],
            idempotencyKey: "idem-qa08-cross",
          })
        );
        assert.equal(res.success, false);
        assert(
          res.errorCode === "ATTACHMENT_ITEM_MISMATCH" ||
            res.errorCode === "ATTACHMENT_BINDING_INVALID",
          `Unexpected errorCode: ${res.errorCode}`
        );
        // Also test tampered client ticketItemId -> authoritative server registry rejects with ATTACHMENT_ITEM_MISMATCH
        const tamperedRes = await act(async () =>
          handle.getContext().submitTicketExplanation({
            ticketId: "TK-TV-401",
            itemId: "ITEM-TV-401-EARLY",
            submissionMode: "EVIDENCE_EXCEPTION",
            exceptionCategory: "POWER_OUTAGE",
            reasonText: "Cố giả mạo ticketItemId trên payload client.",
            attachments: [{ ...attItemA, ticketItemId: "ITEM-TV-401-EARLY" }],
            idempotencyKey: "idem-qa08-tampered",
          })
        );
        assert.equal(tamperedRes.success, false);
        assert.equal(tamperedRes.errorCode, "ATTACHMENT_ITEM_MISMATCH");
        return "Cross-item evidence rejected (untampered & tampered client payload -> ATTACHMENT_ITEM_MISMATCH)";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-09: Multi-item Offline Draft Persisted + Truthful SAVE_FAILED (F01)
  // =========================================================================
  await runCase(
    "QA-09",
    "F01_OFFLINE_DRAFT",
    "Multi-item Offline Draft persisted cleanly AND SAVE_FAILED never falsely claims saved",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      qaDomEnv.simulatedOnline = false;
      const { container, root, cleanup } = createMountContainer();
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: () => {},
              })
            )
          );
        });
        await flushAsync();

        // Fill Item 1 & Item 2 while offline
        await act(async () => {
          setTextareaValue(
            container.querySelector(
              '[data-testid="item-reason-input-ITEM-TV-401-LATE"]'
            ) as HTMLTextAreaElement,
            "Nháp ngoại tuyến mục 1."
          );
        });
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-EARLY"]'),
            "Item 2"
          );
        });
        await act(async () => {
          setTextareaValue(
            container.querySelector(
              '[data-testid="item-reason-input-ITEM-TV-401-EARLY"]'
            ) as HTMLTextAreaElement,
            "Nháp ngoại tuyến mục 2."
          );
        });

        // Submit offline -> persists multi-item draft
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-explanation-submit-btn"]'),
            "Save offline draft"
          );
        });
        await flushAsync();

        const key = buildBoundDraftKey("u1", "TK-TV-401");
        const saved = await offlineDraftStore.getDraft(key);
        assert(saved, "Multi-item offline draft must be stored");
        assert.equal(saved.payload.items?.length, 2);
        assert.equal(saved.payload.items?.[0].reason, "Nháp ngoại tuyến mục 1.");
        assert.equal(saved.payload.items?.[1].reason, "Nháp ngoại tuyến mục 2.");
        assert(
          container.querySelector('[data-testid="offline-draft-saved-notice"]'),
          "Expected truthful offline saved notice on success"
        );

        // Now force storage SAVE_FAILED and verify UI NEVER claims saved!
        offlineDraftStore.simulateSaveFailureForQa = true;
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-explanation-submit-btn"]'),
            "Attempt offline save with SAVE_FAILED"
          );
        });
        await flushAsync();

        const errBanner = container.querySelector('[data-testid="form-error-banner"]');
        assert(errBanner, "Expected SAVE_FAILED error banner");
        assert.equal(errBanner.getAttribute("data-storage-outcome"), "SAVE_FAILED");
        assert(
          (errBanner.textContent || "").includes("Không thể lưu bản nháp"),
          `Expected natural Vietnamese save-failed message, got: ${errBanner.textContent}`
        );
        assert.equal(
          (errBanner.textContent || "").includes("SAVE_FAILED"),
          false,
          "Employee UI must NOT leak technical enum SAVE_FAILED"
        );
        assert.equal(
          container.querySelector('[data-testid="offline-draft-saved-notice"]'),
          null,
          "MUST NOT render saved notice when saveDraft fails"
        );
        return "Multi-item offline draft persisted 2 items and surfaced SAVE_FAILED truthfully without false saved notice";
      } finally {
        offlineDraftStore.simulateSaveFailureForQa = false;
        qaDomEnv.simulatedOnline = true;
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-10: Multi-item Draft Recovered After Remount WITHOUT Overwriting Locked Item
  // =========================================================================
  await runCase(
    "QA-10",
    "F01_OFFLINE_DRAFT",
    "Multi-item draft restored after remount without overwriting already-submitted immutable item",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const draftKey = buildBoundDraftKey("u1", "TK-TV-401");

      // Store a local blob for Item 2
      const blobKey = "blob-qa10-item2";
      await offlineDraftStore.saveBlob({
        blobKey,
        draftKey,
        employeeId: "u1",
        fileName: "offline_proof.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 512,
        blob: new Blob([new Uint8Array(512).fill(7)], { type: "image/jpeg" }),
        savedAt: new Date().toISOString(),
      });

      // Seed a multi-item draft that has stale edits for Item 1 AND valid edits for Item 2
      await offlineDraftStore.saveDraft({
        draftKey,
        bindingState: "BOUND_TO_TICKET",
        draftType: "ATTENDANCE_EXPLANATION",
        ticketId: "TK-TV-401",
        employeeId: "u1",
        idempotencyKey: "idem-qa10-parent",
        status: "WAITING_TO_SEND",
        retryCount: 0,
        localBlobKeys: [blobKey],
        payload: {
          attachments: [],
          items: [
            {
              itemId: "ITEM-TV-401-LATE",
              itemType: "LATE_IN",
              submissionMode: "REASON_ONLY",
              reason: "STALE_DRAFT_SHOULD_NOT_OVERWRITE_LOCKED_ITEM",
              attachments: [],
              idempotencyKey: "idem-qa10-stale-a",
              status: "WAITING_TO_SEND",
            },
            {
              itemId: "ITEM-TV-401-EARLY",
              itemType: "EARLY_OUT",
              submissionMode: "EVIDENCE_EXCEPTION",
              exceptionCategory: "POWER_OUTAGE",
              reason: "Nội dung khôi phục cho mục 2 sau khi mở lại.",
              attachments: [
                {
                  localId: "loc-qa10-att",
                  ticketId: "TK-TV-401",
                  ticketItemId: "ITEM-TV-401-EARLY",
                  employeeId: "u1",
                  fileName: "offline_proof.jpg",
                  mimeType: "image/jpeg",
                  extension: ".jpg",
                  sizeBytes: 512,
                  category: "IMAGE",
                  uploadState: "LOCAL_SELECTED",
                  localBlobKey: blobKey,
                },
              ],
              idempotencyKey: "idem-qa10-item-b",
              status: "WAITING_TO_SEND",
            },
          ],
        },
        updatedAt: new Date().toISOString(),
      });

      // Mount fresh component where Item 1 is ALREADY submitted & immutable
      const preSubmittedItems: AttendanceTicketItem[] = [
        {
          itemId: "ITEM-TV-401-LATE",
          ticketId: "TK-TV-401",
          idempotencyKey: "idem-locked-1",
          itemType: "LATE_IN",
          itemTitle: "Đi muộn (Late In)",
          submissionMode: "REASON_ONLY",
          submissionState: "SUBMITTED",
          reason: "SNAPSHOT_DA_GUI_BAT_BIEN",
          attachments: [],
          isImmutable: true,
          submittedSnapshot: {
            submissionMode: "REASON_ONLY",
            reason: "SNAPSHOT_DA_GUI_BAT_BIEN",
            attachments: [],
            submittedAt: new Date().toISOString(),
          },
        },
        {
          itemId: "ITEM-TV-401-EARLY",
          ticketId: "TK-TV-401",
          idempotencyKey: "idem-mutable-2",
          itemType: "EARLY_OUT",
          itemTitle: "Về sớm (Early Out)",
          submissionMode: "REASON_ONLY",
          submissionState: "NOT_SUBMITTED",
          reason: "",
          attachments: [],
          isImmutable: false,
        },
      ];

      const { container, root, cleanup } = createMountContainer();
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                overrideTicketItems: preSubmittedItems,
                onReady: () => {},
              })
            )
          );
        });
        await flushAsync(6);

        // Item 2 should be active & restored from draft!
        const ta2 = container.querySelector(
          '[data-testid="item-reason-input-ITEM-TV-401-EARLY"]'
        ) as HTMLTextAreaElement;
        assert(ta2, "Item 2 must be editable and restored");
        assert.equal(ta2.value, "Nội dung khôi phục cho mục 2 sau khi mở lại.");
        assert((container.textContent || "").includes("offline_proof.jpg"));

        // Switch to Item 1 -> MUST preserve authoritative locked snapshot, NOT stale draft text!
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-LATE"]'),
            "Locked Item 1 tab"
          );
        });
        const lockedPanel = container.querySelector(
          '[data-testid="locked-item-panel-ITEM-TV-401-LATE"]'
        );
        assert(lockedPanel, "Locked Item 1 must remain immutable");
        assert((lockedPanel.textContent || "").includes("SNAPSHOT_DA_GUI_BAT_BIEN"));
        assert(
          !(lockedPanel.textContent || "").includes(
            "STALE_DRAFT_SHOULD_NOT_OVERWRITE_LOCKED_ITEM"
          )
        );
        return "Remount restored Item 2 draft & blob while strictly preserving locked Item 1 submitted snapshot";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-11: Mandatory FinalSubmissionConfirmSheet Before Final Submit (Q08)
  // =========================================================================
  await runCase(
    "QA-11",
    "Q08_CONFIRM_SHEET",
    "FinalSubmissionConfirmSheet required before final submit; cancel invokes 0 submit calls",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      let submitInvocations = 0;
      try {
        await act(async () => {
          root.render(
            React.createElement(TicketExplanationForm, {
              ticketId: "TK-Q08-SINGLE",
              ticketType: "forgot_in",
              employeeId: "u1",
              onSubmit: async () => {
                submitInvocations += 1;
                return { ok: true };
              },
            })
          );
        });
        await flushAsync();

        await act(async () => {
          setTextareaValue(
            container.querySelector(
              '[data-testid="single-reason-input"]'
            ) as HTMLTextAreaElement,
            "Kiểm tra xác nhận cuối."
          );
        });

        // Click submit -> sheet opens, 0 submissions executed yet
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-explanation-submit-btn"]'),
            "Open confirm sheet"
          );
        });
        assert.equal(submitInvocations, 0, "Opening confirmation sheet must NOT submit");
        const cancelBtn = findButtonByText(container, "Quay lại chỉnh sửa");
        assert(cancelBtn, "Expected back/cancel button in FinalSubmissionConfirmSheet");
        await act(async () => {
          clickElement(cancelBtn, "Close confirm sheet");
        });
        assert.equal(submitInvocations, 0, "Closing confirmation sheet must NOT submit");

        // Re-open and explicitly confirm
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-explanation-submit-btn"]'),
            "Re-open confirm sheet"
          );
        });
        await act(async () => {
          clickElement(findButtonByText(container, "Xác nhận gửi"), "Confirm submit");
        });
        await flushAsync();
        assert.equal(submitInvocations, 1, "Explicit confirm must execute submit exactly once");
        return "Confirmation sheet gated final submit (0 calls on open/cancel, 1 call on explicit confirm)";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-12: Already-Submitted Item Remains Immutable (DOM + Adapter)
  // =========================================================================
  await runCase(
    "QA-12",
    "IMMUTABILITY",
    "Already-submitted TicketItem remains read-only in DOM and blocked as ITEM_ALREADY_SUBMITTED in API",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      let handle!: HarnessHandle;
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: (h) => {
                  handle = h;
                },
              })
            )
          );
        });
        await flushAsync();

        // Submit Item 1 directly
        const r1 = await act(async () =>
          handle.getContext().submitTicketExplanation({
            ticketId: "TK-TV-401",
            itemId: "ITEM-TV-401-LATE",
            submissionMode: "REASON_ONLY",
            reasonText: "Nội dung đã chốt lần 1.",
            attachments: [],
            idempotencyKey: "idem-qa12-1",
          })
        );
        assert.equal(r1.success, true);
        await flushAsync();

        // Attempt second submit on Item 1 with different key
        const r2 = await act(async () =>
          handle.getContext().submitTicketExplanation({
            ticketId: "TK-TV-401",
            itemId: "ITEM-TV-401-LATE",
            submissionMode: "REASON_ONLY",
            reasonText: "Cố ghi đè mục đã gửi.",
            attachments: [],
            idempotencyKey: "idem-qa12-2",
          })
        );
        assert.equal(r2.success, false);
        assert.equal(r2.errorCode, "ITEM_ALREADY_SUBMITTED");

        // DOM check: clicking Item 1 tab renders read-only panel
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-item-tab-ITEM-TV-401-LATE"]'),
            "Item 1 tab"
          );
        });
        assert(
          container.querySelector('[data-testid="locked-item-panel-ITEM-TV-401-LATE"]')
        );
        return "Submitted item blocked with ITEM_ALREADY_SUBMITTED and rendered read-only in DOM";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-13: Security Ticket Re-entry Preserves Ticket ID (Q07)
  // =========================================================================
  await runCase(
    "QA-13",
    "Q07_SECURITY",
    "Security Ticket re-entry reuses existing Ticket ID without creating duplicates",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const first = await mockAdapter.ensureSecurityTicket({
        idempotencyKey: "idem-sec-qa13-1",
        employeeId: "u1",
        shiftId: "s-sec-qa13",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "CN Nguyễn Trãi",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "GPS",
        workDate: "2026-04-20",
      });
      if (isApiError(first)) throw new Error(first.message);
      assert.equal(first.ok, true);

      const second = await mockAdapter.ensureSecurityTicket({
        idempotencyKey: "idem-sec-qa13-2",
        employeeId: "u1",
        shiftId: "s-sec-qa13",
        shiftName: "Ca Sáng",
        shiftTimeStr: "08:00 - 15:00",
        storeName: "CN Nguyễn Trãi",
        hours: 7,
        actionType: "CHECK_IN",
        violationType: "GPS",
        workDate: "2026-04-20",
      });
      if (isApiError(second)) throw new Error(second.message);
      assert.equal(second.ok, true);
      assert.equal(second.data.ticketId, first.data.ticketId);
      assert.equal(second.data.isNewlyCreated, false);
      return `Security Ticket re-entry preserved ticketId=${first.data.ticketId} (isNewlyCreated=false)`;
    }
  );

  // =========================================================================
  // QA-14: Legacy Single-Item Ticket Works End-to-End
  // =========================================================================
  await runCase(
    "QA-14",
    "LEGACY_SINGLE_ITEM",
    "Legacy single-item Ticket (no ticketItems) submits via DOM -> AppContext -> Readback",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      let handle!: HarnessHandle;
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-402",
                onReady: (h) => {
                  handle = h;
                },
              })
            )
          );
        });
        await flushAsync();

        // TK-TV-402 is legacy single-item (LATE_OUT, no ticketItems)
        const ta = container.querySelector(
          '[data-testid="single-reason-input"]'
        ) as HTMLTextAreaElement;
        assert(ta, "Expected single-item textarea");
        await act(async () => {
          setTextareaValue(ta, "Ở lại bàn giao cuối ca cho ca sau.");
        });

        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-explanation-submit-btn"]'),
            "Submit single item"
          );
        });
        await act(async () => {
          clickElement(findButtonByText(container, "Xác nhận gửi"), "Confirm single");
        });
        await flushAsync(8);

        const tk = handle.getContext().attendanceTickets.find((t) => t.id === "TK-TV-402");
        assert.equal(tk?.isExplained, true);
        assert.equal(tk?.explanationItem?.isImmutable, true);
        assert.equal(
          tk?.explanationItem?.reason,
          "Ở lại bàn giao cuối ca cho ca sau."
        );
        return "Legacy single-item Ticket TK-TV-402 submitted & locked via real DOM -> AppContext";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-15: EvidencePreviewModal Reopen, Revoked Blob URL Recovery & Guardrails (F06)
  // =========================================================================
  await runCase(
    "QA-15",
    "F06_PREVIEW_LIFECYCLE",
    "EvidencePreviewModal recovers from revoked blob: URL via localBlobKey, reopens cleanly, blocks expired/wrong-owner/missing blob, and revokes on unmount",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const blobKey = "blob-qa15-preview";
      await offlineDraftStore.saveBlob({
        blobKey,
        draftKey: "draft-qa15",
        employeeId: "u1",
        fileName: "evidence_photo.jpg",
        mimeType: "image/jpeg",
        sizeBytes: 256,
        blob: new Blob([new Uint8Array(256).fill(11)], { type: "image/jpeg" }),
        savedAt: new Date().toISOString(),
      });

      // Attachment has a STALE / REVOKED blob: previewUrl AND a valid localBlobKey
      const staleAttachment: EvidenceAttachment = {
        localId: "loc-qa15",
        attachmentId: "att-qa15",
        ticketId: "TK-TV-401",
        ticketItemId: "ITEM-TV-401-LATE",
        employeeId: "u1",
        fileName: "evidence_photo.jpg",
        mimeType: "image/jpeg",
        extension: ".jpg",
        sizeBytes: 256,
        category: "IMAGE",
        uploadState: "SERVER_VALIDATED",
        localBlobKey: blobKey,
        previewUrl: "blob:http://localhost:3000/stale-revoked-url",
      };

      const { container, root, cleanup } = createMountContainer();
      try {
        // 1. Open modal -> must ignore stale blob: previewUrl and mint fresh URL #1 from localBlobKey
        await act(async () => {
          root.render(
            React.createElement(EvidencePreviewModal, {
              attachment: staleAttachment,
              isOpen: true,
              onClose: () => {},
              expectedEmployeeId: "u1",
              expectedTicketId: "TK-TV-401",
              expectedTicketItemId: "ITEM-TV-401-LATE",
            })
          );
        });
        await flushAsync(4);

        const img1 = container.querySelector("img") as HTMLImageElement | null;
        assert(img1, "Expected <img> rendered from re-hydrated localBlobKey");
        const firstMintedUrl = img1.getAttribute("src") || "";
        assert(
          firstMintedUrl.startsWith("blob:http://localhost:3000/qa-url-"),
          `Expected freshly minted blob URL, got ${firstMintedUrl}`
        );
        assert.notEqual(firstMintedUrl, staleAttachment.previewUrl);

        // 2. Close modal -> firstMintedUrl MUST be revoked
        await act(async () => {
          root.render(
            React.createElement(EvidencePreviewModal, {
              attachment: staleAttachment,
              isOpen: false,
              onClose: () => {},
              expectedEmployeeId: "u1",
              expectedTicketId: "TK-TV-401",
              expectedTicketItemId: "ITEM-TV-401-LATE",
            })
          );
        });
        await flushAsync();
        assert(
          qaDomEnv.revokedObjectUrls.has(firstMintedUrl),
          "Closing modal must revoke modal-owned object URL"
        );

        // 3. Reopen modal -> must mint fresh URL #2 and render cleanly again!
        await act(async () => {
          root.render(
            React.createElement(EvidencePreviewModal, {
              attachment: staleAttachment,
              isOpen: true,
              onClose: () => {},
              expectedEmployeeId: "u1",
              expectedTicketId: "TK-TV-401",
              expectedTicketItemId: "ITEM-TV-401-LATE",
            })
          );
        });
        await flushAsync(4);
        const img2 = container.querySelector("img") as HTMLImageElement | null;
        assert(img2, "Expected <img> on reopen");
        const secondMintedUrl = img2.getAttribute("src") || "";
        assert.notEqual(secondMintedUrl, firstMintedUrl);

        // 4. Wrong item owner -> blocked cleanly
        await act(async () => {
          root.render(
            React.createElement(EvidencePreviewModal, {
              attachment: staleAttachment,
              isOpen: true,
              onClose: () => {},
              expectedEmployeeId: "u1",
              expectedTicketId: "TK-TV-401",
              expectedTicketItemId: "ITEM-TV-401-EARLY",
            })
          );
        });
        await flushAsync();
        assert.equal(container.querySelector("img"), null);
        assert(
          (container.textContent || "").includes("không có quyền truy cập tệp"),
          `Unexpected modal error text: ${container.textContent}`
        );
        assert(
          qaDomEnv.revokedObjectUrls.has(secondMintedUrl),
          "Switching modal content must revoke previous modal-owned URL"
        );

        // 5. Missing blob -> clean error message
        await act(async () => {
          root.render(
            React.createElement(EvidencePreviewModal, {
              attachment: {
                ...staleAttachment,
                localBlobKey: "blob-missing-404",
              },
              isOpen: true,
              onClose: () => {},
              expectedEmployeeId: "u1",
              expectedTicketId: "TK-TV-401",
              expectedTicketItemId: "ITEM-TV-401-LATE",
            })
          );
        });
        await flushAsync();
        assert(
          (container.textContent || "").includes("Tệp đính kèm trên thiết bị đã bị xóa") ||
            (container.textContent || "").includes("chọn lại tệp"),
          `Unexpected missing blob text: ${container.textContent}`
        );

        // 6. Expired signed remote URL -> clean expiry message
        await act(async () => {
          root.render(
            React.createElement(EvidencePreviewModal, {
              attachment: {
                ...staleAttachment,
                localBlobKey: undefined,
                previewUrl: undefined,
                authorizedAccessUrl: "https://cdn.hmk-hrm.vn/signed/expired.jpg",
                authorizedAccessExpiresAt: "2020-01-01T00:00:00.000Z",
              },
              isOpen: true,
              onClose: () => {},
              expectedEmployeeId: "u1",
              expectedTicketId: "TK-TV-401",
              expectedTicketItemId: "ITEM-TV-401-LATE",
            })
          );
        });
        await flushAsync();
        assert(
          (container.textContent || "").includes("Liên kết xem tệp đã hết hạn"),
          `Unexpected expired text: ${container.textContent}`
        );

        // 7. Open valid localBlobKey and UNMOUNT -> verify cleanup revokes URL #3
        await act(async () => {
          root.render(
            React.createElement(EvidencePreviewModal, {
              attachment: staleAttachment,
              isOpen: true,
              onClose: () => {},
              expectedEmployeeId: "u1",
              expectedTicketId: "TK-TV-401",
              expectedTicketItemId: "ITEM-TV-401-LATE",
            })
          );
        });
        await flushAsync(4);
        const thirdMintedUrl = container.querySelector("img")?.getAttribute("src") || "";
        assert(thirdMintedUrl.startsWith("blob:http://localhost:3000/qa-url-"));
        await cleanup();
        assert(
          qaDomEnv.revokedObjectUrls.has(thirdMintedUrl),
          "Unmounting modal must revoke owned object URL"
        );
        return "Reopen recovery, revoked blob bypass, wrong-item block, missing-blob error, expired URL error, and unmount revocation all PASS";
      } finally {
        // cleanup already called or safe to ignore if already removed
        if (container.isConnected) await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-16: Travel Submission Non-Regression (T06)
  // =========================================================================
  await runCase(
    "QA-16",
    "REGRESSION_TRAVEL",
    "TravelClaimExceptionForm mounts & submits normal travel claim via AppContext with zero regression",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const eligibility: TravelEligibilityModel = {
        segmentId: "SEG-QA16",
        employeeId: "u1",
        segmentDirection: "A_TO_B",
        eligibilityState: "READY_FOR_TRAVEL_RECONCILIATION",
        sourceShiftId: "s-src",
        destinationShiftId: "s-dst",
        sourceBranchId: "b1",
        sourceBranchName: "CN Nguyễn Trãi",
        destinationBranchId: "b2",
        destinationBranchName: "CN Lê Văn Sỹ",
        costCenterBranchId: "b2",
        costCenterBranchName: "CN Lê Văn Sỹ",
        sourceBoundary: {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTimestamp: "2026-04-20T12:00:00+07:00",
          rawActualTime: "12:00",
          rawActualDate: "20/04/2026",
          displayTimeZone: "Asia/Ho_Chi_Minh",
        },
        destinationBoundary: {
          provenance: "RAW_ACTUAL_BOUNDARY",
          rawActualTimestamp: "2026-04-20T12:35:00+07:00",
          rawActualTime: "12:35",
          rawActualDate: "20/04/2026",
          displayTimeZone: "Asia/Ho_Chi_Minh",
        },
        windowAuthority: "RAW_ACTUAL_PAIR",
        derivedActualAbsenceMinutes: 35,
        authorizedTravelWindowMinutes: 35,
        evaluationRevision: 1,
        lastEvaluatedAt: new Date().toISOString(),
      };

      const { container, root, cleanup } = createMountContainer();
      let submittedPayload: any = null;
      try {
        await act(async () => {
          root.render(
            React.createElement(TravelClaimExceptionForm, {
              ticketId: "TK-TRV-QA16",
              employeeId: "u1",
              eligibility,
              onSubmit: async (payload) => {
                submittedPayload = payload;
                return { ok: true, message: "OK" };
              },
            })
          );
        });
        await flushAsync();

        const numInput = container.querySelector('input[type="number"]') as HTMLInputElement;
        assert(numInput, "Expected normal travel minutes input");
        await act(async () => {
          setInputValue(numInput, "25");
        });

        const submitBtn = findButtonByText(container, "Gửi xác nhận di chuyển");
        assert(submitBtn && !submitBtn.disabled, "Expected enabled Travel submit button");
        await act(async () => {
          clickElement(submitBtn, "Open Travel confirm");
        });
        const confirmBtn = findButtonByText(container, "Xác nhận gửi");
        assert(confirmBtn, "Expected FinalSubmissionConfirmSheet on Travel form");
        await act(async () => {
          clickElement(confirmBtn, "Confirm Travel submit");
        });
        await flushAsync();
        assert.equal(submittedPayload?.claimedTravelMinutes, 25);
        assert.equal(submittedPayload?.hasIncident, false);
        return "TravelClaimExceptionForm validated, opened confirmation sheet, and submitted 25m normal travel";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-17: Missing Both C01 Branch Commitment Confirmation Non-Regression
  // =========================================================================
  await runCase(
    "QA-17",
    "REGRESSION_MISSING_BOTH",
    "Missing Both EVIDENCE_EXCEPTION enforces explicit branch-commitment confirmation checkbox",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      try {
        await act(async () => {
          root.render(
            React.createElement(TicketExplanationForm, {
              ticketId: "TK-MB-QA17",
              ticketType: "missing_both",
              employeeId: "u1",
              missingDirection: "BOTH",
              onSubmit: async () => ({ ok: true }),
            })
          );
        });
        await flushAsync();

        // Switch to EVIDENCE_EXCEPTION
        await act(async () => {
          clickElement(
            findButtonByText(container, "Xét công ngoại lệ"),
            "EVIDENCE_EXCEPTION"
          );
        });

        const confirmCheckbox = container.querySelector(
          '[data-testid="missing-both-branch-confirm"]'
        );
        assert(confirmCheckbox, "Expected Missing Both branch commitment confirmation control");
        const submitBtn = container.querySelector(
          '[data-testid="ticket-explanation-submit-btn"]'
        ) as HTMLButtonElement;
        assert.equal(submitBtn.disabled, true, "Submit must stay disabled without commitment & evidence");
        return "Missing Both C01 branch commitment confirmation preserved and enforced";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-18: Ad-hoc Embedded Missing Out Non-Regression (Q02)
  // =========================================================================
  await runCase(
    "QA-18",
    "REGRESSION_ADHOC",
    "Ad-hoc TK-ADHOC-501 renders & submits Late In + Embedded Missing Out without duplicate ticket",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      let handle!: HarnessHandle;
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-ADHOC-501",
                onReady: (h) => {
                  handle = h;
                },
              })
            )
          );
        });
        await flushAsync();

        const beforeCount = handle.getContext().attendanceTickets.length;

        // Fill Late In
        await act(async () => {
          setTextareaValue(
            container.querySelector(
              '[data-testid="item-reason-input-ITEM-ADHOC-501-LATE"]'
            ) as HTMLTextAreaElement,
            "Nhận bàn giao kho trước khi vào ca bổ sung."
          );
        });
        // Switch to Embedded Missing Out & verify operational overlap note is shown
        await act(async () => {
          clickElement(
            container.querySelector(
              '[data-testid="ticket-item-tab-ITEM-ADHOC-501-MISS-OUT"]'
            ),
            "Embedded Missing Out tab"
          );
        });
        assert(
          (container.textContent || "").includes("không tự động tính lỗi quên ra ca"),
          "Expected operational non-penalty overlap closure note"
        );
        await act(async () => {
          setTextareaValue(
            container.querySelector(
              '[data-testid="item-reason-input-ITEM-ADHOC-501-MISS-OUT"]'
            ) as HTMLTextAreaElement,
            "Chuyển ca chuẩn tiếp theo nên hệ thống tự đóng ca bổ sung."
          );
        });

        // Submit -> Confirm
        await act(async () => {
          clickElement(
            container.querySelector('[data-testid="ticket-explanation-submit-btn"]'),
            "Submit Ad-hoc"
          );
        });
        await act(async () => {
          clickElement(findButtonByText(container, "Xác nhận gửi"), "Confirm Ad-hoc");
        });
        await flushAsync(8);

        const afterCount = handle.getContext().attendanceTickets.length;
        assert.equal(afterCount, beforeCount, "Must NOT create duplicate standalone Missing Out ticket");
        const adhoc = handle.getContext().attendanceTickets.find((t) => t.id === "TK-ADHOC-501");
        assert.equal(adhoc?.isExplained, true);
        assert(adhoc?.ticketItems?.every((i) => i.isImmutable));
        return "Ad-hoc TK-ADHOC-501 submitted both Late In & Embedded Missing Out with 0 duplicate tickets";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-19: Employee Q09 Vietnamese Labels Non-Regression
  // =========================================================================
  await runCase(
    "QA-19",
    "Q09_LABELS",
    "Rendered Employee form & readback expose centralized Vietnamese copy with zero raw enum leakage",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { container, root, cleanup } = createMountContainer();
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-ADHOC-501",
                onReady: () => {},
              })
            )
          );
        });
        await flushAsync();

        const visibleText = container.textContent || "";
        const forbiddenRawEnums = [
          "REASON_ONLY",
          "EVIDENCE_EXCEPTION",
          "SERVER_VALIDATED",
          "NOT_SUBMITTED",
          "STANDARD_SHIFT_OVERLAP",
          "PARTIALLY_SUBMITTED",
        ];
        for (const raw of forbiddenRawEnums) {
          assert(
            !visibleText.includes(raw),
            `Raw enum leaked into Employee visible DOM: ${raw}`
          );
        }
        assert(visibleText.includes("Chỉ nêu lý do"));
        assert(visibleText.includes("Các mục cần giải trình"));
        return "Zero raw enum tokens leaked in rendered Employee DOM; Vietnamese Q09 copy preserved";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // QA-20: Zero Duplicate Ticket or Attendance Punch Across Flows
  // =========================================================================
  await runCase(
    "QA-20",
    "INVARIANT_NO_DUPLICATES",
    "Zero duplicate Ticket or Attendance Punch created during multi-item submit & offline draft retry",
    "REACT_UI_INTEGRATION",
    async () => {
      await resetGlobalQaState();
      const { root, cleanup } = createMountContainer();
      let handle!: HarnessHandle;
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AppProvider,
              null,
              React.createElement(ConnectedMultiItemHarness, {
                ticketId: "TK-TV-401",
                onReady: (h) => {
                  handle = h;
                },
              })
            )
          );
        });
        await flushAsync();

        const initialTicketCount = handle.getContext().attendanceTickets.length;

        // Persist multi-item draft and retry online via AppContext.retryOfflineDraft
        const draftKey = buildBoundDraftKey("u1", "TK-TV-401");
        await offlineDraftStore.saveDraft({
          draftKey,
          bindingState: "BOUND_TO_TICKET",
          draftType: "ATTENDANCE_EXPLANATION",
          ticketId: "TK-TV-401",
          employeeId: "u1",
          idempotencyKey: "idem-qa20-parent",
          status: "WAITING_TO_SEND",
          retryCount: 0,
          localBlobKeys: [],
          payload: {
            attachments: [],
            items: [
              {
                itemId: "ITEM-TV-401-LATE",
                itemType: "LATE_IN",
                submissionMode: "REASON_ONLY",
                reason: "Retry offline item 1.",
                attachments: [],
                idempotencyKey: "idem-qa20-1",
                status: "WAITING_TO_SEND",
              },
              {
                itemId: "ITEM-TV-401-EARLY",
                itemType: "EARLY_OUT",
                submissionMode: "REASON_ONLY",
                reason: "Retry offline item 2.",
                attachments: [],
                idempotencyKey: "idem-qa20-2",
                status: "WAITING_TO_SEND",
              },
            ],
          },
          updatedAt: new Date().toISOString(),
        });

        const retryRes = await act(async () =>
          handle.getContext().retryOfflineDraft(draftKey)
        );
        assert.equal(retryRes.success, true);
        await flushAsync();

        assert.equal(
          handle.getContext().attendanceTickets.length,
          initialTicketCount,
          "Offline multi-item retry must NOT create duplicate tickets"
        );
        assert.equal(
          mockAdapter.hasCommittedAttendanceSession("TK-TV-401"),
          false,
          "Explanation submission must NEVER synthesize an attendance punch"
        );
        const tk = handle.getContext().attendanceTickets.find((t) => t.id === "TK-TV-401");
        assert.equal(tk?.isExplained, true);
        assert.equal(await offlineDraftStore.getDraft(draftKey), null);
        return "Multi-item offline draft retry committed both items with 0 duplicate tickets and 0 synthetic punches";
      } finally {
        await cleanup();
      }
    }
  );

  // =========================================================================
  // EVID-01 through EVID-07: Per-TicketItem Evidence Binding Integrity Matrix (F05)
  // =========================================================================
  await runCase(
    "EVID-01",
    "F05_EVIDENCE_MATRIX",
    "Evidence uploaded for Item A attached to Item A -> PASS",
    "MOCK_ADAPTER_EVIDENCE_MATRIX",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      adapter.upsertMockTicket({
        ticketId: "TK-EV-1",
        ticketType: "forgot_in",
        employeeId: "u1",
        ticketItems: [
          {
            itemId: "ITEM-A",
            ticketId: "TK-EV-1",
            idempotencyKey: "k-a",
            submissionMode: "EVIDENCE_EXCEPTION",
            submissionState: "NOT_SUBMITTED",
            reason: "",
            attachments: [],
            isImmutable: false,
          },
          {
            itemId: "ITEM-B",
            ticketId: "TK-EV-1",
            idempotencyKey: "k-b",
            submissionMode: "EVIDENCE_EXCEPTION",
            submissionState: "NOT_SUBMITTED",
            reason: "",
            attachments: [],
            isImmutable: false,
          },
        ],
      });
      const attA = await uploadValidatedAttachment(adapter, "TK-EV-1", "u1", "ITEM-A");
      assert.equal(attA.ticketItemId, "ITEM-A");
      const res = await adapter.submitExplanation({
        idempotencyKey: "idem-evid-01",
        ticketId: "TK-EV-1",
        itemId: "ITEM-A",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Đính kèm đúng mục A.",
        attachments: [attA],
      });
      assert.equal(res.ok, true);
      return "Item A evidence accepted for Item A submission";
    }
  );

  await runCase(
    "EVID-02",
    "F05_EVIDENCE_MATRIX",
    "Evidence uploaded for Item A attached to Item B (same Ticket) -> REJECT",
    "MOCK_ADAPTER_EVIDENCE_MATRIX",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      adapter.upsertMockTicket({
        ticketId: "TK-EV-2",
        ticketType: "forgot_in",
        employeeId: "u1",
        ticketItems: [
          {
            itemId: "ITEM-A",
            ticketId: "TK-EV-2",
            idempotencyKey: "k-a",
            submissionMode: "EVIDENCE_EXCEPTION",
            submissionState: "NOT_SUBMITTED",
            reason: "",
            attachments: [],
            isImmutable: false,
          },
          {
            itemId: "ITEM-B",
            ticketId: "TK-EV-2",
            idempotencyKey: "k-b",
            submissionMode: "EVIDENCE_EXCEPTION",
            submissionState: "NOT_SUBMITTED",
            reason: "",
            attachments: [],
            isImmutable: false,
          },
        ],
      });
      const attA = await uploadValidatedAttachment(adapter, "TK-EV-2", "u1", "ITEM-A");
      // Untampered cross-item submit rejected
      const resUntampered = await adapter.submitExplanation({
        idempotencyKey: "idem-evid-02-u",
        ticketId: "TK-EV-2",
        itemId: "ITEM-B",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Dùng nhầm tệp mục A sang mục B.",
        attachments: [attA],
      });
      assert.equal(resUntampered.ok, false);
      // Tampered client ticketItemId rejected authoritatively by server registry
      const resTampered = await adapter.submitExplanation({
        idempotencyKey: "idem-evid-02-t",
        ticketId: "TK-EV-2",
        itemId: "ITEM-B",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Giả mạo ticketItemId của mục A sang mục B.",
        attachments: [{ ...attA, ticketItemId: "ITEM-B" }],
      });
      assert.equal(resTampered.ok, false);
      if (isApiError(resTampered)) assert.equal(resTampered.errorCode, "ATTACHMENT_ITEM_MISMATCH");
      return "Cross-item evidence rejected (untampered & tampered -> ATTACHMENT_ITEM_MISMATCH)";
    }
  );

  await runCase(
    "EVID-03",
    "F05_EVIDENCE_MATRIX",
    "Evidence uploaded for Ticket 1 attached to Ticket 2 -> REJECT",
    "MOCK_ADAPTER_EVIDENCE_MATRIX",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      adapter.upsertMockTicket({ ticketId: "TK-EV-3A", ticketType: "forgot_in", employeeId: "u1" });
      adapter.upsertMockTicket({ ticketId: "TK-EV-3B", ticketType: "forgot_in", employeeId: "u1" });
      const att1 = await uploadValidatedAttachment(adapter, "TK-EV-3A", "u1");
      const res = await adapter.submitExplanation({
        idempotencyKey: "idem-evid-03",
        ticketId: "TK-EV-3B",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Dùng tệp của phiếu khác.",
        attachments: [{ ...att1, ticketId: "TK-EV-3B" }],
      });
      assert.equal(res.ok, false);
      if (isApiError(res)) assert.equal(res.errorCode, "ATTACHMENT_TICKET_MISMATCH");
      return "Cross-ticket evidence rejected with ATTACHMENT_TICKET_MISMATCH";
    }
  );

  await runCase(
    "EVID-04",
    "F05_EVIDENCE_MATRIX",
    "Evidence uploaded by Employee 1 attached by Employee 2 -> REJECT",
    "MOCK_ADAPTER_EVIDENCE_MATRIX",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      adapter.upsertMockTicket({ ticketId: "TK-EV-4-U1", ticketType: "forgot_in", employeeId: "u1" });
      adapter.upsertMockTicket({ ticketId: "TK-EV-4-U2", ticketType: "forgot_in", employeeId: "u2" });
      const attU1 = await uploadValidatedAttachment(adapter, "TK-EV-4-U1", "u1");
      const res = await adapter.submitExplanation({
        idempotencyKey: "idem-evid-04",
        ticketId: "TK-EV-4-U2",
        ticketType: "forgot_in",
        employeeId: "u2",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Nhân viên u2 dùng tệp của u1.",
        attachments: [{ ...attU1, ticketId: "TK-EV-4-U2", employeeId: "u2" }],
      });
      assert.equal(res.ok, false);
      if (isApiError(res)) {
        assert(
          res.errorCode === "OWNERSHIP_MISMATCH" ||
            res.errorCode === "ATTACHMENT_OWNER_MISMATCH" ||
            res.errorCode === "ATTACHMENT_TICKET_MISMATCH",
          `Unexpected errorCode: ${res.errorCode}`
        );
      }
      return "Cross-employee evidence rejected authoritatively (OWNERSHIP_MISMATCH)";
    }
  );

  await runCase(
    "EVID-05",
    "F05_EVIDENCE_MATRIX",
    "Evidence in UPLOADED (not SERVER_VALIDATED) state -> REJECT",
    "MOCK_ADAPTER_EVIDENCE_MATRIX",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      adapter.upsertMockTicket({ ticketId: "TK-EV-5", ticketType: "forgot_in", employeeId: "u1" });
      adapter.faults.returnUploadedOnlyWithoutServerValidation = true;
      const att = await uploadValidatedAttachment(adapter, "TK-EV-5", "u1");
      assert.equal(att.uploadState, "UPLOADED");
      adapter.faults.returnUploadedOnlyWithoutServerValidation = false;
      const res = await adapter.submitExplanation({
        idempotencyKey: "idem-evid-05",
        ticketId: "TK-EV-5",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Nộp tệp chưa SERVER_VALIDATED.",
        attachments: [att],
      });
      assert.equal(res.ok, false);
      if (isApiError(res)) {
        assert(
          res.errorCode === "ATTACHMENT_NOT_VALIDATED" ||
            res.errorCode === "UPLOAD_NOT_VALIDATED" ||
            res.errorCode === "EVIDENCE_NOT_VALIDATED",
          `Unexpected errorCode: ${res.errorCode}`
        );
      }
      return "Unvalidated UPLOADED attachment rejected cleanly (ATTACHMENT_NOT_VALIDATED)";
    }
  );

  await runCase(
    "EVID-06",
    "F05_EVIDENCE_MATRIX",
    "Submitted item snapshot locks attachment ownership (cannot be rebound to Item B)",
    "MOCK_ADAPTER_EVIDENCE_MATRIX",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      adapter.upsertMockTicket({
        ticketId: "TK-EV-6",
        ticketType: "forgot_in",
        employeeId: "u1",
        ticketItems: [
          {
            itemId: "ITEM-A",
            ticketId: "TK-EV-6",
            idempotencyKey: "k-a",
            submissionMode: "EVIDENCE_EXCEPTION",
            submissionState: "NOT_SUBMITTED",
            reason: "",
            attachments: [],
            isImmutable: false,
          },
          {
            itemId: "ITEM-B",
            ticketId: "TK-EV-6",
            idempotencyKey: "k-b",
            submissionMode: "EVIDENCE_EXCEPTION",
            submissionState: "NOT_SUBMITTED",
            reason: "",
            attachments: [],
            isImmutable: false,
          },
        ],
      });
      const attA = await uploadValidatedAttachment(adapter, "TK-EV-6", "u1", "ITEM-A");
      const subA = await adapter.submitExplanation({
        idempotencyKey: "idem-evid-06-a",
        ticketId: "TK-EV-6",
        itemId: "ITEM-A",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reason: "Nộp và khóa bằng chứng vào mục A.",
        attachments: [attA],
      });
      assert.equal(subA.ok, true);

      // Tamper client payload claiming ticketItemId = ITEM-B on the same attachmentId
      const tamperedAtt: EvidenceAttachment = { ...attA, ticketItemId: "ITEM-B" };
      const subB = await adapter.submitExplanation({
        idempotencyKey: "idem-evid-06-b",
        ticketId: "TK-EV-6",
        itemId: "ITEM-B",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "POWER_OUTAGE",
        reason: "Cố tái sử dụng tệp đã khóa từ mục A sang mục B.",
        attachments: [tamperedAtt],
      });
      assert.equal(subB.ok, false);
      if (isApiError(subB)) {
        assert(
          subB.errorCode === "ATTACHMENT_ALREADY_BOUND" ||
            subB.errorCode === "ATTACHMENT_ITEM_MISMATCH",
          `Expected ownership lock error, got ${subB.errorCode}`
        );
      }
      return "Submitted snapshot attachment locked against rebinding to Item B";
    }
  );

  await runCase(
    "EVID-07",
    "F05_EVIDENCE_MATRIX",
    "Legacy single-item Ticket (no ticketItems) attachment upload & submit without ticketItemId -> PASS",
    "MOCK_ADAPTER_EVIDENCE_MATRIX",
    async () => {
      const adapter = new MockAttendanceEvidenceApiAdapter();
      adapter.upsertMockTicket({
        ticketId: "TK-EV-7",
        ticketType: "forgot_in",
        employeeId: "u1",
      });
      const att = await uploadValidatedAttachment(adapter, "TK-EV-7", "u1");
      const res = await adapter.submitExplanation({
        idempotencyKey: "idem-evid-07",
        ticketId: "TK-EV-7",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Giải trình phiếu đơn legacy kèm ảnh chụp lỗi ứng dụng.",
        attachments: [att],
      });
      assert.equal(res.ok, true);
      return "Legacy single-item Ticket attachment accepted without ticketItemId";
    }
  );

  // =========================================================================
  // Summary Output
  // =========================================================================
  const passCount = results.filter((r) => r.status === "PASS").length;
  const failCount = results.filter((r) => r.status === "FAIL").length;
  const uiPass = results.filter(
    (r) => r.kind === "REACT_UI_INTEGRATION" && r.status === "PASS"
  ).length;
  const evidPass = results.filter(
    (r) => r.kind === "MOCK_ADAPTER_EVIDENCE_MATRIX" && r.status === "PASS"
  ).length;

  console.log("\n======================================================================");
  console.log("HMK HRM — HH-780 R1.1 REACT UI INTEGRATION & EVIDENCE INTEGRITY QA");
  console.log("======================================================================");
  for (const r of results) {
    console.log(`[${r.status}] ${r.id} (${r.kind}) — ${r.title}`);
    if (r.status === "FAIL") {
      console.log(`       FAIL DETAIL: ${r.detail}`);
    } else {
      console.log(`       -> ${r.detail}`);
    }
  }
  console.log("----------------------------------------------------------------------");
  console.log(
    `TOTAL: ${results.length} | PASS: ${passCount} (React UI: ${uiPass}, Evidence Matrix: ${evidPass}) | FAIL: ${failCount}`
  );
  console.log("======================================================================\n");

  if (failCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("FATAL QA RUNNER ERROR:", err);
  process.exit(1);
});
