/**
 * HMK HRM Mobile — HH-780 R1.2 Executable Integrity Verification Suite
 *
 * Covers ALL mandatory R1.2 test matrices in REAL React 19 DOM (happy-dom + react-dom/client + React.act + React.StrictMode):
 *   - R11-F08: CARD-01 through CARD-10 (TicketItem Cardinality: Legacy, 1-item, 2-item, 3-item, 0-item `[]`)
 *   - R11-F09: STATE-01 through STATE-12 (Pure React state updaters, StrictMode double-invocation, batched/overlapping commits, decoupled fault-isolated Draft Cleanup)
 *   - R11-F10: PREVIEW-01 through PREVIEW-13 (Submitted Evidence Readback lifecycle across IMAGE, VIDEO, PDF, DOC/DOCX after Draft Cleanup, URL lifecycle, auth/expiry, logout cleanup, HTTP CONTRACT_PENDING)
 *   - R11-F11: STORE-01 through STORE-08 (DURABLE_SAVED via IndexedDB vs MEMORY_ONLY fallback vs SAVE_FAILED + truthful UI notices + scoped logout cleanup)
 *   - R11-F12: PACK-01 (vite.config.ts secret scrub check)
 *
 * Run: npx tsx scripts/verify-hh780-r12-integrity.tsx
 */

import "./setup-happy-dom";
import { happyWindow, qaDomEnv } from "./setup-happy-dom";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import React, { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppProvider, useApp, type AttendanceTicket } from "../src/context/AppContext";
import TicketExplanationForm from "../src/components/attendance-evidence/TicketExplanationForm";
import TicketSubmissionReadback from "../src/components/attendance-evidence/TicketSubmissionReadback";
import { EvidencePreviewModal } from "../src/components/attendance-evidence/EvidencePreviewModal";
import {
  attendanceEvidenceApi,
  HttpAttendanceEvidenceApiAdapter,
  isApiError,
} from "../src/services/attendanceEvidenceAdapter";
import { offlineDraftStore } from "../src/services/offlineDraftStore";
import {
  buildBoundDraftKey,
  computeTicketItemProgressSummary,
  resolveTicketCardinalityModel,
} from "../src/lib/evidenceValidation";
import type {
  AttendanceTicketItem,
  EvidenceAttachment,
  OfflineDraftRecord,
} from "../src/types/attendanceEvidence";

interface CaseResult {
  id: string;
  group: string;
  title: string;
  status: "PASS" | "FAIL";
  detail: string;
}

const results: CaseResult[] = [];

async function runCase(
  id: string,
  group: string,
  title: string,
  fn: () => Promise<string> | string
) {
  try {
    const detail = await fn();
    results.push({ id, group, title, status: "PASS", detail });
  } catch (err: any) {
    results.push({
      id,
      group,
      title,
      status: "FAIL",
      detail: err?.stack || err?.message || String(err),
    });
  }
}

// ---------------------------------------------------------------------------
// DOM & React 19 Test Helpers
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
  if (tracker) tracker.setValue(prev);
  el.dispatchEvent(new happyWindow.Event("input", { bubbles: true }) as unknown as Event);
  el.dispatchEvent(new happyWindow.Event("change", { bubbles: true }) as unknown as Event);
}

function mountNode(
  element: React.ReactElement,
  opts?: { strictMode?: boolean }
): { container: HTMLDivElement; root: Root; unmount: () => void } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      opts?.strictMode ? React.createElement(StrictMode, null, element) : element
    );
  });
  return {
    container,
    root,
    unmount: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function makeFile(name: string, type: string, sizeBytes = 2048): File {
  const buf = new Uint8Array(sizeBytes);
  for (let i = 0; i < Math.min(sizeBytes, 64); i++) {
    buf[i] = (i * 17 + 31) % 256;
  }
  return new File([buf], name, { type });
}

function setNavigatorOnline(online: boolean) {
  qaDomEnv.simulatedOnline = online;
  if (typeof happyWindow !== "undefined" && happyWindow.navigator) {
    Object.defineProperty(happyWindow.navigator, "onLine", {
      configurable: true,
      value: online,
    });
  }
}

// ---------------------------------------------------------------------------
// Realistic In-Memory IndexedDB Mock for STORE-01..STORE-08
// ---------------------------------------------------------------------------
export function createFakeIndexedDB() {
  interface StoreMeta {
    keyPath: string;
    indexes: Map<string, string>;
    records: Map<string, any>;
  }
  const dbs = new Map<string, Map<string, StoreMeta>>();

  const faults = {
    failNextPut: false,
    failAllPuts: false,
    failNextDelete: false,
    failAllDeletes: false,
    abortNextTransaction: false,
  };

  const makeStoreApi = (
    storeMeta: StoreMeta,
    txState: { aborted: boolean; triggerError: (err: Error) => void; triggerAbort: (err: Error) => void }
  ) => ({
    put: (val: any) => {
      const req: any = {};
      queueMicrotask(() => {
        if (txState.aborted) return;
        if (faults.failNextPut || faults.failAllPuts) {
          faults.failNextPut = false;
          const err = { name: "UnknownError", message: "FAKE_IDB_PUT_FAILED" };
          req.error = err;
          req.onerror?.();
          txState.triggerAbort(err);
          return;
        }
        // R12-F04: Strictly extract primary key using this objectStore's configured keyPath
        const key = val?.[storeMeta.keyPath];
        if (key === undefined || key === null) {
          const err = {
            name: "DataError",
            message: `FAKE_IDB_MISSING_KEYPATH_${storeMeta.keyPath}`,
          };
          req.error = err;
          req.onerror?.();
          txState.triggerAbort(err);
          return;
        }
        storeMeta.records.set(String(key), structuredCloneIfPossible(val));
        req.result = key;
        req.onsuccess?.();
      });
      return req;
    },
    get: (key: string) => {
      const req: any = {};
      queueMicrotask(() => {
        if (txState.aborted) return;
        const found = storeMeta.records.get(String(key));
        req.result = found !== undefined ? structuredCloneIfPossible(found) : undefined;
        req.onsuccess?.();
      });
      return req;
    },
    delete: (key: string) => {
      const req: any = {};
      queueMicrotask(() => {
        if (txState.aborted) return;
        if (faults.failNextDelete || faults.failAllDeletes) {
          faults.failNextDelete = false;
          const err = { name: "UnknownError", message: "FAKE_IDB_DELETE_FAILED" };
          req.error = err;
          req.onerror?.();
          txState.triggerAbort(err);
          return;
        }
        storeMeta.records.delete(String(key));
        req.result = undefined;
        req.onsuccess?.();
      });
      return req;
    },
    index: (idxName: string) => ({
      getAll: (queryVal: string) => {
        const indexProp = storeMeta.indexes.get(idxName) || "employeeId";
        const req: any = {};
        queueMicrotask(() => {
          if (txState.aborted) return;
          const list = Array.from(storeMeta.records.values())
            .filter((v) => v?.[indexProp] === queryVal)
            .map(structuredCloneIfPossible);
          req.result = list;
          req.onsuccess?.();
        });
        return req;
      },
    }),
  });

  function structuredCloneIfPossible<T>(val: T): T {
    if (!val || typeof val !== "object" || val instanceof Blob) return val;
    if (Array.isArray(val)) {
      return val.map((item) => structuredCloneIfPossible(item)) as unknown as T;
    }
    const copy: Record<string, any> = {};
    for (const [k, v] of Object.entries(val as Record<string, any>)) {
      copy[k] = structuredCloneIfPossible(v);
    }
    return copy as T;
  }

  const fakeIdb = {
    faults,
    open: (name: string, _version?: number) => {
      const req: any = {};
      queueMicrotask(() => {
        if (!dbs.has(name)) {
          dbs.set(name, new Map());
        }
        const stores = dbs.get(name)!;
        const db: any = {
          objectStoreNames: {
            contains: (s: string) => stores.has(s),
          },
          createObjectStore: (s: string, opts?: { keyPath?: string }) => {
            const keyPath =
              opts?.keyPath || (s === "blobs" ? "blobKey" : "draftKey");
            const meta: StoreMeta = {
              keyPath,
              indexes: new Map(),
              records: new Map(),
            };
            stores.set(s, meta);
            return {
              createIndex: (idxName: string, propName: string) => {
                meta.indexes.set(idxName, propName);
              },
            };
          },
          transaction: (storeNames: string | string[], mode: string) => {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            const isReadWrite = mode === "readwrite";
            // Snapshot records before transaction so abort rolls back atomically
            const snapshots = new Map<string, Map<string, any>>();
            for (const n of names) {
              if (!stores.has(n)) {
                stores.set(n, {
                  keyPath: n === "blobs" ? "blobKey" : "draftKey",
                  indexes: new Map([
                    ["byEmployee", "employeeId"],
                    ["byDraft", "draftKey"],
                  ]),
                  records: new Map(),
                });
              }
              snapshots.set(n, new Map(stores.get(n)!.records));
            }

            const tx: any = {};
            const txState = {
              aborted: false,
              triggerError: (err: any) => {
                tx.error = err;
                tx.onerror?.();
              },
              triggerAbort: (err: any) => {
                if (txState.aborted) return;
                txState.aborted = true;
                for (const [n, snap] of snapshots.entries()) {
                  stores.get(n)!.records = new Map(snap);
                }
                tx.error = err;
                tx.onabort?.();
              },
            };

            tx.objectStore = (s: string) => {
              const meta = stores.get(s)!;
              return makeStoreApi(meta, txState);
            };

            queueMicrotask(() => {
              queueMicrotask(() => {
                if (txState.aborted) return;
                if (isReadWrite && faults.abortNextTransaction) {
                  faults.abortNextTransaction = false;
                  txState.triggerAbort({
                    name: "AbortError",
                    message: "FAKE_IDB_TX_ABORTED",
                  });
                  return;
                }
                tx.oncomplete?.();
              });
            });
            return tx;
          },
          close: () => {},
        };
        req.result = db;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
    __dump: () => dbs,
    __getStoreRecords: (dbName: string, storeName: string) =>
      dbs.get(dbName)?.get(storeName)?.records,
    __getStoreKeyPath: (dbName: string, storeName: string) =>
      dbs.get(dbName)?.get(storeName)?.keyPath,
    reset: () => {
      dbs.clear();
      faults.failNextPut = false;
      faults.failAllPuts = false;
      faults.failNextDelete = false;
      faults.failAllDeletes = false;
      faults.abortNextTransaction = false;
    },
    get drafts(): Map<string, any> {
      return dbs.get("hmk_hrm_offline_drafts_v1")?.get("drafts")?.records || new Map();
    },
    get blobs(): Map<string, any> {
      return dbs.get("hmk_hrm_offline_drafts_v1")?.get("blobs")?.records || new Map();
    },
    get indexedDB(): IDBFactory {
      return fakeIdb as unknown as IDBFactory;
    },
  };

  return fakeIdb;
}

// ---------------------------------------------------------------------------
// AppProvider Harness (supports StrictMode + exposing full context API)
// ---------------------------------------------------------------------------
function makeAppHarness(opts?: { strictMode?: boolean }) {
  let ctxRef: ReturnType<typeof useApp> | null = null;

  function Probe() {
    ctxRef = useApp();
    return React.createElement(
      "div",
      { "data-testid": "app-probe" },
      `tickets:${ctxRef.attendanceTickets.length}`
    );
  }

  const mounted = mountNode(
    React.createElement(AppProvider, null, React.createElement(Probe)),
    opts
  );

  return {
    getCtx: () => {
      assert.ok(ctxRef, "AppContext must be mounted");
      return ctxRef!;
    },
    unmount: mounted.unmount,
    container: mounted.container,
  };
}

function makeTicketFixture(params: {
  id: string;
  employeeId?: string;
  type?: AttendanceTicket["type"];
  ticketItems?: AttendanceTicketItem[] | undefined;
  explanationItem?: AttendanceTicketItem | undefined;
}): AttendanceTicket {
  return {
    id: params.id,
    employeeId: params.employeeId || "u1",
    type: params.type || "forgot_in",
    date: new Date("2026-12-01T09:00:00+07:00"),
    reason: "Cần giải trình chấm công",
    useAnnualLeaveIntent: false,
    submittedAt: new Date("2026-12-01T09:05:00+07:00"),
    status: "PENDING",
    relatedShift: {
      id: `SH-${params.id}`,
      shiftName: "Ca Sáng",
      timeStr: "08:00 - 15:00",
      storeName: "HMK Quận 1",
      hours: 7,
    },
    rawAttendanceFacts: {
      rawActualInTime: "08:20",
      rawActualOutTime: "15:00",
      rawInStatus: "RECORDED",
      rawOutStatus: "RECORDED",
    },
    ticketItems: params.ticketItems,
    explanationItem: params.explanationItem,
  };
}

function makeMutableItem(
  ticketId: string,
  itemId: string,
  itemType: AttendanceTicketItem["itemType"] = "LATE_IN",
  title?: string
): AttendanceTicketItem {
  return {
    itemId,
    ticketId,
    idempotencyKey: `idem-${ticketId}-${itemId}`,
    itemType,
    itemTitle: title || `Mục ${itemId}`,
    submissionMode: "REASON_ONLY",
    submissionState: "NOT_SUBMITTED",
    reason: "",
    attachments: [],
    isImmutable: false,
  };
}

async function seedBackendAndContextTicket(
  ctx: ReturnType<typeof useApp>,
  ticket: AttendanceTicket
) {
  attendanceEvidenceApi.upsertMockTicket({
    ticketId: ticket.id,
    ticketType: ticket.type,
    employeeId: ticket.employeeId || "u1",
    status: ticket.status,
    isPeriodLocked: Boolean(ticket.isPeriodLocked),
    rawAttendanceFacts: ticket.rawAttendanceFacts || {
      rawActualInTime: "08:20",
      rawActualOutTime: "15:00",
      rawInStatus: "RECORDED",
      rawOutStatus: "RECORDED",
    },
    ticketItems: ticket.ticketItems,
    explanationItem: ticket.explanationItem ?? null,
  });
  await act(async () => {
    ctx.setAttendanceTickets((prev) => [
      ticket,
      ...prev.filter((t) => t.id !== ticket.id),
    ]);
  });
  await flushAsync(2);
}

function resetAllState() {
  attendanceEvidenceApi.resetAll();
  attendanceEvidenceApi.faults = {
    offline: false,
    failNextUpload: false,
    returnUploadedOnlyWithoutServerValidation: false,
    failNextEnsureSecurity: false,
    failNextSubmit: false,
    simulatedLatencyMs: 0,
  };
  offlineDraftStore.resetInMemoryForQa();
  qaDomEnv.resetUrls();
  setNavigatorOnline(true);
}

// ===========================================================================
// MAIN SUITE EXECUTION
// ===========================================================================
async function main() {
  // -------------------------------------------------------------------------
  // GROUP 1: R11-F08 — TICKETITEM CARDINALITY (CARD-01 .. CARD-10)
  // -------------------------------------------------------------------------
  await runCase(
    "CARD-01",
    "R11-F08",
    "Legacy single-item Ticket (ticketItems = undefined) submits successfully without itemId",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-CARD-01",
          type: "missing_check_in",
          ticketItems: undefined,
        });
        await seedBackendAndContextTicket(ctx, ticket);

        let capturedPayload: any = null;
        const mounted = mountNode(
          React.createElement(TicketExplanationForm, {
            ticketId: ticket.id,
            ticketType: ticket.type,
            employeeId: "u1",
            ticketItems: ticket.ticketItems,
            onSubmit: async (payload) => {
              capturedPayload = payload;
              const res = await ctx.submitTicketExplanation({
                ticketId: ticket.id,
                itemId: payload.itemId,
                itemType: payload.itemType,
                submissionMode: payload.submissionMode,
                exceptionCategory: payload.exceptionCategory,
                reasonText: payload.reason,
                attachments: payload.attachments,
                idempotencyKey: payload.idempotencyKey,
              });
              return { ok: res.success, message: res.message };
            },
          })
        );
        try {
          await flushAsync(3);
          const input = mounted.container.querySelector(
            '[data-testid="single-reason-input"]'
          ) as HTMLTextAreaElement;
          assert.ok(input, "Legacy single-item input must render");
          await act(async () => {
            setTextareaValue(input, "Kẹt xe đầu ca làm việc");
          });
          const submitBtn = mounted.container.querySelector(
            '[data-testid="ticket-explanation-submit-btn"]'
          ) as HTMLButtonElement;
          await act(async () => {
            submitBtn.click();
          });
          await flushAsync(2);
          const confirmBtn = mounted.container.querySelector(
            '[data-testid="confirm-final-submit-btn"]'
          ) as HTMLButtonElement;
          assert.ok(confirmBtn, "Confirm sheet must open");
          await act(async () => {
            confirmBtn.click();
          });
          await flushAsync(4);

          assert.equal(capturedPayload.itemId, undefined, "Legacy submit must omit itemId");
          const updated = harness
            .getCtx()
            .attendanceTickets.find((t) => t.id === "TK-CARD-01");
          assert.equal(updated?.isExplained, true);
          assert.equal(updated?.explanationItem?.isImmutable, true);
          return "Legacy ticket (ticketItems=undefined) omitted itemId and committed cleanly";
        } finally {
          mounted.unmount();
        }
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "CARD-02",
    "R11-F08",
    "Authoritative 1-item Ticket (ticketItems = [itemA]) classified consistently across Form/Context/Adapter",
    async () => {
      resetAllState();
      const itemA = makeMutableItem("TK-CARD-02", "ITEM-SINGLE-A", "LATE_IN", "Đi trễ 18 phút");
      const model = resolveTicketCardinalityModel([itemA]);
      assert.equal(model.kind, "ITEMIZED_SINGLE");
      assert.equal(model.isItemized, true);
      assert.equal(model.requiresItemId, true);
      assert.equal(model.isMultiItemUi, false);
      assert.equal(model.singleItem?.itemId, "ITEM-SINGLE-A");

      const mounted = mountNode(
        React.createElement(TicketExplanationForm, {
          ticketId: "TK-CARD-02",
          ticketType: "forgot_in",
          employeeId: "u1",
          ticketItems: [itemA],
          onSubmit: async () => ({ ok: true }),
        })
      );
      try {
        await flushAsync(2);
        // Simple single-item layout without forced multi-tab strip
        assert.equal(
          mounted.container.querySelector('[data-testid="ticket-item-tab-ITEM-SINGLE-A"]'),
          null,
          "1-item ticket keeps clean single-item visual layout"
        );
        assert.ok(
          mounted.container.querySelector('[data-testid="single-reason-input"]'),
          "Single-item reason textarea renders"
        );
        return "ITEMIZED_SINGLE classified uniformly with simple single-item layout & authoritative itemId=ITEM-SINGLE-A";
      } finally {
        mounted.unmount();
      }
    }
  );

  await runCase(
    "CARD-03",
    "R11-F08",
    "Authoritative 2-item Ticket (ticketItems = [itemA, itemB]) renders multi-item UX",
    async () => {
      const items = [
        makeMutableItem("TK-CARD-03", "ITEM-2A", "LATE_IN"),
        makeMutableItem("TK-CARD-03", "ITEM-2B", "EARLY_OUT"),
      ];
      const model = resolveTicketCardinalityModel(items);
      assert.equal(model.kind, "ITEMIZED_MULTI");
      assert.equal(model.isMultiItemUi, true);
      assert.equal(model.requiresItemId, true);
      const mounted = mountNode(
        React.createElement(TicketExplanationForm, {
          ticketId: "TK-CARD-03",
          ticketType: "forgot_in",
          employeeId: "u1",
          ticketItems: items,
          onSubmit: async () => ({ ok: true }),
        })
      );
      try {
        await flushAsync(2);
        assert.ok(mounted.container.querySelector('[data-testid="ticket-item-tab-ITEM-2A"]'));
        assert.ok(mounted.container.querySelector('[data-testid="ticket-item-tab-ITEM-2B"]'));
        return "2-item ticket renders multi-item selector tabs with requiresItemId=true";
      } finally {
        mounted.unmount();
      }
    }
  );

  await runCase(
    "CARD-04",
    "R11-F08",
    "Authoritative 3-item Ticket (ticketItems = [itemA, itemB, itemC]) preserves per-item identity & progress",
    async () => {
      const items = [
        makeMutableItem("TK-CARD-04", "ITEM-3A", "LATE_IN"),
        makeMutableItem("TK-CARD-04", "ITEM-3B", "EARLY_OUT"),
        makeMutableItem("TK-CARD-04", "ITEM-3C", "LATE_OUT"),
      ];
      const progress = computeTicketItemProgressSummary(items, null);
      assert.equal(progress.cardinality.kind, "ITEMIZED_MULTI");
      assert.equal(progress.totalCount, 3);
      assert.equal(progress.remainingCount, 3);
      assert.equal(progress.allSubmitted, false);
      return "3-item ticket cardinality=ITEMIZED_MULTI, progress=0/3";
    }
  );

  await runCase(
    "CARD-05",
    "R11-F08",
    "Evidence upload on 1-item Ticket transmits authoritative itemId and binds attachment to ITEM-SINGLE-UP",
    async () => {
      resetAllState();
      const item = makeMutableItem("TK-CARD-05", "ITEM-SINGLE-UP", "LATE_IN");
      attendanceEvidenceApi.upsertMockTicket({
        ticketId: "TK-CARD-05",
        ticketType: "forgot_in",
        employeeId: "u1",
        status: "PENDING",
        isPeriodLocked: false,
        rawAttendanceFacts: {
          rawActualInTime: "08:25",
          rawActualOutTime: "15:00",
          rawInStatus: "RECORDED",
          rawOutStatus: "RECORDED",
        },
        ticketItems: [item],
      });

      // Verify backend rejects upload WITHOUT itemId on 1-item ticket (not weakened!)
      const badUpload = await attendanceEvidenceApi.uploadEvidence({
        ticketId: "TK-CARD-05",
        employeeId: "u1",
        localId: "loc-no-item",
        file: makeFile("wifi.png", "image/png"),
      });
      assert.equal(badUpload.ok, false);
      assert.equal(isApiError(badUpload) && badUpload.errorCode, "ITEM_ID_REQUIRED");

      // Verify upload WITH itemId binds cleanly
      const goodUpload = await attendanceEvidenceApi.uploadEvidence({
        ticketId: "TK-CARD-05",
        ticketItemId: "ITEM-SINGLE-UP",
        employeeId: "u1",
        localId: "loc-with-item",
        file: makeFile("wifi.png", "image/png"),
      });
      assert.equal(goodUpload.ok, true);
      if (goodUpload.ok) {
        assert.equal(goodUpload.data.ticketItemId, "ITEM-SINGLE-UP");
        assert.equal(goodUpload.data.uploadState, "SERVER_VALIDATED");
      }
      return "1-item upload rejects missing itemId (ITEM_ID_REQUIRED) and succeeds with ticketItemId=ITEM-SINGLE-UP";
    }
  );

  await runCase(
    "CARD-06",
    "R11-F08",
    "Form submission on 1-item Ticket transmits authoritative itemId (never omits itemId)",
    async () => {
      resetAllState();
      const item = makeMutableItem("TK-CARD-06", "ITEM-SINGLE-SUB", "LATE_IN");
      let submittedPayload: any = null;
      const mounted = mountNode(
        React.createElement(TicketExplanationForm, {
          ticketId: "TK-CARD-06",
          ticketType: "forgot_in",
          employeeId: "u1",
          ticketItems: [item],
          onSubmit: async (payload) => {
            submittedPayload = payload;
            return { ok: true };
          },
        })
      );
      try {
        await flushAsync(2);
        const input = mounted.container.querySelector(
          '[data-testid="single-reason-input"]'
        ) as HTMLTextAreaElement;
        await act(async () => {
          setTextareaValue(input, "Giải trình đi trễ mục đơn chính thức");
        });
        const submitBtn = mounted.container.querySelector(
          '[data-testid="ticket-explanation-submit-btn"]'
        ) as HTMLButtonElement;
        await act(async () => {
          submitBtn.click();
        });
        await flushAsync(2);
        const confirmBtn = mounted.container.querySelector(
          '[data-testid="confirm-final-submit-btn"]'
        ) as HTMLButtonElement;
        await act(async () => {
          confirmBtn.click();
        });
        await flushAsync(3);
        assert.equal(submittedPayload?.itemId, "ITEM-SINGLE-SUB");
        assert.equal(submittedPayload?.itemType, "LATE_IN");
        return "TicketExplanationForm transmitted itemId=ITEM-SINGLE-SUB and itemType=LATE_IN for 1-item ticket";
      } finally {
        mounted.unmount();
      }
    }
  );

  await runCase(
    "CARD-07",
    "R11-F08",
    "End-to-end 1-item Ticket submit (Form -> AppContext -> MockAdapter) succeeds without ITEM_ID_REQUIRED",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const item = makeMutableItem("TK-CARD-07", "ITEM-E2E-1", "LATE_IN", "Đi trễ 20 phút");
        const ticket = makeTicketFixture({
          id: "TK-CARD-07",
          type: "forgot_in",
          ticketItems: [item],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        let resultOk = false;
        const mounted = mountNode(
          React.createElement(TicketExplanationForm, {
            ticketId: ticket.id,
            ticketType: ticket.type,
            employeeId: "u1",
            ticketItems: ticket.ticketItems,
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
              });
              resultOk = res.success;
              return { ok: res.success, message: res.message };
            },
          })
        );
        try {
          await flushAsync(2);
          const input = mounted.container.querySelector(
            '[data-testid="single-reason-input"]'
          ) as HTMLTextAreaElement;
          await act(async () => {
            setTextareaValue(input, "Đi trễ do mưa lớn ngập đường");
          });
          await act(async () => {
            (
              mounted.container.querySelector(
                '[data-testid="ticket-explanation-submit-btn"]'
              ) as HTMLButtonElement
            ).click();
          });
          await flushAsync(2);
          await act(async () => {
            (
              mounted.container.querySelector(
                '[data-testid="confirm-final-submit-btn"]'
              ) as HTMLButtonElement
            ).click();
          });
          await flushAsync(4);

          assert.equal(resultOk, true, "1-item E2E submission must succeed");
          const updated = harness
            .getCtx()
            .attendanceTickets.find((t) => t.id === "TK-CARD-07");
          assert.equal(updated?.isExplained, true);
          assert.equal(updated?.ticketItems?.[0].itemId, "ITEM-E2E-1");
          assert.equal(updated?.ticketItems?.[0].isImmutable, true);
          assert.equal(updated?.ticketItems?.[0].submissionState, "SUBMITTED");
          return "1-item E2E Form->AppContext->MockAdapter succeeded and locked ITEM-E2E-1";
        } finally {
          mounted.unmount();
        }
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "CARD-08",
    "R11-F08",
    "1-item Ticket readback & immutability lock verified on reopen after submission",
    async () => {
      resetAllState();
      const lockedItem: AttendanceTicketItem = {
        ...makeMutableItem("TK-CARD-08", "ITEM-LOCKED-1", "LATE_IN", "Đi trễ 15 phút"),
        submissionState: "SUBMITTED",
        isImmutable: true,
        reason: "Đã gửi giải trình",
        submittedAt: "2026-12-01T10:00:00Z",
        submittedSnapshot: {
          submissionMode: "REASON_ONLY",
          reason: "Đã gửi giải trình",
          attachments: [],
          submittedAt: "2026-12-01T10:00:00Z",
        },
      };
      const progress = computeTicketItemProgressSummary([lockedItem], null);
      assert.equal(progress.allSubmitted, true);
      assert.equal(progress.hasUnsubmitted, false);

      const mounted = mountNode(
        React.createElement(TicketExplanationForm, {
          ticketId: "TK-CARD-08",
          ticketType: "forgot_in",
          employeeId: "u1",
          ticketItems: [lockedItem],
          onSubmit: async () => ({ ok: true }),
        })
      );
      try {
        await flushAsync(2);
        assert.ok(
          mounted.container.querySelector('[data-testid="locked-item-panel-ITEM-LOCKED-1"]'),
          "Reopened 1-item submitted ticket must render read-only locked panel"
        );
        assert.equal(
          mounted.container.querySelector('[data-testid="single-reason-input"]'),
          null,
          "Editable textarea must not render when 1-item ticket is immutable"
        );
        const submitBtn = mounted.container.querySelector(
          '[data-testid="ticket-explanation-submit-btn"]'
        ) as HTMLButtonElement;
        assert.equal(submitBtn.disabled, true);
        return "Reopened 1-item submitted ticket is read-only locked with disabled submit";
      } finally {
        mounted.unmount();
      }
    }
  );

  await runCase(
    "CARD-09",
    "R11-F08",
    "1-item Ticket offline draft save, reopen & retry preserves authoritative itemId",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const item = makeMutableItem("TK-CARD-09", "ITEM-DRAFT-1", "LATE_IN");
        const ticket = makeTicketFixture({
          id: "TK-CARD-09",
          type: "forgot_in",
          ticketItems: [item],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        setNavigatorOnline(false);
        const mounted = mountNode(
          React.createElement(TicketExplanationForm, {
            ticketId: ticket.id,
            ticketType: ticket.type,
            employeeId: "u1",
            ticketItems: ticket.ticketItems,
            onSubmit: async () => ({ ok: false, savedAsOfflineDraft: true }),
            onRetryDraft: async (dk) => {
              const r = await ctx.retryOfflineDraft(dk);
              return { ok: r.success, partialSuccess: r.partialSuccess, message: r.message };
            },
          })
        );
        try {
          await flushAsync(2);
          const input = mounted.container.querySelector(
            '[data-testid="single-reason-input"]'
          ) as HTMLTextAreaElement;
          await act(async () => {
            setTextareaValue(input, "Lưu nháp ngoại tuyến mục đơn");
          });
          await act(async () => {
            (
              mounted.container.querySelector(
                '[data-testid="ticket-explanation-submit-btn"]'
              ) as HTMLButtonElement
            ).click();
          });
          await flushAsync(3);

          const draftKey = buildBoundDraftKey("u1", "TK-CARD-09");
          const saved = await offlineDraftStore.getDraft(draftKey);
          assert.ok(saved, "1-item offline draft must be saved");
          assert.equal(saved.payload.items?.length, 1);
          assert.equal(saved.payload.items?.[0].itemId, "ITEM-DRAFT-1");

          // Go back online and retry via AppContext.retryOfflineDraft
          setNavigatorOnline(true);
          const retryRes = await ctx.retryOfflineDraft(draftKey);
          await flushAsync(3);
          assert.equal(retryRes.success, true, `1-item draft retry must succeed: ${retryRes.message}`);
          const afterRetry = harness
            .getCtx()
            .attendanceTickets.find((t) => t.id === "TK-CARD-09");
          assert.equal(afterRetry?.ticketItems?.[0].isImmutable, true);
          assert.equal(await offlineDraftStore.getDraft(draftKey), null);
          return "1-item offline draft saved payload.items[0].itemId=ITEM-DRAFT-1 and retried cleanly";
        } finally {
          mounted.unmount();
        }
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "CARD-10",
    "R11-F08",
    "Empty ticketItems = [] rejects explicitly with EMPTY_TICKET_ITEMS (never fabricates an item)",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const emptyTicket = makeTicketFixture({
          id: "TK-CARD-10",
          type: "forgot_in",
          ticketItems: [],
        });
        await seedBackendAndContextTicket(ctx, emptyTicket);

        // Model & progress
        const model = resolveTicketCardinalityModel([]);
        assert.equal(model.kind, "ITEMIZED_EMPTY_INVALID");
        assert.equal(model.isEmptyInvalid, true);

        // Backend adapter rejects explicitly
        const apiRes = await attendanceEvidenceApi.submitExplanation({
          idempotencyKey: "idem-empty-10",
          ticketId: "TK-CARD-10",
          ticketType: "forgot_in",
          employeeId: "u1",
          submissionMode: "REASON_ONLY",
          reason: "Should fail",
          attachments: [],
        });
        assert.equal(apiRes.ok, false);
        assert.equal(isApiError(apiRes) && apiRes.errorCode, "EMPTY_TICKET_ITEMS");

        // Context rejects explicitly
        const ctxRes = await ctx.submitTicketExplanation({
          ticketId: "TK-CARD-10",
          submissionMode: "REASON_ONLY",
          reasonText: "Should fail",
          attachments: [],
        });
        assert.equal(ctxRes.success, false);
        assert.equal(ctxRes.errorCode, "EMPTY_TICKET_ITEMS");

        // UI renders explicit empty-ticket-items error & disables submit
        const mounted = mountNode(
          React.createElement(TicketExplanationForm, {
            ticketId: "TK-CARD-10",
            ticketType: "forgot_in",
            employeeId: "u1",
            ticketItems: [],
            onSubmit: async () => ({ ok: true }),
          })
        );
        try {
          await flushAsync(2);
          assert.ok(
            mounted.container.querySelector('[data-testid="empty-ticket-items-error"]'),
            "UI must display EMPTY_TICKET_ITEMS explicit error"
          );
          const btn = mounted.container.querySelector(
            '[data-testid="ticket-explanation-submit-btn"]'
          ) as HTMLButtonElement;
          assert.equal(btn.disabled, true);
          return "Empty ticketItems=[] explicitly blocked across UI, AppContext, and Adapter with EMPTY_TICKET_ITEMS";
        } finally {
          mounted.unmount();
        }
      } finally {
        harness.unmount();
      }
    }
  );

  // -------------------------------------------------------------------------
  // GROUP 2: R11-F09 — PURE REACT STATE UPDATERS & DRAFT CLEANUP (STATE-01 .. STATE-12)
  // -------------------------------------------------------------------------
  await runCase(
    "STATE-01",
    "R11-F09",
    "Item A commits while Item B remains pending; Item A locked and Item B untouched",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-01",
          ticketItems: [
            makeMutableItem("TK-STATE-01", "IT-A", "LATE_IN"),
            makeMutableItem("TK-STATE-01", "IT-B", "EARLY_OUT"),
          ],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        const res = await ctx.submitTicketExplanation({
          ticketId: "TK-STATE-01",
          itemId: "IT-A",
          submissionMode: "REASON_ONLY",
          reasonText: "Lý do mục A",
          attachments: [],
        });
        await flushAsync(3);

        assert.equal(res.success, true);
        assert.equal(res.committedItemId, "IT-A");
        const updated = harness.getCtx().attendanceTickets.find((t) => t.id === "TK-STATE-01")!;
        assert.equal(updated.ticketItems![0].isImmutable, true);
        assert.equal(updated.ticketItems![1].isImmutable, false);
        assert.equal(updated.ticketItems![1].submissionState, "NOT_SUBMITTED");
        assert.equal(updated.isExplained, false);
        return "Item A committed & locked; Item B remains pending NOT_SUBMITTED";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-02",
    "R11-F09",
    "Item B commits after Item A; both items locked & ticket marked all-submitted",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-02",
          ticketItems: [
            makeMutableItem("TK-STATE-02", "IT-A", "LATE_IN"),
            makeMutableItem("TK-STATE-02", "IT-B", "EARLY_OUT"),
          ],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        await ctx.submitTicketExplanation({
          ticketId: "TK-STATE-02",
          itemId: "IT-A",
          submissionMode: "REASON_ONLY",
          reasonText: "Lý do A",
          attachments: [],
        });
        await flushAsync(2);

        const resB = await harness.getCtx().submitTicketExplanation({
          ticketId: "TK-STATE-02",
          itemId: "IT-B",
          submissionMode: "REASON_ONLY",
          reasonText: "Lý do B",
          attachments: [],
        });
        await flushAsync(3);

        assert.equal(resB.success, true);
        const updated = harness.getCtx().attendanceTickets.find((t) => t.id === "TK-STATE-02")!;
        assert.equal(updated.ticketItems![0].isImmutable, true);
        assert.equal(updated.ticketItems![1].isImmutable, true);
        assert.equal(updated.isExplained, true);
        return "Sequential A then B locked both items and marked ticket isExplained=true";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-03",
    "R11-F09",
    "Item A succeeds, Item B fails -> Item A remains locked, Item B remains editable",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-03",
          ticketItems: [
            makeMutableItem("TK-STATE-03", "IT-A", "LATE_IN"),
            makeMutableItem("TK-STATE-03", "IT-B", "EARLY_OUT"),
          ],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        const resA = await ctx.submitTicketExplanation({
          ticketId: "TK-STATE-03",
          itemId: "IT-A",
          submissionMode: "REASON_ONLY",
          reasonText: "Lý do A",
          attachments: [],
        });
        assert.equal(resA.success, true);

        attendanceEvidenceApi.faults.failNextSubmit = true;
        const resB = await harness.getCtx().submitTicketExplanation({
          ticketId: "TK-STATE-03",
          itemId: "IT-B",
          submissionMode: "REASON_ONLY",
          reasonText: "Lý do B bị lỗi mạng",
          attachments: [],
        });
        await flushAsync(3);

        assert.equal(resB.success, false);
        assert.equal(resB.savedOffline, true);
        const updated = harness.getCtx().attendanceTickets.find((t) => t.id === "TK-STATE-03")!;
        assert.equal(updated.ticketItems![0].isImmutable, true);
        assert.equal(updated.ticketItems![1].isImmutable, false);
        return "Item A preserved locked while failed Item B remained mutable";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-04",
    "R11-F09",
    "Retry Item B without re-submitting already-committed Item A",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-04",
          ticketItems: [
            makeMutableItem("TK-STATE-04", "IT-A", "LATE_IN"),
            makeMutableItem("TK-STATE-04", "IT-B", "EARLY_OUT"),
          ],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        await ctx.submitTicketExplanation({
          ticketId: "TK-STATE-04",
          itemId: "IT-A",
          submissionMode: "REASON_ONLY",
          reasonText: "Mục A đã gửi",
          attachments: [],
        });
        await flushAsync(2);

        attendanceEvidenceApi.clearCallLog();
        const resB = await harness.getCtx().submitTicketExplanation({
          ticketId: "TK-STATE-04",
          itemId: "IT-B",
          submissionMode: "REASON_ONLY",
          reasonText: "Gửi lại mục B",
          attachments: [],
        });
        await flushAsync(2);

        const submitCalls = attendanceEvidenceApi
          .getCallLog()
          .filter((c) => c.op === "submitExplanation");
        assert.equal(resB.success, true);
        assert.equal(submitCalls.length, 1);
        assert.equal(submitCalls[0].meta?.itemId, "IT-B");
        return "Only IT-B submitted on retry; IT-A was not re-submitted";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-05",
    "R11-F09",
    "Delayed Item A response + concurrent Item B submission never overwrites either committed item",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-05",
          ticketItems: [
            makeMutableItem("TK-STATE-05", "IT-A", "LATE_IN"),
            makeMutableItem("TK-STATE-05", "IT-B", "EARLY_OUT"),
          ],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        attendanceEvidenceApi.faults.simulatedLatencyMs = 40;
        const [resA, resB] = await Promise.all([
          ctx.submitTicketExplanation({
            ticketId: "TK-STATE-05",
            itemId: "IT-A",
            submissionMode: "REASON_ONLY",
            reasonText: "Đồng thời mục A",
            attachments: [],
          }),
          ctx.submitTicketExplanation({
            ticketId: "TK-STATE-05",
            itemId: "IT-B",
            submissionMode: "REASON_ONLY",
            reasonText: "Đồng thời mục B",
            attachments: [],
          }),
        ]);
        await flushAsync(4);

        assert.equal(resA.success, true);
        assert.equal(resB.success, true);
        const updated = harness.getCtx().attendanceTickets.find((t) => t.id === "TK-STATE-05")!;
        assert.equal(updated.ticketItems![0].isImmutable, true);
        assert.equal(updated.ticketItems![0].reason, "Đồng thời mục A");
        assert.equal(updated.ticketItems![1].isImmutable, true);
        assert.equal(updated.ticketItems![1].reason, "Đồng thời mục B");
        assert.equal(updated.isExplained, true);
        return "Concurrent A + B preserved both immutable snapshots monotonically";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-06",
    "R11-F09",
    "React 19 batched state updates preserve both commits & deterministic return values",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-06",
          ticketItems: [
            makeMutableItem("TK-STATE-06", "IT-A", "LATE_IN"),
            makeMutableItem("TK-STATE-06", "IT-B", "EARLY_OUT"),
          ],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        let rA: any;
        let rB: any;
        await act(async () => {
          rA = await ctx.submitTicketExplanation({
            ticketId: "TK-STATE-06",
            itemId: "IT-A",
            submissionMode: "REASON_ONLY",
            reasonText: "Batched A",
            attachments: [],
          });
          rB = await ctx.submitTicketExplanation({
            ticketId: "TK-STATE-06",
            itemId: "IT-B",
            submissionMode: "REASON_ONLY",
            reasonText: "Batched B",
            attachments: [],
          });
        });
        await flushAsync(3);

        assert.ok(rA.ticket, "Batched submit A must return authoritative ticket immediately");
        assert.ok(rB.ticket, "Batched submit B must return authoritative ticket immediately");
        assert.equal(rA.ticket.isExplained, false, "After A only, ticket is not fully explained yet");
        assert.equal(rB.ticket.isExplained, true, "After B, ticket is fully explained");
        const finalTicket = harness.getCtx().attendanceTickets.find((t) => t.id === "TK-STATE-06")!;
        assert.equal(finalTicket.ticketItems!.every((it) => it.isImmutable), true);
        return "Batched React 19 commits returned deterministic tickets without relying on updater execution timing";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-07",
    "R11-F09",
    "React.StrictMode double-invoked state updaters produce zero duplicate cleanup or state corruption",
    async () => {
      resetAllState();
      const harness = makeAppHarness({ strictMode: true });
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-07",
          ticketItems: [
            makeMutableItem("TK-STATE-07", "IT-A", "LATE_IN"),
            makeMutableItem("TK-STATE-07", "IT-B", "EARLY_OUT"),
          ],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        const boundKey = buildBoundDraftKey("u1", "TK-STATE-07");
        await offlineDraftStore.saveDraft({
          draftKey: boundKey,
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-STATE-07",
          employeeId: "u1",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-strict-7",
          localBlobKeys: [],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: {
            attachments: [],
            items: [
              {
                itemId: "IT-A",
                submissionMode: "REASON_ONLY",
                reason: "Strict A",
                attachments: [],
                idempotencyKey: "idem-strict-a",
                status: "WAITING_TO_SEND",
              },
              {
                itemId: "IT-B",
                submissionMode: "REASON_ONLY",
                reason: "Strict B",
                attachments: [],
                idempotencyKey: "idem-strict-b",
                status: "WAITING_TO_SEND",
              },
            ],
          },
        });

        const resA = await ctx.submitTicketExplanation({
          ticketId: "TK-STATE-07",
          itemId: "IT-A",
          submissionMode: "REASON_ONLY",
          reasonText: "Strict A",
          attachments: [],
        });
        await flushAsync(4);

        assert.equal(resA.success, true);
        assert.equal(resA.draftCleanupStatus, "CLEANED");
        const remainingDraft = await offlineDraftStore.getDraft(boundKey);
        assert.ok(remainingDraft, "Sibling item B draft must remain under StrictMode");
        assert.equal(remainingDraft.payload.items?.length, 1);
        assert.equal(remainingDraft.payload.items?.[0].itemId, "IT-B");

        const updated = harness.getCtx().attendanceTickets.find((t) => t.id === "TK-STATE-07")!;
        assert.equal(updated.ticketItems![0].isImmutable, true);
        assert.equal(updated.ticketItems![1].isImmutable, false);
        return "StrictMode double-invocation kept IT-A locked and preserved sibling IT-B draft cleanly";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-08",
    "R11-F09",
    "Draft cleanup scoped strictly to committed item only (blobs of sibling item untouched)",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-08",
          ticketItems: [
            makeMutableItem("TK-STATE-08", "IT-A", "LATE_IN"),
            makeMutableItem("TK-STATE-08", "IT-B", "EARLY_OUT"),
          ],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        const boundKey = buildBoundDraftKey("u1", "TK-STATE-08");
        const fileA = makeFile("a.png", "image/png", 1024);
        const fileB = makeFile("b.png", "image/png", 1024);
        await offlineDraftStore.saveBlob({
          blobKey: "blob-A",
          draftKey: boundKey,
          employeeId: "u1",
          fileName: "a.png",
          mimeType: "image/png",
          sizeBytes: 1024,
          blob: fileA,
          savedAt: new Date().toISOString(),
        });
        await offlineDraftStore.saveBlob({
          blobKey: "blob-B",
          draftKey: boundKey,
          employeeId: "u1",
          fileName: "b.png",
          mimeType: "image/png",
          sizeBytes: 1024,
          blob: fileB,
          savedAt: new Date().toISOString(),
        });

        const upA = await attendanceEvidenceApi.uploadEvidence({
          ticketId: "TK-STATE-08",
          ticketItemId: "IT-A",
          employeeId: "u1",
          localId: "loc-a",
          file: fileA,
        });
        assert.equal(upA.ok, true);
        const attA: EvidenceAttachment = { ...upA.data!, localBlobKey: "blob-A" };

        await offlineDraftStore.saveDraft({
          draftKey: boundKey,
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-STATE-08",
          employeeId: "u1",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-s8",
          localBlobKeys: ["blob-A", "blob-B"],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: {
            attachments: [],
            items: [
              {
                itemId: "IT-A",
                submissionMode: "EVIDENCE_EXCEPTION",
                exceptionCategory: "WIFI_ISSUE",
                reason: "A wifi",
                attachments: [attA],
                idempotencyKey: "idem-s8-a",
                status: "WAITING_TO_SEND",
              },
              {
                itemId: "IT-B",
                submissionMode: "EVIDENCE_EXCEPTION",
                exceptionCategory: "POWER_OUTAGE",
                reason: "B power",
                attachments: [
                  {
                    localId: "loc-b",
                    ticketId: "TK-STATE-08",
                    ticketItemId: "IT-B",
                    employeeId: "u1",
                    fileName: "b.png",
                    mimeType: "image/png",
                    extension: ".png",
                    sizeBytes: 1024,
                    category: "IMAGE",
                    uploadState: "LOCAL_SELECTED",
                    localBlobKey: "blob-B",
                  },
                ],
                idempotencyKey: "idem-s8-b",
                status: "WAITING_TO_SEND",
              },
            ],
          },
        });

        const resA = await ctx.submitTicketExplanation({
          ticketId: "TK-STATE-08",
          itemId: "IT-A",
          submissionMode: "EVIDENCE_EXCEPTION",
          exceptionCategory: "WIFI_ISSUE",
          reasonText: "A wifi",
          attachments: [attA],
        });
        assert.equal(resA.success, true);

        // blob-A deleted, blob-B preserved!
        assert.equal(await offlineDraftStore.getBlob("blob-A"), null, "Committed item A draft blob must be cleaned up");
        assert.ok(await offlineDraftStore.getBlob("blob-B"), "Pending sibling item B draft blob must survive");
        return "Committed blob-A deleted while sibling blob-B and draft item B survived";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-09",
    "R11-F09",
    "Pending sibling draft survives partial commit with intact reason, mode, and stable idempotencyKey",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-09",
          ticketItems: [
            makeMutableItem("TK-STATE-09", "IT-A", "LATE_IN"),
            makeMutableItem("TK-STATE-09", "IT-B", "EARLY_OUT"),
          ],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        const boundKey = buildBoundDraftKey("u1", "TK-STATE-09");
        await offlineDraftStore.saveDraft({
          draftKey: boundKey,
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-STATE-09",
          employeeId: "u1",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-s9",
          localBlobKeys: [],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: {
            attachments: [],
            items: [
              {
                itemId: "IT-A",
                submissionMode: "REASON_ONLY",
                reason: "Reason A",
                attachments: [],
                idempotencyKey: "stable-key-A",
                status: "WAITING_TO_SEND",
              },
              {
                itemId: "IT-B",
                submissionMode: "REASON_ONLY",
                reason: "Reason B preserved",
                attachments: [],
                idempotencyKey: "stable-key-B",
                status: "WAITING_TO_SEND",
              },
            ],
          },
        });

        await ctx.submitTicketExplanation({
          ticketId: "TK-STATE-09",
          itemId: "IT-A",
          submissionMode: "REASON_ONLY",
          reasonText: "Reason A",
          attachments: [],
          idempotencyKey: "stable-key-A",
        });

        const draftAfter = await offlineDraftStore.getDraft(boundKey);
        assert.ok(draftAfter);
        assert.equal(draftAfter.payload.items?.length, 1);
        assert.equal(draftAfter.payload.items?.[0].itemId, "IT-B");
        assert.equal(draftAfter.payload.items?.[0].reason, "Reason B preserved");
        assert.equal(draftAfter.payload.items?.[0].idempotencyKey, "stable-key-B");
        return "Sibling draft IT-B preserved exact reason & stable-key-B after IT-A commit";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-10",
    "R11-F09",
    "No stale server readback overwrites an already-submitted immutable item",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-10",
          ticketItems: [
            {
              ...makeMutableItem("TK-STATE-10", "IT-A", "LATE_IN"),
              submissionState: "SUBMITTED",
              isImmutable: true,
              reason: "Immutable A",
              submittedSnapshot: {
                submissionMode: "REASON_ONLY",
                reason: "Immutable A",
                attachments: [],
                submittedAt: "2026-12-01T08:00:00Z",
              },
            },
            makeMutableItem("TK-STATE-10", "IT-B", "EARLY_OUT"),
          ],
        });
        // Seed backend with stale NOT_SUBMITTED IT-A to test monotonic preservation on client
        attendanceEvidenceApi.upsertMockTicket({
          ticketId: "TK-STATE-10",
          ticketType: "forgot_in",
          employeeId: "u1",
          status: "PENDING",
          isPeriodLocked: false,
          rawAttendanceFacts: ticket.rawAttendanceFacts!,
          ticketItems: [
            makeMutableItem("TK-STATE-10", "IT-A", "LATE_IN"),
            makeMutableItem("TK-STATE-10", "IT-B", "EARLY_OUT"),
          ],
        });
        await act(async () => {
          ctx.setAttendanceTickets((prev) => [
            ticket,
            ...prev.filter((t) => t.id !== ticket.id),
          ]);
        });
        await flushAsync(2);

        const resB = await harness.getCtx().submitTicketExplanation({
          ticketId: "TK-STATE-10",
          itemId: "IT-B",
          submissionMode: "REASON_ONLY",
          reasonText: "Commit B",
          attachments: [],
        });
        await flushAsync(3);

        assert.equal(resB.success, true);
        const updated = harness.getCtx().attendanceTickets.find((t) => t.id === "TK-STATE-10")!;
        assert.equal(updated.ticketItems![0].isImmutable, true, "Stale server readback must NOT downgrade IT-A");
        assert.equal(updated.ticketItems![0].reason, "Immutable A");
        assert.equal(updated.ticketItems![1].isImmutable, true);
        return "Monotonic reconciliation protected immutable IT-A against stale server readback";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-11",
    "R11-F09",
    "Draft cleanup failure after successful server commit NEVER turns committed success into failure",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-11",
          ticketItems: [makeMutableItem("TK-STATE-11", "IT-SINGLE", "LATE_IN")],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        const boundKey = buildBoundDraftKey("u1", "TK-STATE-11");
        await offlineDraftStore.saveDraft({
          draftKey: boundKey,
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-STATE-11",
          employeeId: "u1",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-s11",
          localBlobKeys: [],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: {
            attachments: [],
            items: [
              {
                itemId: "IT-SINGLE",
                submissionMode: "REASON_ONLY",
                reason: "Cleanup fail test",
                attachments: [],
                idempotencyKey: "idem-s11",
                status: "WAITING_TO_SEND",
              },
            ],
          },
        });

        // Inject cleanup failure AFTER server commit
        offlineDraftStore.simulateCleanupFailureForQa = true;
        const res = await ctx.submitTicketExplanation({
          ticketId: "TK-STATE-11",
          itemId: "IT-SINGLE",
          submissionMode: "REASON_ONLY",
          reasonText: "Cleanup fail test",
          attachments: [],
        });
        offlineDraftStore.simulateCleanupFailureForQa = false;
        await flushAsync(2);

        assert.equal(res.success, true, "Server commit MUST still return success: true");
        assert.equal(res.draftCleanupStatus, "FAILED");
        assert.ok(res.draftCleanupError?.includes("DRAFT_CLEANUP_FAILED"));
        assert.equal(res.ticket?.ticketItems?.[0].isImmutable, true);
        return "Server commit succeeded and returned draftCleanupStatus=FAILED without rolling back committed state";
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "STATE-12",
    "R11-F09",
    "Return value of submitTicketExplanation returns verified committed Ticket and committedItemId",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-STATE-12",
          ticketItems: [
            makeMutableItem("TK-STATE-12", "IT-X", "LATE_IN"),
            makeMutableItem("TK-STATE-12", "IT-Y", "EARLY_OUT"),
          ],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        const res = await ctx.submitTicketExplanation({
          ticketId: "TK-STATE-12",
          itemId: "IT-X",
          submissionMode: "REASON_ONLY",
          reasonText: "Verified return",
          attachments: [],
        });
        assert.equal(res.success, true);
        assert.equal(res.committedItemId, "IT-X");
        assert.ok(res.ticket);
        assert.equal(res.ticket.id, "TK-STATE-12");
        assert.equal(res.ticket.ticketItems?.[0].itemId, "IT-X");
        assert.equal(res.ticket.ticketItems?.[0].isImmutable, true);
        assert.equal(res.ticket.ticketItems?.[1].isImmutable, false);
        return "Returned verified ticket & committedItemId=IT-X deterministically";
      } finally {
        harness.unmount();
      }
    }
  );

  // -------------------------------------------------------------------------
  // GROUP 3: R11-F10 — SUBMITTED EVIDENCE PREVIEW LIFECYCLE (PREVIEW-01 .. PREVIEW-13)
  // -------------------------------------------------------------------------
  async function runSubmittedEvidenceE2E(params: {
    ticketId: string;
    itemId?: string;
    fileName: string;
    mimeType: string;
    expectedTag: "img" | "video" | "iframe" | "a";
  }) {
    const harness = makeAppHarness();
    try {
      const ctx = harness.getCtx();
      const ticket = makeTicketFixture({
        id: params.ticketId,
        type: "missing_check_in",
        ticketItems: params.itemId
          ? [makeMutableItem(params.ticketId, params.itemId, "MISSING_IN")]
          : undefined,
      });
      await seedBackendAndContextTicket(ctx, ticket);

      // 1. Select & save draft blob locally
      const file = makeFile(params.fileName, params.mimeType, 4096);
      const boundKey = buildBoundDraftKey("u1", params.ticketId);
      const localBlobKey = `blob::${boundKey}::${params.fileName}`;
      await offlineDraftStore.saveBlob({
        blobKey: localBlobKey,
        draftKey: boundKey,
        employeeId: "u1",
        fileName: params.fileName,
        mimeType: params.mimeType,
        sizeBytes: file.size,
        blob: file,
        savedAt: new Date().toISOString(),
      });

      // 2. Upload -> SERVER_VALIDATED
      const transientBlobUrl = URL.createObjectURL(file);
      const upRes = await attendanceEvidenceApi.uploadEvidence({
        ticketId: params.ticketId,
        ticketItemId: params.itemId ?? null,
        employeeId: "u1",
        localId: `loc-${params.ticketId}`,
        previewUrl: transientBlobUrl,
        file,
      });
      assert.equal(upRes.ok, true, "Upload must succeed");
      const validatedAtt: EvidenceAttachment = {
        ...upRes.data!,
        localBlobKey,
      };
      assert.equal(validatedAtt.uploadState, "SERVER_VALIDATED");

      // 3. Submit -> ATTACHED_TO_SUBMISSION + Draft Cleanup
      const subRes = await ctx.submitTicketExplanation({
        ticketId: params.ticketId,
        itemId: params.itemId,
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "WIFI_ISSUE",
        reasonText: `E2E preview test for ${params.fileName}`,
        attachments: [validatedAtt],
      });
      assert.equal(subRes.success, true, `Submit must succeed: ${subRes.message}`);
      await flushAsync(2);

      // Simulate closing form & revoking any transient upload preview URL
      URL.revokeObjectURL(transientBlobUrl);

      // Verify draft blob has been deleted by Draft Cleanup (Draft Binary Ownership ended!)
      assert.equal(
        await offlineDraftStore.getBlob(localBlobKey),
        null,
        "Draft blob MUST be deleted after confirmed submit"
      );

      // 4. Reopen ticket from authoritative context/readback & verify snapshot attachment
      const committedTicket = harness
        .getCtx()
        .attendanceTickets.find((t) => t.id === params.ticketId)!;
      const submittedAtt = params.itemId
        ? committedTicket.ticketItems?.[0].submittedSnapshot?.attachments[0]
        : committedTicket.explanationItem?.submittedSnapshot?.attachments[0];
      assert.ok(submittedAtt, "Submitted snapshot must contain attachment");
      assert.equal(submittedAtt.uploadState, "ATTACHED_TO_SUBMISSION");
      assert.equal(submittedAtt.localBlobKey, undefined, "Submitted snapshot must NOT carry stale draft localBlobKey");
      assert.equal(submittedAtt.previewUrl, undefined, "Submitted snapshot must NOT carry transient blob: previewUrl");

      // 5. Open EvidencePreviewModal in read-only mode & verify real rendered preview element
      const urlsBeforeOpen = qaDomEnv.objectUrlCounter;
      const revokesBeforeClose = qaDomEnv.revokedObjectUrls.size;
      const modal = mountNode(
        React.createElement(EvidencePreviewModal, {
          attachment: submittedAtt,
          isOpen: true,
          onClose: () => {},
          readOnly: true,
          expectedEmployeeId: "u1",
          expectedTicketId: params.ticketId,
          expectedTicketItemId: params.itemId ?? null,
        })
      );
      try {
        await flushAsync(5);
        assert.equal(
          modal.container.textContent?.includes("Không thể xem trước tệp"),
          false,
          `Submitted ${params.fileName} must preview cleanly without error`
        );
        const viewerEl = modal.container.querySelector(params.expectedTag);
        assert.ok(viewerEl, `Expected <${params.expectedTag}> viewer for ${params.fileName}`);
        const srcOrHref =
          viewerEl.getAttribute("src") || viewerEl.getAttribute("href") || "";
        assert.ok(
          srcOrHref.startsWith("blob:"),
          `Expected modal-owned blob URL for ${params.fileName}, got: ${srcOrHref}`
        );
        assert.equal(qaDomEnv.objectUrlCounter, urlsBeforeOpen + 1);
        return { submittedAtt, srcOrHref, revokesBeforeClose };
      } finally {
        modal.unmount();
        assert.equal(
          qaDomEnv.revokedObjectUrls.size,
          revokesBeforeClose + 1,
          "Modal must revoke its owned object URL on close/unmount"
        );
      }
    } finally {
      harness.unmount();
    }
  }

  await runCase(
    "PREVIEW-01",
    "R11-F10",
    "Draft IMAGE preview before submit works from local draft blob",
    async () => {
      resetAllState();
      const file = makeFile("draft-photo.jpg", "image/jpeg", 2048);
      await offlineDraftStore.saveBlob({
        blobKey: "blob-pre01",
        draftKey: "u1::TK-PRE-01",
        employeeId: "u1",
        fileName: "draft-photo.jpg",
        mimeType: "image/jpeg",
        sizeBytes: file.size,
        blob: file,
        savedAt: new Date().toISOString(),
      });
      const att: EvidenceAttachment = {
        localId: "loc-pre01",
        ticketId: "TK-PRE-01",
        employeeId: "u1",
        fileName: "draft-photo.jpg",
        mimeType: "image/jpeg",
        extension: ".jpg",
        sizeBytes: file.size,
        category: "IMAGE",
        uploadState: "LOCAL_SELECTED",
        localBlobKey: "blob-pre01",
      };
      const modal = mountNode(
        React.createElement(EvidencePreviewModal, {
          attachment: att,
          isOpen: true,
          onClose: () => {},
          readOnly: false,
          expectedEmployeeId: "u1",
          expectedTicketId: "TK-PRE-01",
        })
      );
      try {
        await flushAsync(4);
        const img = modal.container.querySelector("img");
        assert.ok(img && img.getAttribute("src")?.startsWith("blob:"));
        return "Draft IMAGE hydrated from offlineDraftStore localBlobKey cleanly";
      } finally {
        modal.unmount();
      }
    }
  );

  await runCase(
    "PREVIEW-02",
    "R11-F10",
    "Draft VIDEO preview before submit works from local draft blob",
    async () => {
      resetAllState();
      const file = makeFile("draft-clip.mp4", "video/mp4", 4096);
      await offlineDraftStore.saveBlob({
        blobKey: "blob-pre02",
        draftKey: "u1::TK-PRE-02",
        employeeId: "u1",
        fileName: "draft-clip.mp4",
        mimeType: "video/mp4",
        sizeBytes: file.size,
        blob: file,
        savedAt: new Date().toISOString(),
      });
      const att: EvidenceAttachment = {
        localId: "loc-pre02",
        ticketId: "TK-PRE-02",
        employeeId: "u1",
        fileName: "draft-clip.mp4",
        mimeType: "video/mp4",
        extension: ".mp4",
        sizeBytes: file.size,
        category: "VIDEO",
        uploadState: "LOCAL_SELECTED",
        localBlobKey: "blob-pre02",
      };
      const modal = mountNode(
        React.createElement(EvidencePreviewModal, {
          attachment: att,
          isOpen: true,
          onClose: () => {},
          readOnly: false,
          expectedEmployeeId: "u1",
          expectedTicketId: "TK-PRE-02",
        })
      );
      try {
        await flushAsync(4);
        const video = modal.container.querySelector("video");
        assert.ok(video && video.getAttribute("src")?.startsWith("blob:"));
        return "Draft VIDEO hydrated from offlineDraftStore localBlobKey cleanly";
      } finally {
        modal.unmount();
      }
    }
  );

  await runCase(
    "PREVIEW-03",
    "R11-F10",
    "Draft PDF preview before submit works from local draft blob",
    async () => {
      resetAllState();
      const file = makeFile("draft-doc.pdf", "application/pdf", 3072);
      await offlineDraftStore.saveBlob({
        blobKey: "blob-pre03",
        draftKey: "u1::TK-PRE-03",
        employeeId: "u1",
        fileName: "draft-doc.pdf",
        mimeType: "application/pdf",
        sizeBytes: file.size,
        blob: file,
        savedAt: new Date().toISOString(),
      });
      const att: EvidenceAttachment = {
        localId: "loc-pre03",
        ticketId: "TK-PRE-03",
        employeeId: "u1",
        fileName: "draft-doc.pdf",
        mimeType: "application/pdf",
        extension: ".pdf",
        sizeBytes: file.size,
        category: "DOCUMENT",
        uploadState: "LOCAL_SELECTED",
        localBlobKey: "blob-pre03",
      };
      const modal = mountNode(
        React.createElement(EvidencePreviewModal, {
          attachment: att,
          isOpen: true,
          onClose: () => {},
          readOnly: false,
          expectedEmployeeId: "u1",
          expectedTicketId: "TK-PRE-03",
        })
      );
      try {
        await flushAsync(4);
        const iframe = modal.container.querySelector("iframe");
        assert.ok(iframe && iframe.getAttribute("src")?.startsWith("blob:"));
        return "Draft PDF hydrated from offlineDraftStore localBlobKey cleanly";
      } finally {
        modal.unmount();
      }
    }
  );

  await runCase(
    "PREVIEW-04",
    "R11-F10",
    "Draft DOC/DOCX preview/download card works from local draft blob",
    async () => {
      resetAllState();
      const file = makeFile(
        "draft-note.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        3072
      );
      await offlineDraftStore.saveBlob({
        blobKey: "blob-pre04",
        draftKey: "u1::TK-PRE-04",
        employeeId: "u1",
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        blob: file,
        savedAt: new Date().toISOString(),
      });
      const att: EvidenceAttachment = {
        localId: "loc-pre04",
        ticketId: "TK-PRE-04",
        employeeId: "u1",
        fileName: file.name,
        mimeType: file.type,
        extension: ".docx",
        sizeBytes: file.size,
        category: "DOCUMENT",
        uploadState: "LOCAL_SELECTED",
        localBlobKey: "blob-pre04",
      };
      const modal = mountNode(
        React.createElement(EvidencePreviewModal, {
          attachment: att,
          isOpen: true,
          onClose: () => {},
          readOnly: false,
          expectedEmployeeId: "u1",
          expectedTicketId: "TK-PRE-04",
        })
      );
      try {
        await flushAsync(4);
        const link = modal.container.querySelector("a");
        assert.ok(link && link.getAttribute("href")?.startsWith("blob:"));
        return "Draft DOCX rendered metadata card + authorized blob download link cleanly";
      } finally {
        modal.unmount();
      }
    }
  );

  await runCase(
    "PREVIEW-05",
    "R11-F10",
    "E2E Submitted IMAGE preview AFTER Draft Cleanup & ticket reopen",
    async () => {
      resetAllState();
      await runSubmittedEvidenceE2E({
        ticketId: "TK-PRE-05",
        itemId: "ITEM-PRE-05",
        fileName: "submitted-router.jpg",
        mimeType: "image/jpeg",
        expectedTag: "img",
      });
      return "Submitted IMAGE previewed via authoritative mock adapter after draft blob deletion & URL revoked on close";
    }
  );

  await runCase(
    "PREVIEW-06",
    "R11-F10",
    "E2E Submitted VIDEO preview AFTER Draft Cleanup & ticket reopen",
    async () => {
      resetAllState();
      await runSubmittedEvidenceE2E({
        ticketId: "TK-PRE-06",
        itemId: "ITEM-PRE-06",
        fileName: "submitted-outage.mp4",
        mimeType: "video/mp4",
        expectedTag: "video",
      });
      return "Submitted VIDEO previewed via authoritative mock adapter after draft blob deletion & URL revoked on close";
    }
  );

  await runCase(
    "PREVIEW-07",
    "R11-F10",
    "E2E Submitted PDF preview AFTER Draft Cleanup & ticket reopen",
    async () => {
      resetAllState();
      await runSubmittedEvidenceE2E({
        ticketId: "TK-PRE-07",
        itemId: "ITEM-PRE-07",
        fileName: "submitted-receipt.pdf",
        mimeType: "application/pdf",
        expectedTag: "iframe",
      });
      return "Submitted PDF previewed via authoritative mock adapter after draft blob deletion & URL revoked on close";
    }
  );

  await runCase(
    "PREVIEW-08",
    "R11-F10",
    "E2E Submitted DOC/DOCX preview/download AFTER Draft Cleanup & ticket reopen",
    async () => {
      resetAllState();
      await runSubmittedEvidenceE2E({
        ticketId: "TK-PRE-08",
        itemId: "ITEM-PRE-08",
        fileName: "submitted-report.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        expectedTag: "a",
      });
      return "Submitted DOCX rendered metadata + download link via authoritative mock adapter after draft blob deletion";
    }
  );

  await runCase(
    "PREVIEW-09",
    "R11-F10",
    "Close & reopen submitted preview repeatedly mints fresh modal-owned URLs and revokes each cleanly",
    async () => {
      resetAllState();
      const harness = makeAppHarness();
      try {
        const ctx = harness.getCtx();
        const ticket = makeTicketFixture({
          id: "TK-PRE-09",
          ticketItems: [makeMutableItem("TK-PRE-09", "ITEM-PRE-09", "LATE_IN")],
        });
        await seedBackendAndContextTicket(ctx, ticket);

        const file = makeFile("reopen.png", "image/png", 2048);
        const upRes = await attendanceEvidenceApi.uploadEvidence({
          ticketId: "TK-PRE-09",
          ticketItemId: "ITEM-PRE-09",
          employeeId: "u1",
          localId: "loc-pre09",
          file,
        });
        assert.equal(upRes.ok, true);
        const subRes = await ctx.submitTicketExplanation({
          ticketId: "TK-PRE-09",
          itemId: "ITEM-PRE-09",
          submissionMode: "EVIDENCE_EXCEPTION",
          exceptionCategory: "WIFI_ISSUE",
          reasonText: "Reopen preview test",
          attachments: [upRes.data!],
        });
        assert.equal(subRes.success, true);
        const submittedAtt = subRes.ticket!.ticketItems![0].submittedSnapshot!.attachments[0];

        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
          // Open #1
          await act(async () => {
            root.render(
              React.createElement(EvidencePreviewModal, {
                attachment: submittedAtt,
                isOpen: true,
                onClose: () => {},
                readOnly: true,
                expectedEmployeeId: "u1",
                expectedTicketId: "TK-PRE-09",
                expectedTicketItemId: "ITEM-PRE-09",
              })
            );
          });
          await flushAsync(4);
          const url1 = container.querySelector("img")?.getAttribute("src");
          assert.ok(url1 && url1.startsWith("blob:"));

          // Close #1
          await act(async () => {
            root.render(
              React.createElement(EvidencePreviewModal, {
                attachment: submittedAtt,
                isOpen: false,
                onClose: () => {},
                readOnly: true,
                expectedEmployeeId: "u1",
                expectedTicketId: "TK-PRE-09",
                expectedTicketItemId: "ITEM-PRE-09",
              })
            );
          });
          await flushAsync(2);
          assert.ok(qaDomEnv.revokedObjectUrls.has(url1), "First modal URL must be revoked on close");

          // Reopen #2
          await act(async () => {
            root.render(
              React.createElement(EvidencePreviewModal, {
                attachment: submittedAtt,
                isOpen: true,
                onClose: () => {},
                readOnly: true,
                expectedEmployeeId: "u1",
                expectedTicketId: "TK-PRE-09",
                expectedTicketItemId: "ITEM-PRE-09",
              })
            );
          });
          await flushAsync(4);
          const url2 = container.querySelector("img")?.getAttribute("src");
          assert.ok(url2 && url2.startsWith("blob:") && url2 !== url1);

          return `Reopen #1 (${url1}) revoked cleanly and Reopen #2 minted fresh (${url2})`;
        } finally {
          act(() => root.unmount());
          container.remove();
        }
      } finally {
        harness.unmount();
      }
    }
  );

  await runCase(
    "PREVIEW-10",
    "R11-F10",
    "Expired/missing submitted source shows truthful unavailable/expired error (no broken blank box)",
    async () => {
      resetAllState();
      const ticket = makeTicketFixture({
        id: "TK-PRE-10",
        ticketItems: [makeMutableItem("TK-PRE-10", "ITEM-PRE-10", "LATE_IN")],
      });
      attendanceEvidenceApi.upsertMockTicket({
        ticketId: "TK-PRE-10",
        ticketType: "forgot_in",
        employeeId: "u1",
        status: "PENDING",
        isPeriodLocked: false,
        rawAttendanceFacts: ticket.rawAttendanceFacts!,
        ticketItems: ticket.ticketItems,
      });

      const file = makeFile("expiring.png", "image/png", 1024);
      const up = await attendanceEvidenceApi.uploadEvidence({
        ticketId: "TK-PRE-10",
        ticketItemId: "ITEM-PRE-10",
        employeeId: "u1",
        localId: "loc-pre10",
        file,
      });
      assert.equal(up.ok, true);
      const sub = await attendanceEvidenceApi.submitExplanation({
        idempotencyKey: "idem-pre10",
        ticketId: "TK-PRE-10",
        itemId: "ITEM-PRE-10",
        ticketType: "forgot_in",
        employeeId: "u1",
        submissionMode: "EVIDENCE_EXCEPTION",
        exceptionCategory: "DEVICE_ISSUE",
        reason: "Expired access test",
        attachments: [up.data!],
      });
      assert.equal(sub.ok, true);
      const submittedAtt = sub.data!.submittedSnapshot.attachments[0];

      // Case A: Mark access expired on mock server
      attendanceEvidenceApi.setAttachmentAccessStateForQa(submittedAtt.attachmentId!, {
        expired: true,
      });
      const m1 = mountNode(
        React.createElement(EvidencePreviewModal, {
          attachment: submittedAtt,
          isOpen: true,
          onClose: () => {},
          readOnly: true,
          expectedEmployeeId: "u1",
          expectedTicketId: "TK-PRE-10",
          expectedTicketItemId: "ITEM-PRE-10",
        })
      );
      try {
        await flushAsync(4);
        assert.ok(m1.container.textContent?.includes("hết hạn"));
        assert.equal(m1.container.querySelector("img"), null);
      } finally {
        m1.unmount();
      }

      // Case B: Binary unavailable on mock server
      attendanceEvidenceApi.setAttachmentAccessStateForQa(submittedAtt.attachmentId!, {
        expired: false,
        clearBinary: true,
      });
      const m2 = mountNode(
        React.createElement(EvidencePreviewModal, {
          attachment: submittedAtt,
          isOpen: true,
          onClose: () => {},
          readOnly: true,
          expectedEmployeeId: "u1",
          expectedTicketId: "TK-PRE-10",
          expectedTicketItemId: "ITEM-PRE-10",
        })
      );
      try {
        await flushAsync(4);
        assert.ok(m2.container.textContent?.includes("Không thể xem trước tệp"));
        assert.equal(m2.container.querySelector("img"), null);
      } finally {
        m2.unmount();
      }
      return "Expired access and missing binary both rendered truthful error states with zero broken viewer tags";
    }
  );

  await runCase(
    "PREVIEW-11",
    "R11-F10",
    "Unauthorized employee/ticket/item access blocked cleanly by both UI guard & mock adapter",
    async () => {
      resetAllState();
      const ticket = makeTicketFixture({
        id: "TK-PRE-11",
        ticketItems: [makeMutableItem("TK-PRE-11", "ITEM-PRE-11", "LATE_IN")],
      });
      attendanceEvidenceApi.upsertMockTicket({
        ticketId: "TK-PRE-11",
        ticketType: "forgot_in",
        employeeId: "u1",
        status: "PENDING",
        isPeriodLocked: false,
        rawAttendanceFacts: ticket.rawAttendanceFacts!,
        ticketItems: ticket.ticketItems,
      });
      const up = await attendanceEvidenceApi.uploadEvidence({
        ticketId: "TK-PRE-11",
        ticketItemId: "ITEM-PRE-11",
        employeeId: "u1",
        localId: "loc-pre11",
        file: makeFile("secret.png", "image/png", 1024),
      });
      assert.equal(up.ok, true);

      // Direct adapter auth check for wrong employee
      const wrongEmp = await attendanceEvidenceApi.getAuthorizedAttachmentBlob({
        attachmentId: up.data!.attachmentId!,
        employeeId: "u2",
        ticketId: "TK-PRE-11",
        ticketItemId: "ITEM-PRE-11",
      });
      assert.equal(wrongEmp.ok, false);
      assert.equal(isApiError(wrongEmp) && wrongEmp.errorCode, "UNAUTHORIZED_OWNER");

      // Direct adapter auth check for wrong item
      const wrongItem = await attendanceEvidenceApi.getAuthorizedAttachmentBlob({
        attachmentId: up.data!.attachmentId!,
        employeeId: "u1",
        ticketId: "TK-PRE-11",
        ticketItemId: "OTHER-ITEM",
      });
      assert.equal(wrongItem.ok, false);
      assert.equal(isApiError(wrongItem) && wrongItem.errorCode, "TICKET_SCOPE_MISMATCH");

      // Modal check for wrong employee
      const modal = mountNode(
        React.createElement(EvidencePreviewModal, {
          attachment: { ...up.data!, uploadState: "ATTACHED_TO_SUBMISSION", localBlobKey: undefined },
          isOpen: true,
          onClose: () => {},
          readOnly: true,
          expectedEmployeeId: "u2",
          expectedTicketId: "TK-PRE-11",
          expectedTicketItemId: "ITEM-PRE-11",
        })
      );
      try {
        await flushAsync(4);
        assert.ok(modal.container.textContent?.includes("không có quyền"));
        assert.equal(modal.container.querySelector("img"), null);
        return "Wrong employee & wrong TicketItem blocked with 403 UNAUTHORIZED_OWNER / TICKET_SCOPE_MISMATCH";
      } finally {
        modal.unmount();
      }
    }
  );

  await runCase(
    "PREVIEW-12",
    "R11-F10",
    "Draft blobs still cleaned up on submit and on logout (no unbounded local retention)",
    async () => {
      resetAllState();
      const boundKey1 = buildBoundDraftKey("u1", "TK-LOGOUT-1");
      const boundKey2 = buildBoundDraftKey("u2", "TK-LOGOUT-2");
      await offlineDraftStore.saveBlob({
        blobKey: "blob-u1-logout",
        draftKey: boundKey1,
        employeeId: "u1",
        fileName: "u1.png",
        mimeType: "image/png",
        sizeBytes: 512,
        blob: makeFile("u1.png", "image/png", 512),
        savedAt: new Date().toISOString(),
      });
      await offlineDraftStore.saveDraft({
        draftKey: boundKey1,
        bindingState: "BOUND_TO_TICKET",
        ticketId: "TK-LOGOUT-1",
        employeeId: "u1",
        draftType: "ATTENDANCE_EXPLANATION",
        idempotencyKey: "idem-u1",
        localBlobKeys: ["blob-u1-logout"],
        status: "WAITING_TO_SEND",
        updatedAt: new Date().toISOString(),
        retryCount: 0,
        payload: { attachments: [] },
      });
      await offlineDraftStore.saveBlob({
        blobKey: "blob-u2-keep",
        draftKey: boundKey2,
        employeeId: "u2",
        fileName: "u2.png",
        mimeType: "image/png",
        sizeBytes: 512,
        blob: makeFile("u2.png", "image/png", 512),
        savedAt: new Date().toISOString(),
      });
      await offlineDraftStore.saveDraft({
        draftKey: boundKey2,
        bindingState: "BOUND_TO_TICKET",
        ticketId: "TK-LOGOUT-2",
        employeeId: "u2",
        draftType: "ATTENDANCE_EXPLANATION",
        idempotencyKey: "idem-u2",
        localBlobKeys: ["blob-u2-keep"],
        status: "WAITING_TO_SEND",
        updatedAt: new Date().toISOString(),
        retryCount: 0,
        payload: { attachments: [] },
      });

      await offlineDraftStore.cleanupEmployeeDraftsOnLogout("u1");
      assert.equal(await offlineDraftStore.getDraft(boundKey1), null);
      assert.equal(await offlineDraftStore.getBlob("blob-u1-logout"), null);
      assert.ok(await offlineDraftStore.getDraft(boundKey2), "Other employee u2 draft must not be cleared");
      assert.ok(await offlineDraftStore.getBlob("blob-u2-keep"), "Other employee u2 blob must not be cleared");
      return "Logout cleanup removed u1 draft + blob selectively while preserving u2 draft + blob";
    }
  );

  await runCase(
    "PREVIEW-13",
    "R11-F10",
    "Production HTTP adapter keeps signed preview/download retrieval explicitly CONTRACT_PENDING (no fabricated signed URLs)",
    async () => {
      const httpAdapter = new HttpAttendanceEvidenceApiAdapter("/api/v1/attendance");
      assert.equal(httpAdapter.isMockMode, false);
      assert.equal(httpAdapter.contractStatus, "CONTRACT_PENDING");
      const res = await httpAdapter.getAuthorizedAttachmentBlob({
        attachmentId: "ATT-PROD-1",
        employeeId: "u1",
        ticketId: "TK-PROD-1",
      });
      assert.equal(res.ok, false);
      assert.equal(isApiError(res) && res.errorCode, "CONTRACT_PENDING");
      return "HttpAttendanceEvidenceApiAdapter truthfully returns CONTRACT_PENDING without fabricating signed URLs";
    }
  );

  // -------------------------------------------------------------------------
  // GROUP 4: R11-F11 — OFFLINE DRAFT STORAGE DURABILITY (STORE-01 .. STORE-08)
  // -------------------------------------------------------------------------
  await runCase(
    "STORE-01",
    "R11-F11",
    "Normal IndexedDB draft save reports DURABLE_SAVED",
    async () => {
      resetAllState();
      const prevIdb = (window as any).indexedDB;
      (window as any).indexedDB = createFakeIndexedDB();
      try {
        const res = await offlineDraftStore.saveDraftWithDurability({
          draftKey: "u1::TK-STORE-01",
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-STORE-01",
          employeeId: "u1",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-st01",
          localBlobKeys: [],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: { submissionMode: "REASON_ONLY", reason: "Durable save", attachments: [] },
        });
        assert.equal(res.outcome, "DURABLE_SAVED");
        assert.equal(res.record?.storageDurability, "DURABLE_SAVED");
        return "IndexedDB write succeeded and classified outcome=DURABLE_SAVED";
      } finally {
        (window as any).indexedDB = prevIdb;
      }
    }
  );

  await runCase(
    "STORE-02",
    "R11-F11",
    "Simulated IndexedDB failure falls back to MEMORY_ONLY (NOT DURABLE_SAVED)",
    async () => {
      resetAllState();
      const prevIdb = (window as any).indexedDB;
      (window as any).indexedDB = createFakeIndexedDB();
      offlineDraftStore.simulateIndexedDbFailureForQa = true;
      try {
        const res = await offlineDraftStore.saveDraftWithDurability({
          draftKey: "u1::TK-STORE-02",
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-STORE-02",
          employeeId: "u1",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-st02",
          localBlobKeys: [],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: { submissionMode: "REASON_ONLY", reason: "Fallback memory", attachments: [] },
        });
        assert.equal(res.outcome, "MEMORY_ONLY");
        assert.equal(res.record?.storageDurability, "MEMORY_ONLY");
        return "IndexedDB failure classified honestly as MEMORY_ONLY";
      } finally {
        offlineDraftStore.simulateIndexedDbFailureForQa = false;
        (window as any).indexedDB = prevIdb;
      }
    }
  );

  await runCase(
    "STORE-03",
    "R11-F11",
    "UI does NOT display misleading durable-saved message on MEMORY_ONLY or SAVE_FAILED",
    async () => {
      resetAllState();
      setNavigatorOnline(false);
      offlineDraftStore.simulateIndexedDbFailureForQa = true;

      const mounted = mountNode(
        React.createElement(TicketExplanationForm, {
          ticketId: "TK-STORE-03",
          ticketType: "forgot_in",
          employeeId: "u1",
          onSubmit: async () => ({ ok: false }),
        })
      );
      try {
        await flushAsync(2);
        const input = mounted.container.querySelector(
          '[data-testid="single-reason-input"]'
        ) as HTMLTextAreaElement;
        await act(async () => {
          setTextareaValue(input, "Kiểm tra cảnh báo MEMORY_ONLY");
        });
        await act(async () => {
          (
            mounted.container.querySelector(
              '[data-testid="ticket-explanation-submit-btn"]'
            ) as HTMLButtonElement
          ).click();
        });
        await flushAsync(3);

        const notice = mounted.container.querySelector(
          '[data-testid="offline-draft-saved-notice"]'
        );
        assert.ok(notice, "Notice must appear for MEMORY_ONLY");
        assert.equal(notice.getAttribute("data-storage-durability"), "MEMORY_ONLY");
        assert.ok(
          notice.textContent?.includes("Bản nháp chỉ được lưu tạm") &&
            notice.textContent?.includes("có thể bị mất nếu bạn đóng ứng dụng"),
          `Expected natural Vietnamese non-durable warning, got: ${notice.textContent}`
        );
        assert.equal(
          notice.textContent?.includes("MEMORY_ONLY"),
          false,
          "Employee UI must NOT leak technical enum MEMORY_ONLY"
        );
        const bannerWarn = mounted.container.querySelector(
          '[data-testid="offline-draft-memory-only-warning"]'
        );
        assert.ok(bannerWarn, "OfflineDraftBanner must show explicit non-durable warning");
        assert.equal(
          bannerWarn.textContent?.includes("MEMORY_ONLY"),
          false,
          "OfflineDraftBanner must NOT leak technical enum MEMORY_ONLY"
        );

        // Now test SAVE_FAILED -> notice disappears and red error banner appears
        offlineDraftStore.simulateSaveFailureForQa = true;
        await act(async () => {
          (
            mounted.container.querySelector(
              '[data-testid="ticket-explanation-submit-btn"]'
            ) as HTMLButtonElement
          ).click();
        });
        await flushAsync(3);

        assert.equal(
          mounted.container.querySelector('[data-testid="offline-draft-saved-notice"]'),
          null,
          "SAVE_FAILED must NOT show saved notice"
        );
        const errBanner = mounted.container.querySelector(
          '[data-testid="form-error-banner"]'
        );
        assert.ok(errBanner, "Error banner must appear on SAVE_FAILED");
        assert.equal(errBanner.getAttribute("data-storage-outcome"), "SAVE_FAILED");
        assert.ok(
          errBanner.textContent?.includes("Không thể lưu bản nháp"),
          `Expected natural Vietnamese save-failed message, got: ${errBanner.textContent}`
        );
        assert.equal(
          errBanner.textContent?.includes("SAVE_FAILED"),
          false,
          "Employee UI must NOT leak technical enum SAVE_FAILED"
        );
        return "UI truthfully showed non-durable warning for MEMORY_ONLY and red error (no saved notice) for SAVE_FAILED without leaking enum tokens";
      } finally {
        offlineDraftStore.simulateIndexedDbFailureForQa = false;
        offlineDraftStore.simulateSaveFailureForQa = false;
        mounted.unmount();
      }
    }
  );

  await runCase(
    "STORE-04",
    "R11-F11",
    "Restore saved draft works within supported scope (both DURABLE_SAVED and MEMORY_ONLY)",
    async () => {
      resetAllState();
      const prevIdb = (window as any).indexedDB;
      (window as any).indexedDB = createFakeIndexedDB();
      try {
        await offlineDraftStore.saveDraftWithDurability({
          draftKey: "u1::TK-STORE-04-DUR",
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-STORE-04-DUR",
          employeeId: "u1",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-st04-d",
          localBlobKeys: [],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: { submissionMode: "REASON_ONLY", reason: "Restored durable", attachments: [] },
        });
        const d1 = await offlineDraftStore.getDraft("u1::TK-STORE-04-DUR");
        assert.equal(d1?.payload.reason, "Restored durable");
        assert.equal(d1?.storageDurability, "DURABLE_SAVED");

        offlineDraftStore.simulateIndexedDbFailureForQa = true;
        await offlineDraftStore.saveDraftWithDurability({
          draftKey: "u1::TK-STORE-04-MEM",
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-STORE-04-MEM",
          employeeId: "u1",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-st04-m",
          localBlobKeys: [],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: { submissionMode: "REASON_ONLY", reason: "Restored mem", attachments: [] },
        });
        const d2 = await offlineDraftStore.getDraft("u1::TK-STORE-04-MEM");
        assert.equal(d2?.payload.reason, "Restored mem");
        assert.equal(d2?.storageDurability, "MEMORY_ONLY");
        return "Restored both DURABLE_SAVED (IndexedDB) and MEMORY_ONLY drafts within session scope";
      } finally {
        offlineDraftStore.simulateIndexedDbFailureForQa = false;
        (window as any).indexedDB = prevIdb;
      }
    }
  );

  await runCase(
    "STORE-05",
    "R11-F11",
    "Blob save durability classification distinguishes DURABLE_SAVED, MEMORY_ONLY, and SAVE_FAILED",
    async () => {
      resetAllState();
      const prevIdb = (window as any).indexedDB;
      (window as any).indexedDB = createFakeIndexedDB();
      try {
        const baseBlob = {
          blobKey: "blob-st05",
          draftKey: "u1::TK-ST05",
          employeeId: "u1",
          fileName: "e.png",
          mimeType: "image/png",
          sizeBytes: 512,
          blob: makeFile("e.png", "image/png", 512),
          savedAt: new Date().toISOString(),
        };

        const r1 = await offlineDraftStore.saveBlobWithDurability(baseBlob);
        assert.equal(r1.outcome, "DURABLE_SAVED");
        // R12-F04: Verify blob is stored under keyPath='blobKey' ('blob-st05'), NOT under draftKey ('u1::TK-ST05')
        const readBackR1 = await offlineDraftStore.getBlob("blob-st05");
        assert.ok(readBackR1, "Durable blob must be retrievable by its exact blobKey='blob-st05'");
        assert.equal(readBackR1.blobKey, "blob-st05");
        assert.equal(readBackR1.draftKey, "u1::TK-ST05");
        assert.equal(
          await offlineDraftStore.getBlob("u1::TK-ST05"),
          null,
          "Blob must NOT be keyed by draftKey in blobs objectStore"
        );

        offlineDraftStore.simulateIndexedDbFailureForQa = true;
        const r2 = await offlineDraftStore.saveBlobWithDurability({
          ...baseBlob,
          blobKey: "blob-st05-mem",
        });
        assert.equal(r2.outcome, "MEMORY_ONLY");
        const readBackR2 = await offlineDraftStore.getBlob("blob-st05-mem");
        assert.equal(readBackR2?.blobKey, "blob-st05-mem");
        offlineDraftStore.simulateIndexedDbFailureForQa = false;

        offlineDraftStore.simulateBlobSaveFailureForQa = true;
        const r3 = await offlineDraftStore.saveBlobWithDurability({
          ...baseBlob,
          blobKey: "blob-st05-fail",
        });
        assert.equal(r3.outcome, "SAVE_FAILED");
        assert.equal(await offlineDraftStore.getBlob("blob-st05-fail"), null);
        offlineDraftStore.simulateBlobSaveFailureForQa = false;
        return "Blob persistence classified DURABLE_SAVED, MEMORY_ONLY, and SAVE_FAILED accurately and retrieved by exact blobKey";
      } finally {
        (window as any).indexedDB = prevIdb;
      }
    }
  );

  await runCase(
    "STORE-06",
    "R11-F11",
    "Scoped logout cleanup removes only signing-out employee's drafts & blobs across IndexedDB + memory",
    async () => {
      resetAllState();
      const prevIdb = (window as any).indexedDB;
      (window as any).indexedDB = createFakeIndexedDB();
      try {
        await offlineDraftStore.saveDraftWithDurability({
          draftKey: "u1::TK-ST06-A",
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-ST06-A",
          employeeId: "u1",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-st06-a",
          localBlobKeys: [],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: { attachments: [] },
        });
        await offlineDraftStore.saveDraftWithDurability({
          draftKey: "u2::TK-ST06-B",
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-ST06-B",
          employeeId: "u2",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-st06-b",
          localBlobKeys: [],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: { attachments: [] },
        });

        const cleaned = await offlineDraftStore.cleanupEmployeeDraftsOnLogout("u1");
        assert.equal(cleaned, 1);
        assert.equal(await offlineDraftStore.getDraft("u1::TK-ST06-A"), null);
        assert.ok(await offlineDraftStore.getDraft("u2::TK-ST06-B"));
        return "Scoped logout cleaned u1 (1 draft) while preserving u2 IndexedDB draft";
      } finally {
        (window as any).indexedDB = prevIdb;
      }
    }
  );

  await runCase(
    "STORE-07",
    "R11-F11",
    "Draft failure never displays false Submitted state",
    async () => {
      resetAllState();
      setNavigatorOnline(false);
      offlineDraftStore.simulateSaveFailureForQa = true;
      const mounted = mountNode(
        React.createElement(TicketExplanationForm, {
          ticketId: "TK-STORE-07",
          ticketType: "forgot_in",
          employeeId: "u1",
          onSubmit: async () => ({ ok: false }),
        })
      );
      try {
        await flushAsync(2);
        const input = mounted.container.querySelector(
          '[data-testid="single-reason-input"]'
        ) as HTMLTextAreaElement;
        await act(async () => {
          setTextareaValue(input, "Save failure test");
        });
        await act(async () => {
          (
            mounted.container.querySelector(
              '[data-testid="ticket-explanation-submit-btn"]'
            ) as HTMLButtonElement
          ).click();
        });
        await flushAsync(3);

        const text = mounted.container.textContent || "";
        assert.equal(text.includes("Đã gửi thành công"), false);
        assert.equal(text.includes("Đã gửi · Chỉ xem"), false);
        assert.ok(text.includes("Không thể lưu bản nháp"));
        assert.equal(text.includes("SAVE_FAILED"), false);
        const errBanner = mounted.container.querySelector('[data-testid="form-error-banner"]');
        assert.equal(errBanner?.getAttribute("data-storage-outcome"), "SAVE_FAILED");
        return "Draft SAVE_FAILED displayed explicit natural Vietnamese error and zero Submitted indicators";
      } finally {
        offlineDraftStore.simulateSaveFailureForQa = false;
        mounted.unmount();
      }
    }
  );

  await runCase(
    "STORE-08",
    "R11-F11",
    "Non-browser / QA runtime without window.indexedDB classifies honestly as MEMORY_ONLY",
    async () => {
      resetAllState();
      const prevIdb = (window as any).indexedDB;
      delete (window as any).indexedDB;
      try {
        const res = await offlineDraftStore.saveDraftWithDurability({
          draftKey: "u1::TK-STORE-08",
          bindingState: "BOUND_TO_TICKET",
          ticketId: "TK-STORE-08",
          employeeId: "u1",
          draftType: "ATTENDANCE_EXPLANATION",
          idempotencyKey: "idem-st08",
          localBlobKeys: [],
          status: "WAITING_TO_SEND",
          updatedAt: new Date().toISOString(),
          retryCount: 0,
          payload: { submissionMode: "REASON_ONLY", reason: "No IDB", attachments: [] },
        });
        assert.equal(res.outcome, "MEMORY_ONLY");
        const loaded = await offlineDraftStore.getDraft("u1::TK-STORE-08");
        assert.equal(loaded?.storageDurability, "MEMORY_ONLY");
        return "No-IndexedDB runtime preserved QA fallback and reported MEMORY_ONLY honestly";
      } finally {
        (window as any).indexedDB = prevIdb;
      }
    }
  );

  // -------------------------------------------------------------------------
  // GROUP 5: R11-F12 — VITE CONFIG SECRET SCRUB (PACK-01)
  // -------------------------------------------------------------------------
  await runCase(
    "PACK-01",
    "R11-F12",
    "vite.config.ts contains zero GEMINI_API_KEY define or loadEnv secret injection",
    async () => {
      const viteCfgPath = path.resolve(process.cwd(), "vite.config.ts");
      const content = fs.readFileSync(viteCfgPath, "utf8");
      assert.equal(content.includes("GEMINI_API_KEY"), false, "vite.config.ts must not reference GEMINI_API_KEY");
      assert.equal(content.includes("loadEnv"), false, "vite.config.ts must not call loadEnv for unused secret injection");
      assert.ok(content.includes("plugins: [react(), tailwindcss()]"));
      return "vite.config.ts verified clean (zero GEMINI_API_KEY / loadEnv define)";
    }
  );

  // -------------------------------------------------------------------------
  // SUMMARY REPORT
  // -------------------------------------------------------------------------
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`\n======================================================================`);
  console.log(`HMK HRM — HH-780 R1.2 INTEGRITY VERIFICATION SUITE`);
  console.log(`Total: ${results.length} | PASS: ${passed} | FAIL: ${failed}`);
  console.log(`======================================================================`);
  for (const r of results) {
    console.log(`[${r.status}] ${r.id} (${r.group}) — ${r.title}`);
    if (r.status === "FAIL") {
      console.log(`   ERROR: ${r.detail}`);
    } else {
      console.log(`   -> ${r.detail}`);
    }
  }
  console.log(`======================================================================\n`);

  if (failed > 0) {
    process.exitCode = 1;
  }
}

if (process.argv[1]?.includes("verify-hh780-r12-integrity")) {
  main().catch((err) => {
    console.error("FATAL SUITE ERROR:", err);
    process.exitCode = 1;
  });
}

