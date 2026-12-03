import "./setup-happy-dom";
import { happyWindow, qaDomEnv } from "./setup-happy-dom";
import React, { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createFakeIndexedDB } from "./verify-hh780-r12-integrity";
import { offlineDraftStore } from "../src/services/offlineDraftStore";
import { attendanceEvidenceApi } from "../src/services/attendanceEvidenceAdapter";
import { AppProvider, useApp, type AttendanceTicket } from "../src/context/AppContext";
import TicketExplanationForm from "../src/components/attendance-evidence/TicketExplanationForm";
import OfflineDraftBanner from "../src/components/attendance-evidence/OfflineDraftBanner";
import EvidenceUploader from "../src/components/attendance-evidence/EvidenceUploader";
import TravelClaimExceptionForm from "../src/components/attendance-evidence/TravelClaimExceptionForm";
import { EMPLOYEE_COPY } from "../src/lib/attendancePresentationLabels";
import { buildBoundDraftKey } from "../src/lib/evidenceValidation";
import type {
  AttendanceTicketItem,
  EvidenceAttachment,
  OfflineDraftItemPayload,
  OfflineDraftRecord,
  TravelEligibilityModel,
} from "../src/types/attendanceEvidence";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface TestResult {
  id: string;
  group: string;
  description: string;
  status: "PASS" | "FAIL";
  detail?: string;
}

const results: TestResult[] = [];

function recordResult(
  id: string,
  group: string,
  description: string,
  passed: boolean,
  detail?: string
) {
  results.push({
    id,
    group,
    description,
    status: passed ? "PASS" : "FAIL",
    detail,
  });
  if (!passed) {
    console.error(`❌ [${id}] (${group}) ${description} — ${detail || "FAILED"}`);
  } else {
    console.log(`✅ [${id}] (${group}) ${description}`);
  }
}

async function flushAsync(turns = 3): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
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
  const tracker = (el as unknown as { _valueTracker?: { setValue: (v: string) => void } })._valueTracker;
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
      if (!ctxRef) throw new Error("AppContext not mounted");
      return ctxRef;
    },
    unmount: mounted.unmount,
    container: mounted.container,
  };
}

function makeFile(name: string, type = "image/jpeg", sizeBytes = 1024): File {
  const buf = new Uint8Array(sizeBytes);
  for (let i = 0; i < Math.min(sizeBytes, 64); i++) {
    buf[i] = (i * 19 + 7) % 256;
  }
  return new File([buf], name, { type });
}

function makeDraftRecord(params: {
  employeeId: string;
  ticketId: string;
  reason: string;
  items?: OfflineDraftItemPayload[];
  localBlobKeys?: string[];
}): OfflineDraftRecord {
  const draftKey = buildBoundDraftKey(params.employeeId, params.ticketId);
  return {
    draftKey,
    bindingState: "BOUND_TO_TICKET",
    ticketId: params.ticketId,
    employeeId: params.employeeId,
    draftType: "ATTENDANCE_EXPLANATION",
    idempotencyKey: `idem-${params.ticketId}`,
    localBlobKeys: params.localBlobKeys || [],
    status: "WAITING_TO_SEND",
    updatedAt: new Date().toISOString(),
    retryCount: 0,
    payload: {
      submissionMode: "REASON_ONLY",
      reason: params.reason,
      attachments: [],
      items: params.items,
    },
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

function makeTicketFixture(params: {
  id: string;
  employeeId?: string;
  type?: AttendanceTicket["type"];
  ticketItems?: AttendanceTicketItem[];
  explanationItem?: AttendanceTicketItem;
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

async function runSuite() {
  console.log("======================================================================");
  console.log("HH-780 R1.3 — OFFLINE STORAGE CONSISTENCY & CLEANUP INTEGRITY QA SUITE");
  console.log("======================================================================\n");

  const fakeIdb = createFakeIndexedDB();
  (happyWindow as unknown as { indexedDB: unknown }).indexedDB = fakeIdb;
  (globalThis as unknown as { indexedDB: unknown }).indexedDB = fakeIdb;

  const resetEnvironment = () => {
    setNavigatorOnline(true);
    qaDomEnv.resetUrls();
    fakeIdb.reset();
    offlineDraftStore.resetInMemoryForQa();
    attendanceEvidenceApi.resetAll();
  };

  // =========================================================================
  // GROUP 1: R12-F01 — Stale IndexedDB Read After MEMORY_ONLY Fallback
  // (STORE-R13-01 .. STORE-R13-08)
  // =========================================================================
  {
    resetEnvironment();
    // STORE-R13-01: Old durable record, then newer memory fallback, then read -> returns NEW
    const oldSave = await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-F01-01",
        reason: "Lý do CŨ đã lưu IndexedDB",
      })
    );
    fakeIdb.faults.failNextPut = true;
    const newSave = await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-F01-01",
        reason: "Lý do MỚI lưu tạm trên bộ nhớ phiên",
      })
    );
    const readBack = await offlineDraftStore.getDraft("u1::TK-F01-01");
    const rawIdbDraft = fakeIdb.drafts.get("u1::TK-F01-01") as OfflineDraftRecord | undefined;

    recordResult(
      "STORE-R13-01",
      "R12-F01",
      "Old durable record followed by newer MEMORY_ONLY fallback returns NEW record when IndexedDB is readable again",
      oldSave.outcome === "DURABLE_SAVED" &&
        newSave.outcome === "MEMORY_ONLY" &&
        rawIdbDraft?.payload.reason === "Lý do CŨ đã lưu IndexedDB" &&
        readBack?.payload.reason === "Lý do MỚI lưu tạm trên bộ nhớ phiên" &&
        readBack?.storageDurability === "MEMORY_ONLY" &&
        (readBack?.sessionRevision ?? 0) > (rawIdbDraft?.sessionRevision ?? 0),
      `old=${oldSave.outcome}, new=${newSave.outcome}, readBack="${readBack?.payload.reason}", rawIdb="${rawIdbDraft?.payload.reason}"`
    );
  }

  {
    resetEnvironment();
    // STORE-R13-02: Same scenario for Blob binary
    const oldFile = makeFile("old-evidence.jpg", "image/jpeg", 512);
    const oldBlobSave = await offlineDraftStore.saveBlobWithDurability({
      blobKey: "blob-f01-02",
      draftKey: "u1::TK-F01-02",
      employeeId: "u1",
      fileName: "old-evidence.jpg",
      mimeType: "image/jpeg",
      sizeBytes: oldFile.size,
      blob: oldFile,
      savedAt: new Date().toISOString(),
    });
    fakeIdb.faults.failNextPut = true;
    const newFile = makeFile("new-evidence.jpg", "image/jpeg", 1024);
    const newBlobSave = await offlineDraftStore.saveBlobWithDurability({
      blobKey: "blob-f01-02",
      draftKey: "u1::TK-F01-02",
      employeeId: "u1",
      fileName: "new-evidence.jpg",
      mimeType: "image/jpeg",
      sizeBytes: newFile.size,
      blob: newFile,
      savedAt: new Date().toISOString(),
    });
    const readBlob = await offlineDraftStore.getBlob("blob-f01-02");

    recordResult(
      "STORE-R13-02",
      "R12-F01",
      "Old durable Blob followed by newer MEMORY_ONLY Blob fallback returns NEW Blob when IndexedDB is readable again",
      oldBlobSave.outcome === "DURABLE_SAVED" &&
        newBlobSave.outcome === "MEMORY_ONLY" &&
        readBlob?.fileName === "new-evidence.jpg" &&
        readBlob?.sizeBytes === 1024,
      `old=${oldBlobSave.outcome}, new=${newBlobSave.outcome}, file=${readBlob?.fileName}, size=${readBlob?.sizeBytes}`
    );
  }

  {
    resetEnvironment();
    // STORE-R13-03: IndexedDB recovers after fallback -> subsequent save persists durably
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-F01-03",
        reason: "Phiên bản V1 (Durable)",
      })
    );
    fakeIdb.faults.failNextPut = true;
    const v2 = await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-F01-03",
        reason: "Phiên bản V2 (Memory Fallback)",
      })
    );
    const v3 = await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-F01-03",
        reason: "Phiên bản V3 (Durable Recovery)",
      })
    );
    const readBack = await offlineDraftStore.getDraft("u1::TK-F01-03");
    const rawIdb = fakeIdb.drafts.get("u1::TK-F01-03") as OfflineDraftRecord | undefined;

    recordResult(
      "STORE-R13-03",
      "R12-F01",
      "When IndexedDB recovers after MEMORY_ONLY fallback, subsequent save persists durably as DURABLE_SAVED",
      v2.outcome === "MEMORY_ONLY" &&
        v3.outcome === "DURABLE_SAVED" &&
        readBack?.payload.reason === "Phiên bản V3 (Durable Recovery)" &&
        readBack?.storageDurability === "DURABLE_SAVED" &&
        rawIdb?.payload.reason === "Phiên bản V3 (Durable Recovery)",
      `v2=${v2.outcome}, v3=${v3.outcome}, read="${readBack?.payload.reason}", idb="${rawIdb?.payload.reason}"`
    );
  }

  {
    resetEnvironment();
    // STORE-R13-04: listDraftsForEmployee and getDraft return the same authoritative version
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-F01-04",
        reason: "Bản nháp cũ trên IndexedDB",
      })
    );
    fakeIdb.faults.failNextPut = true;
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-F01-04",
        reason: "Bản nháp mới trên bộ nhớ phiên",
      })
    );
    const singleRead = await offlineDraftStore.getDraft("u1::TK-F01-04");
    const listRead = await offlineDraftStore.listDraftsForEmployee("u1");
    const listMatch = listRead.find((d) => d.draftKey === "u1::TK-F01-04");

    recordResult(
      "STORE-R13-04",
      "R12-F01",
      "listDraftsForEmployee and getDraft resolve the exact same authoritative NEW version",
      singleRead !== null &&
        listMatch !== undefined &&
        singleRead.payload.reason === "Bản nháp mới trên bộ nhớ phiên" &&
        listMatch.payload.reason === singleRead.payload.reason &&
        listMatch.sessionRevision === singleRead.sessionRevision &&
        listMatch.storageDurability === "MEMORY_ONLY",
      `single="${singleRead?.payload.reason}", list="${listMatch?.payload.reason}"`
    );
  }

  {
    resetEnvironment();
    // STORE-R13-05: Multiple Draft Keys remain isolated
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-A",
        reason: "Ticket A Durable V1",
      })
    );
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-B",
        reason: "Ticket B Durable V1",
      })
    );
    fakeIdb.faults.failNextPut = true;
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-A",
        reason: "Ticket A Memory V2",
      })
    );
    const draftA = await offlineDraftStore.getDraft("u1::TK-A");
    const draftB = await offlineDraftStore.getDraft("u1::TK-B");

    recordResult(
      "STORE-R13-05",
      "R12-F01",
      "Multiple Draft Keys for the same employee remain isolated across DURABLE_SAVED and MEMORY_ONLY states",
      draftA?.payload.reason === "Ticket A Memory V2" &&
        draftA?.storageDurability === "MEMORY_ONLY" &&
        draftB?.payload.reason === "Ticket B Durable V1" &&
        draftB?.storageDurability === "DURABLE_SAVED",
      `draftA="${draftA?.payload.reason}" (${draftA?.storageDurability}), draftB="${draftB?.payload.reason}" (${draftB?.storageDurability})`
    );
  }

  {
    resetEnvironment();
    // STORE-R13-06: Employee ownership remains isolated
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-SHARED",
        reason: "Nhân viên U1 Old",
      })
    );
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u2",
        ticketId: "TK-SHARED",
        reason: "Nhân viên U2 Durable",
      })
    );
    fakeIdb.faults.failNextPut = true;
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-SHARED",
        reason: "Nhân viên U1 Memory New",
      })
    );
    const u1List = await offlineDraftStore.listDraftsForEmployee("u1");
    const u2List = await offlineDraftStore.listDraftsForEmployee("u2");

    recordResult(
      "STORE-R13-06",
      "R12-F01",
      "Employee ownership (u1 vs u2) remains strictly isolated across durable and memory records",
      u1List.length === 1 &&
        u1List[0].payload.reason === "Nhân viên U1 Memory New" &&
        u2List.length === 1 &&
        u2List[0].payload.reason === "Nhân viên U2 Durable",
      `u1="${u1List[0]?.payload.reason}", u2="${u2List[0]?.payload.reason}"`
    );
  }

  {
    resetEnvironment();
    // STORE-R13-07: App-remount (TicketExplanationForm unmount & remount in same session) recovers NEW content
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-F01-07",
        reason: "Lý do CŨ trước khi lỗi IndexedDB",
      })
    );
    fakeIdb.faults.failNextPut = true;
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-F01-07",
        reason: "Lý do MỚI sau khi fallback bộ nhớ",
      })
    );

    const mounted = mountNode(
      React.createElement(TicketExplanationForm, {
        ticketId: "TK-F01-07",
        ticketType: "forgot_in",
        employeeId: "u1",
        onSubmit: async () => ({ ok: true }),
      })
    );
    await flushAsync(3);

    const textarea = mounted.container.querySelector(
      '[data-testid="single-reason-input"]'
    ) as HTMLTextAreaElement | null;
    const banner = mounted.container.querySelector(
      '[data-testid="offline-draft-banner"]'
    ) as HTMLElement | null;
    const restoredValue = textarea?.value || "";
    const bannerDurability = banner?.getAttribute("data-storage-durability");

    mounted.unmount();

    recordResult(
      "STORE-R13-07",
      "R12-F01",
      "Component remount within active session restores newer MEMORY_ONLY content instead of stale IndexedDB draft",
      restoredValue === "Lý do MỚI sau khi fallback bộ nhớ" &&
        bannerDurability === "MEMORY_ONLY",
      `restoredValue="${restoredValue}", bannerDurability="${bannerDurability}"`
    );
  }

  {
    resetEnvironment();
    // STORE-R13-08: Full app-restart behavior is reported truthfully according to actual storage durability
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-DURABLE",
        reason: "Bản nháp bền vững sống qua khởi động lại",
      })
    );
    fakeIdb.faults.failNextPut = true;
    const memSave = await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-VOLATILE",
        reason: "Bản nháp chỉ lưu tạm trong phiên",
      })
    );

    const volatileBeforeRestart = await offlineDraftStore.getDraft("u1::TK-VOLATILE");
    offlineDraftStore.simulateAppRestartForQa();
    const durableAfterRestart = await offlineDraftStore.getDraft("u1::TK-DURABLE");
    const volatileAfterRestart = await offlineDraftStore.getDraft("u1::TK-VOLATILE");

    recordResult(
      "STORE-R13-08",
      "R12-F01",
      "Full app-restart preserves DURABLE_SAVED records in IndexedDB while MEMORY_ONLY volatile records do not survive process restart",
      memSave.outcome === "MEMORY_ONLY" &&
        volatileBeforeRestart?.payload.reason === "Bản nháp chỉ lưu tạm trong phiên" &&
        durableAfterRestart?.payload.reason === "Bản nháp bền vững sống qua khởi động lại" &&
        volatileAfterRestart === null,
      `volatileBefore=${!!volatileBeforeRestart}, durableAfter="${durableAfterRestart?.payload.reason}", volatileAfter=${volatileAfterRestart}`
    );
  }

  // =========================================================================
  // GROUP 2: R12-F02 — Silent IndexedDB Cleanup Transaction Failure
  // (CLEAN-01 .. CLEAN-12)
  // =========================================================================
  {
    resetEnvironment();
    // CLEAN-01: Successful IndexedDB Draft deletion removes record
    const file = makeFile("c01.jpg", "image/jpeg", 512);
    await offlineDraftStore.saveBlobWithDurability({
      blobKey: "blob-c01",
      draftKey: "u1::TK-C01",
      employeeId: "u1",
      fileName: "c01.jpg",
      mimeType: "image/jpeg",
      sizeBytes: file.size,
      blob: file,
      savedAt: new Date().toISOString(),
    });
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-C01",
        reason: "Lý do C01 cần xóa sau khi gửi",
        localBlobKeys: ["blob-c01"],
      })
    );
    const res = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey: "u1::TK-C01",
      employeeId: "u1",
      ticketId: "TK-C01",
      committedItemId: null,
      allTicketItemsSubmitted: true,
    });
    const rawDraftExists = await offlineDraftStore.hasRawRecordInIndexedDbForQa(
      "drafts",
      "u1::TK-C01"
    );
    const rawBlobExists = await offlineDraftStore.hasRawRecordInIndexedDbForQa(
      "blobs",
      "blob-c01"
    );

    recordResult(
      "CLEAN-01",
      "R12-F02",
      "Successful IndexedDB Draft deletion removes draft & blob from IndexedDB and memory (LOCAL_CLEANUP_COMPLETED)",
      res.status === "CLEANED" &&
        res.lifecycleState === "LOCAL_CLEANUP_COMPLETED" &&
        !rawDraftExists &&
        !rawBlobExists,
      `status=${res.status}, state=${res.lifecycleState}, rawDraft=${rawDraftExists}, rawBlob=${rawBlobExists}`
    );
  }

  {
    resetEnvironment();
    // CLEAN-02: IndexedDB transaction abort during deletion reports failure and rolls back
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-C02",
        reason: "Lý do C02 abort transaction",
      })
    );
    fakeIdb.faults.abortNextTransaction = true;
    const res = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey: "u1::TK-C02",
      employeeId: "u1",
      ticketId: "TK-C02",
      committedItemId: null,
      allTicketItemsSubmitted: true,
    });
    const rawDraftStillInIdb = await offlineDraftStore.hasRawRecordInIndexedDbForQa(
      "drafts",
      "u1::TK-C02"
    );

    recordResult(
      "CLEAN-02",
      "R12-F02",
      "IndexedDB transaction abort during deletion rejects cleanup and reports LOCAL_CLEANUP_FAILED",
      res.status === "FAILED" &&
        res.lifecycleState === "LOCAL_CLEANUP_FAILED" &&
        rawDraftStillInIdb === true &&
        offlineDraftStore.hasPendingCleanup("u1::TK-C02") === true,
      `status=${res.status}, state=${res.lifecycleState}, rawInIdb=${rawDraftStillInIdb}`
    );
  }

  {
    resetEnvironment();
    // CLEAN-03: Failed deletion request reports failure
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-C03",
        reason: "Lý do C03 delete request error",
      })
    );
    fakeIdb.faults.failNextDelete = true;
    let directDeleteThrew = false;
    try {
      await offlineDraftStore.deleteDraftWithBlobs("u1::TK-C03");
    } catch {
      directDeleteThrew = true;
    }

    fakeIdb.faults.failNextDelete = true;
    const lifecycleRes = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey: "u1::TK-C03",
      employeeId: "u1",
      ticketId: "TK-C03",
      committedItemId: null,
      allTicketItemsSubmitted: true,
    });

    recordResult(
      "CLEAN-03",
      "R12-F02",
      "Failed IndexedDB delete request throws on direct deleteDraftWithBlobs and returns LOCAL_CLEANUP_FAILED on cleanupCommittedTicketDraft",
      directDeleteThrew &&
        lifecycleRes.status === "FAILED" &&
        lifecycleRes.lifecycleState === "LOCAL_CLEANUP_FAILED" &&
        Boolean(lifecycleRes.errorMessage),
      `directDeleteThrew=${directDeleteThrew}, status=${lifecycleRes.status}, err=${lifecycleRes.errorMessage}`
    );
  }

  {
    resetEnvironment();
    // CLEAN-04: Old persisted Draft is never presented as active after Submit even when IndexedDB delete failed
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-C04",
        reason: "Bản nháp đã gửi không được phép sống lại",
      })
    );
    fakeIdb.faults.failNextDelete = true;
    const cleanupRes = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey: "u1::TK-C04",
      employeeId: "u1",
      ticketId: "TK-C04",
      committedItemId: null,
      allTicketItemsSubmitted: true,
    });
    const rawStillInIdb = await offlineDraftStore.hasRawRecordInIndexedDbForQa(
      "drafts",
      "u1::TK-C04"
    );
    const activeRead = await offlineDraftStore.getDraft("u1::TK-C04");
    const activeList = await offlineDraftStore.listDraftsForEmployee("u1");

    recordResult(
      "CLEAN-04",
      "R12-F02",
      "Committed draft remaining in IndexedDB after failed delete is NEVER returned as an active editable draft by getDraft or listDraftsForEmployee",
      cleanupRes.status === "FAILED" &&
        rawStillInIdb === true &&
        activeRead === null &&
        activeList.length === 0,
      `status=${cleanupRes.status}, rawInIdb=${rawStillInIdb}, activeRead=${activeRead}, listLen=${activeList.length}`
    );
  }

  {
    resetEnvironment();
    // CLEAN-05: Successful server commit remains successful when local cleanup fails
    const harness = makeAppHarness();
    try {
      const ctx = harness.getCtx();
      const ticket = makeTicketFixture({
        id: "TK-C05",
        ticketItems: [makeMutableItem("TK-C05", "TK-C05-I1", "LATE_IN")],
      });
      await seedBackendAndContextTicket(ctx, ticket);
      await offlineDraftStore.saveDraftWithDurability(
        makeDraftRecord({
          employeeId: "u1",
          ticketId: "TK-C05",
          reason: "Giải trình hợp lệ nhưng lỗi xóa IndexedDB cục bộ",
          items: [
            {
              itemId: "TK-C05-I1",
              itemType: "LATE_IN",
              submissionMode: "REASON_ONLY",
              reason: "Giải trình hợp lệ nhưng lỗi xóa IndexedDB cục bộ",
              attachments: [],
              idempotencyKey: "idem-c05-I1",
              status: "WAITING_TO_SEND",
            },
          ],
        })
      );

      offlineDraftStore.simulateCleanupFailureForQa = true;
      const submitRes = await ctx.submitTicketExplanation({
        ticketId: "TK-C05",
        itemId: "TK-C05-I1",
        submissionMode: "REASON_ONLY",
        reasonText: "Giải trình hợp lệ nhưng lỗi xóa IndexedDB cục bộ",
        attachments: [],
      });
      offlineDraftStore.simulateCleanupFailureForQa = false;

      recordResult(
        "CLEAN-05",
        "R12-F02",
        "Successful server commit remains success=true (SUBMITTED) even when local IndexedDB cleanup fails",
        submitRes.success === true &&
          submitRes.draftCleanupStatus === "FAILED" &&
          submitRes.draftCleanupNotice ===
            EMPLOYEE_COPY.CLEANUP_DEFERRED_RECONCILIATION_NOTICE &&
          submitRes.ticket?.ticketItems?.[0]?.submissionState === "SUBMITTED" &&
          submitRes.ticket?.ticketItems?.[0]?.isImmutable === true,
        `success=${submitRes.success}, cleanupStatus=${submitRes.draftCleanupStatus}, notice="${submitRes.draftCleanupNotice}"`
      );
    } finally {
      offlineDraftStore.simulateCleanupFailureForQa = false;
      harness.unmount();
    }
  }

  {
    resetEnvironment();
    // CLEAN-06: Cleanup retry succeeds after IndexedDB recovery
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-C06",
        reason: "Bản nháp chờ đồng bộ xóa lại",
      })
    );
    fakeIdb.faults.failNextDelete = true;
    const firstAttempt = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey: "u1::TK-C06",
      employeeId: "u1",
      ticketId: "TK-C06",
      committedItemId: "TK-C06-I1",
      allAuthoritativeSubmittedItemIds: ["TK-C06-I1"],
      allTicketItemsSubmitted: true,
    });
    const rawBeforeRetry = await offlineDraftStore.hasRawRecordInIndexedDbForQa(
      "drafts",
      "u1::TK-C06"
    );

    const retryAttempt = await offlineDraftStore.reconcileDraftAgainstAuthoritativeTicket({
      draftKey: "u1::TK-C06",
      employeeId: "u1",
      ticketId: "TK-C06",
      authoritativeSubmittedItemIds: ["TK-C06-I1"],
      allTicketItemsSubmitted: true,
    });
    const rawAfterRetry = await offlineDraftStore.hasRawRecordInIndexedDbForQa(
      "drafts",
      "u1::TK-C06"
    );

    recordResult(
      "CLEAN-06",
      "R12-F02",
      "Cleanup retry / reconciliation succeeds after IndexedDB recovery and removes raw IndexedDB record",
      firstAttempt.status === "FAILED" &&
        rawBeforeRetry === true &&
        retryAttempt.status === "CLEANED" &&
        rawAfterRetry === false &&
        offlineDraftStore.hasPendingCleanup("u1::TK-C06") === false,
      `first=${firstAttempt.status}, retry=${retryAttempt.status}, rawBefore=${rawBeforeRetry}, rawAfter=${rawAfterRetry}`
    );
  }

  {
    resetEnvironment();
    // CLEAN-07, CLEAN-08, CLEAN-09: Partial multi-item commit deletes only committed item & blob while preserving pending sibling item & blob
    const blobA = makeFile("item-a.jpg", "image/jpeg", 512);
    const blobB = makeFile("item-b.jpg", "image/jpeg", 768);
    await offlineDraftStore.saveBlobWithDurability({
      blobKey: "blob-c07-A",
      draftKey: "u1::TK-C07",
      employeeId: "u1",
      fileName: "item-a.jpg",
      mimeType: "image/jpeg",
      sizeBytes: blobA.size,
      blob: blobA,
      savedAt: new Date().toISOString(),
    });
    await offlineDraftStore.saveBlobWithDurability({
      blobKey: "blob-c07-B",
      draftKey: "u1::TK-C07",
      employeeId: "u1",
      fileName: "item-b.jpg",
      mimeType: "image/jpeg",
      sizeBytes: blobB.size,
      blob: blobB,
      savedAt: new Date().toISOString(),
    });

    const attA: EvidenceAttachment = {
      localId: "loc-A",
      attachmentId: "att-A",
      ticketId: "TK-C07",
      ticketItemId: "TK-C07-I1",
      employeeId: "u1",
      fileName: "item-a.jpg",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: 512,
      category: "IMAGE",
      uploadState: "LOCAL_SELECTED",
      localBlobKey: "blob-c07-A",
    };
    const attB: EvidenceAttachment = {
      localId: "loc-B",
      attachmentId: "att-B",
      ticketId: "TK-C07",
      ticketItemId: "TK-C07-I2",
      employeeId: "u1",
      fileName: "item-b.jpg",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: 768,
      category: "IMAGE",
      uploadState: "LOCAL_SELECTED",
      localBlobKey: "blob-c07-B",
    };

    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-C07",
        reason: "Lý do Item A",
        localBlobKeys: ["blob-c07-A", "blob-c07-B"],
        items: [
          {
            itemId: "TK-C07-I1",
            itemType: "LATE_IN",
            reason: "Lý do Item A đã gửi",
            submissionMode: "EVIDENCE_EXCEPTION",
            attachments: [attA],
            idempotencyKey: "idem-c07-I1",
            status: "WAITING_TO_SEND",
          },
          {
            itemId: "TK-C07-I2",
            itemType: "EARLY_OUT",
            reason: "Lý do Item B đang soạn dở",
            submissionMode: "REASON_ONLY",
            attachments: [attB],
            idempotencyKey: "idem-c07-I2",
            status: "WAITING_TO_SEND",
          },
        ],
      })
    );

    const partialCleanup = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey: "u1::TK-C07",
      employeeId: "u1",
      ticketId: "TK-C07",
      committedItemId: "TK-C07-I1",
      allAuthoritativeSubmittedItemIds: ["TK-C07-I1"],
      allTicketItemsSubmitted: false,
      committedAttachmentBlobKeys: ["blob-c07-A"],
    });

    const remainingDraft = await offlineDraftStore.getDraft("u1::TK-C07");
    const blobAAfter = await offlineDraftStore.getBlob("blob-c07-A");
    const blobBAfter = await offlineDraftStore.getBlob("blob-c07-B");

    recordResult(
      "CLEAN-07",
      "R12-F02",
      "Partial multi-item commit removes committed Item A from persisted draft",
      partialCleanup.status === "CLEANED" &&
        remainingDraft !== null &&
        !remainingDraft.payload.items?.some((i) => i.itemId === "TK-C07-I1"),
      `remainingItems=${JSON.stringify(remainingDraft?.payload.items?.map((i) => i.itemId))}`
    );

    recordResult(
      "CLEAN-08",
      "R12-F02",
      "Partial multi-item commit preserves pending sibling Item B draft reason, submissionMode, and idempotencyKey",
      remainingDraft?.payload.items?.length === 1 &&
        remainingDraft.payload.items[0].itemId === "TK-C07-I2" &&
        remainingDraft.payload.items[0].reason === "Lý do Item B đang soạn dở" &&
        remainingDraft.payload.items[0].submissionMode === "REASON_ONLY" &&
        remainingDraft.payload.items[0].idempotencyKey === "idem-c07-I2",
      `sibling=${JSON.stringify(remainingDraft?.payload.items?.[0])}`
    );

    recordResult(
      "CLEAN-09",
      "R12-F02",
      "Partial multi-item commit deletes committed Item A binary blob while preserving sibling Item B binary blob",
      blobAAfter === null &&
        blobBAfter !== null &&
        blobBAfter.fileName === "item-b.jpg" &&
        remainingDraft?.localBlobKeys.length === 1 &&
        remainingDraft.localBlobKeys[0] === "blob-c07-B",
      `blobA=${blobAAfter}, blobB=${blobBAfter?.fileName}`
    );
  }

  {
    resetEnvironment();
    // CLEAN-10: Cleanup preserves other Employees' data
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-C10",
        reason: "Bản nháp của U1",
      })
    );
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u2",
        ticketId: "TK-C10",
        reason: "Bản nháp của U2 phải được giữ nguyên",
      })
    );
    await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey: "u1::TK-C10",
      employeeId: "u1",
      ticketId: "TK-C10",
      committedItemId: null,
      allTicketItemsSubmitted: true,
    });
    const u1After = await offlineDraftStore.getDraft("u1::TK-C10");
    const u2After = await offlineDraftStore.getDraft("u2::TK-C10");

    recordResult(
      "CLEAN-10",
      "R12-F02",
      "Cleaning up employee u1 draft preserves employee u2 draft on the same ticket code",
      u1After === null &&
        u2After?.payload.reason === "Bản nháp của U2 phải được giữ nguyên",
      `u1=${u1After}, u2="${u2After?.payload.reason}"`
    );
  }

  {
    resetEnvironment();
    // CLEAN-11: No false CLEANED result from a failed delete
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-C11",
        reason: "Kiểm tra không báo CLEANED giả",
      })
    );
    fakeIdb.faults.failAllDeletes = true;
    const res1 = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey: "u1::TK-C11",
      employeeId: "u1",
      ticketId: "TK-C11",
      committedItemId: null,
      allTicketItemsSubmitted: true,
    });
    fakeIdb.faults.failAllDeletes = false;

    recordResult(
      "CLEAN-11",
      "R12-F02",
      "Failed IndexedDB delete never produces a false CLEANED status",
      res1.status === "FAILED" &&
        res1.lifecycleState === "LOCAL_CLEANUP_FAILED",
      `status=${res1.status}, state=${res1.lifecycleState}`
    );
  }

  {
    resetEnvironment();
    // CLEAN-12: Cleanup is idempotent across repeated calls
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-C12",
        reason: "Kiểm tra tính lũy đẳng khi xóa nhiều lần",
      })
    );
    const call1 = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey: "u1::TK-C12",
      employeeId: "u1",
      ticketId: "TK-C12",
      committedItemId: null,
      allTicketItemsSubmitted: true,
    });
    const call2 = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey: "u1::TK-C12",
      employeeId: "u1",
      ticketId: "TK-C12",
      committedItemId: null,
      allTicketItemsSubmitted: true,
    });

    recordResult(
      "CLEAN-12",
      "R12-F02",
      "cleanupCommittedTicketDraft is idempotent across repeated invocations",
      call1.status === "CLEANED" &&
        (call2.status === "SKIPPED" || call2.status === "CLEANED") &&
        call2.lifecycleState === "LOCAL_CLEANUP_COMPLETED" &&
        call2.remainingItemIds.length === 0,
      `call1=${call1.status}, call2=${call2.status} (${call2.lifecycleState})`
    );
  }

  // =========================================================================
  // GROUP 3: R12-F03 — Cleanup Failure Not Reconciled by UI
  // (UI-CLEAN-01 .. UI-CLEAN-06)
  // =========================================================================
  {
    resetEnvironment();
    // UI-CLEAN-01: Server Commit success + Cleanup success in React UI
    const harness = makeAppHarness();
    try {
      const ctx = harness.getCtx();
      const ticket = makeTicketFixture({
        id: "TK-UIC-01",
        ticketItems: [makeMutableItem("TK-UIC-01", "TK-UIC-01-I1", "LATE_IN")],
      });
      await seedBackendAndContextTicket(ctx, ticket);
      await offlineDraftStore.saveDraftWithDurability(
        makeDraftRecord({
          employeeId: "u1",
          ticketId: "TK-UIC-01",
          reason: "Giải trình thành công và dọn nháp sạch sẽ",
          items: [
            {
              itemId: "TK-UIC-01-I1",
              itemType: "LATE_IN",
              submissionMode: "REASON_ONLY",
              reason: "Giải trình thành công và dọn nháp sạch sẽ",
              attachments: [],
              idempotencyKey: "idem-uic01-I1",
              status: "WAITING_TO_SEND",
            },
          ],
        })
      );

      let lastSubmitMeta: {
        ok: boolean;
        draftCleanupStatus?: string;
      } | null = null;

      const mountedForm = mountNode(
        React.createElement(TicketExplanationForm, {
          ticketId: "TK-UIC-01",
          ticketType: "forgot_in",
          employeeId: "u1",
          ticketItems: ticket.ticketItems,
          onSubmit: async (payload) => {
            const res = await ctx.submitTicketExplanation({
              ticketId: payload.ticketId!,
              itemId: payload.itemId,
              submissionMode: payload.submissionMode,
              reasonText: payload.reason,
              attachments: payload.attachments,
            });
            lastSubmitMeta = {
              ok: res.success,
              draftCleanupStatus: res.draftCleanupStatus,
            };
            return {
              ok: res.success,
              draftCleanupStatus: res.draftCleanupStatus,
              draftCleanupNotice: res.draftCleanupNotice,
              message: res.message,
            };
          },
        })
      );
      await flushAsync(3);

      const submitBtn = mountedForm.container.querySelector(
        '[data-testid="ticket-explanation-submit-btn"]'
      ) as HTMLButtonElement | null;
      await act(async () => {
        submitBtn?.click();
      });
      await flushAsync(2);

      const confirmBtn = document.querySelector(
        '[data-testid="confirm-final-submit-btn"]'
      ) as HTMLButtonElement | null;
      await act(async () => {
        confirmBtn?.click();
      });
      await flushAsync(3);

      const deferredBanner = mountedForm.container.querySelector(
        '[data-testid="draft-cleanup-reconciliation-notice"]'
      );
      const rawDraftExists = await offlineDraftStore.hasRawRecordInIndexedDbForQa(
        "drafts",
        "u1::TK-UIC-01"
      );

      mountedForm.unmount();

      recordResult(
        "UI-CLEAN-01",
        "R12-F03",
        "Server Commit success + Cleanup success completes with CLEANED status, no deferred notice, and 0 residual drafts",
        lastSubmitMeta?.ok === true &&
          lastSubmitMeta?.draftCleanupStatus === "CLEANED" &&
          deferredBanner === null &&
          rawDraftExists === false,
        `meta=${JSON.stringify(lastSubmitMeta)}, banner=${!!deferredBanner}, rawDraft=${rawDraftExists}`
      );
    } finally {
      harness.unmount();
    }
  }

  {
    resetEnvironment();
    // UI-CLEAN-02, UI-CLEAN-03, UI-CLEAN-04, UI-CLEAN-05, UI-CLEAN-06:
    // 2-item ticket where Item 1 commits while IndexedDB delete fails, and Item 2 remains pending
    const harness = makeAppHarness();
    try {
      const ctx = harness.getCtx();
      const ticket2 = makeTicketFixture({
        id: "TK-UIC-02",
        ticketItems: [
          makeMutableItem("TK-UIC-02", "TK-UIC-02-I1", "LATE_IN"),
          makeMutableItem("TK-UIC-02", "TK-UIC-02-I2", "EARLY_OUT"),
        ],
      });
      await seedBackendAndContextTicket(ctx, ticket2);
      await offlineDraftStore.saveDraftWithDurability(
        makeDraftRecord({
          employeeId: "u1",
          ticketId: "TK-UIC-02",
          reason: "Lý do mục 1",
          items: [
            {
              itemId: "TK-UIC-02-I1",
              itemType: "LATE_IN",
              submissionMode: "REASON_ONLY",
              reason: "Lý do mục 1 đã hoàn tất để gửi",
              attachments: [],
              idempotencyKey: "idem-uic02-I1",
              status: "WAITING_TO_SEND",
            },
            {
              itemId: "TK-UIC-02-I2",
              itemType: "EARLY_OUT",
              submissionMode: "REASON_ONLY",
              reason: "Lý do mục 2 vẫn đang soạn thảo",
              attachments: [],
              idempotencyKey: "idem-uic02-I2",
              status: "WAITING_TO_SEND",
            },
          ],
        })
      );

      // First test single-item form cleanup failure notice (UI-CLEAN-02)
      const ticketSingle = makeTicketFixture({
        id: "TK-UIC-02-SINGLE",
        ticketItems: [makeMutableItem("TK-UIC-02-SINGLE", "TK-UIC-02-S1", "LATE_IN")],
      });
      await seedBackendAndContextTicket(ctx, ticketSingle);
      await offlineDraftStore.saveDraftWithDurability(
        makeDraftRecord({
          employeeId: "u1",
          ticketId: "TK-UIC-02-SINGLE",
          reason: "Giải trình đơn lẻ thành công nhưng lỗi xóa nháp cục bộ",
          items: [
            {
              itemId: "TK-UIC-02-S1",
              itemType: "LATE_IN",
              submissionMode: "REASON_ONLY",
              reason: "Giải trình đơn lẻ thành công nhưng lỗi xóa nháp cục bộ",
              attachments: [],
              idempotencyKey: "idem-uic02-S1",
              status: "WAITING_TO_SEND",
            },
          ],
        })
      );

      offlineDraftStore.simulateCleanupFailureForQa = true;

      const mountedSingle = mountNode(
        React.createElement(TicketExplanationForm, {
          ticketId: "TK-UIC-02-SINGLE",
          ticketType: "forgot_in",
          employeeId: "u1",
          ticketItems: ticketSingle.ticketItems,
          onSubmit: async (payload) => {
            const res = await ctx.submitTicketExplanation({
              ticketId: payload.ticketId!,
              itemId: payload.itemId,
              submissionMode: payload.submissionMode,
              reasonText: payload.reason,
              attachments: payload.attachments,
            });
            return {
              ok: res.success,
              draftCleanupStatus: res.draftCleanupStatus,
              draftCleanupNotice: res.draftCleanupNotice,
              message: res.message,
            };
          },
        })
      );
      await flushAsync(3);

      const submitSingleBtn = mountedSingle.container.querySelector(
        '[data-testid="ticket-explanation-submit-btn"]'
      ) as HTMLButtonElement | null;
      await act(async () => {
        submitSingleBtn?.click();
      });
      await flushAsync(2);

      const confirmSingleBtn = document.querySelector(
        '[data-testid="confirm-final-submit-btn"]'
      ) as HTMLButtonElement | null;
      await act(async () => {
        confirmSingleBtn?.click();
      });
      await flushAsync(3);

      const reconciliationBanner = mountedSingle.container.querySelector(
        '[data-testid="draft-cleanup-reconciliation-notice"]'
      ) as HTMLElement | null;
      const errorBanner = mountedSingle.container.querySelector(
        '[data-testid="form-error-banner"]'
      );

      recordResult(
        "UI-CLEAN-02",
        "R12-F03",
        "Server Commit success + Cleanup failure shows friendly reconciliation notice and never shows Submit failure banner",
        reconciliationBanner !== null &&
          reconciliationBanner.getAttribute("data-cleanup-status") === "FAILED" &&
          (reconciliationBanner.textContent || "").includes(
            EMPLOYEE_COPY.CLEANUP_DEFERRED_RECONCILIATION_NOTICE
          ) &&
          errorBanner === null,
        `reconciliationText="${reconciliationBanner?.textContent}", errorBanner=${!!errorBanner}`
      );

      mountedSingle.unmount();

      // Now commit Item 1 of 2-item ticket TK-UIC-02 while cleanup fails, leaving Item 2 pending
      await act(async () => {
        await ctx.submitTicketExplanation({
          ticketId: "TK-UIC-02",
          itemId: "TK-UIC-02-I1",
          submissionMode: "REASON_ONLY",
          reasonText: "Lý do mục 1 đã hoàn tất để gửi",
          attachments: [],
        });
      });
      await flushAsync(2);

      // Reopen TicketExplanationForm with authoritative updated ticketItems BEFORE IndexedDB recovers
      const updatedTicket = harness
        .getCtx()
        .attendanceTickets.find((t) => t.id === "TK-UIC-02")!;
      const mounted2 = mountNode(
        React.createElement(TicketExplanationForm, {
          ticketId: "TK-UIC-02",
          ticketType: "forgot_in",
          employeeId: "u1",
          ticketItems: updatedTicket.ticketItems,
          onSubmit: async () => ({ ok: true }),
        })
      );
      await flushAsync(3);

      // Switch to tab 1 to verify locked panel on Item 1
      const tab1 = mounted2.container.querySelector(
        '[data-testid="ticket-item-tab-TK-UIC-02-I1"]'
      ) as HTMLButtonElement | null;
      await act(async () => {
        tab1?.click();
      });
      await flushAsync(2);

      const lockedPanelItem1 = mounted2.container.querySelector(
        '[data-testid="locked-item-panel-TK-UIC-02-I1"]'
      );
      const editableInputItem1 = mounted2.container.querySelector(
        '[data-testid="item-reason-input-TK-UIC-02-I1"]'
      );

      // Switch to tab 2 to verify editable textarea on Item 2
      const tab2 = mounted2.container.querySelector(
        '[data-testid="ticket-item-tab-TK-UIC-02-I2"]'
      ) as HTMLButtonElement | null;
      await act(async () => {
        tab2?.click();
      });
      await flushAsync(2);

      const editableInputItem2 = mounted2.container.querySelector(
        '[data-testid="item-reason-input-TK-UIC-02-I2"]'
      ) as HTMLTextAreaElement | null;

      recordResult(
        "UI-CLEAN-03",
        "R12-F03",
        "Submitted Item 1 remains immutable (locked panel, no editable textarea) even when cleanup failed",
        lockedPanelItem1 !== null && editableInputItem1 === null,
        `lockedPanel=${!!lockedPanelItem1}, editableInputItem1=${!!editableInputItem1}`
      );

      const sanitizedDraft = await offlineDraftStore.getDraft("u1::TK-UIC-02");

      recordResult(
        "UI-CLEAN-04",
        "R12-F03",
        "Reopening Ticket does not restore stale editable Draft for Submitted Item 1",
        !sanitizedDraft?.payload.items?.some((i) => i.itemId === "TK-UIC-02-I1") &&
          editableInputItem1 === null,
        `draftItems=${JSON.stringify(sanitizedDraft?.payload.items?.map((i) => i.itemId))}`
      );

      recordResult(
        "UI-CLEAN-05",
        "R12-F03",
        "Pending sibling Item 2 remains editable with its preserved draft reason",
        editableInputItem2 !== null &&
          editableInputItem2.value === "Lý do mục 2 vẫn đang soạn thảo",
        `item2Value="${editableInputItem2?.value}"`
      );

      mounted2.unmount();

      // UI-CLEAN-06: IndexedDB recovers; reopening reconciles persisted draft and clears pending cleanup state
      offlineDraftStore.simulateCleanupFailureForQa = false;
      const mounted3 = mountNode(
        React.createElement(TicketExplanationForm, {
          ticketId: "TK-UIC-02",
          ticketType: "forgot_in",
          employeeId: "u1",
          ticketItems: updatedTicket.ticketItems,
          onSubmit: async () => ({ ok: true }),
        })
      );
      await flushAsync(3);
      mounted3.unmount();

      const rawIdbDraftAfterRecovery = fakeIdb.drafts.get("u1::TK-UIC-02") as
        | OfflineDraftRecord
        | undefined;

      recordResult(
        "UI-CLEAN-06",
        "R12-F03",
        "Subsequent reopen after IndexedDB recovery reconciles persisted draft and clears pending cleanup state",
        offlineDraftStore.hasPendingCleanup("u1::TK-UIC-02") === false &&
          rawIdbDraftAfterRecovery?.payload.items?.length === 1 &&
          rawIdbDraftAfterRecovery.payload.items[0].itemId === "TK-UIC-02-I2",
        `hasPending=${offlineDraftStore.hasPendingCleanup("u1::TK-UIC-02")}, rawIdbItems=${JSON.stringify(rawIdbDraftAfterRecovery?.payload.items?.map((i) => i.itemId))}`
      );
    } finally {
      offlineDraftStore.simulateCleanupFailureForQa = false;
      harness.unmount();
    }
  }

  // =========================================================================
  // GROUP 4: R12-F04 — Fake IndexedDB Harness KeyPath & Fault Fidelity
  // (IDB-HARNESS-01 .. IDB-HARNESS-03)
  // =========================================================================
  {
    resetEnvironment();
    // IDB-HARNESS-01: drafts uses keyPath="draftKey" and blobs uses keyPath="blobKey"
    const file = makeFile("harness.png", "image/png", 512);
    await offlineDraftStore.saveBlobWithDurability({
      blobKey: "blob-key-distinct-01",
      draftKey: "u1::TK-HARNESS-01",
      employeeId: "u1",
      fileName: "harness.png",
      mimeType: "image/png",
      sizeBytes: file.size,
      blob: file,
      savedAt: new Date().toISOString(),
    });
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-HARNESS-01",
        reason: "Kiểm tra keyPath tách biệt",
      })
    );

    const draftByDraftKey = fakeIdb.drafts.get("u1::TK-HARNESS-01");
    const blobByBlobKey = fakeIdb.blobs.get("blob-key-distinct-01");
    const blobWronglyUnderDraftKey = fakeIdb.blobs.get("u1::TK-HARNESS-01");

    recordResult(
      "IDB-HARNESS-01",
      "R12-F04",
      "Fake IndexedDB stores drafts under keyPath='draftKey' and blobs under keyPath='blobKey' even when blob record contains draftKey",
      draftByDraftKey !== undefined &&
        blobByBlobKey !== undefined &&
        blobWronglyUnderDraftKey === undefined,
      `draftFound=${!!draftByDraftKey}, blobByBlobKey=${!!blobByBlobKey}, blobUnderDraftKey=${!!blobWronglyUnderDraftKey}`
    );
  }

  {
    resetEnvironment();
    // IDB-HARNESS-02: Failed write followed by successful read of prior durable record
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-HARNESS-02",
        reason: "Bản ghi bền vững ban đầu",
      })
    );
    fakeIdb.faults.failNextPut = true;
    const failedWrite = await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-HARNESS-02",
        reason: "Bản ghi lỗi ghi IndexedDB",
      })
    );
    const rawIdbRecord = fakeIdb.drafts.get("u1::TK-HARNESS-02") as
      | OfflineDraftRecord
      | undefined;

    recordResult(
      "IDB-HARNESS-02",
      "R12-F04",
      "Fake IndexedDB supports failed write (failNextPut) while leaving prior durable record readable in IndexedDB",
      failedWrite.outcome === "MEMORY_ONLY" &&
        rawIdbRecord?.payload.reason === "Bản ghi bền vững ban đầu",
      `writeOutcome=${failedWrite.outcome}, rawIdbReason="${rawIdbRecord?.payload.reason}"`
    );
  }

  {
    resetEnvironment();
    // IDB-HARNESS-03: Aborted delete transaction rolls back changes so record remains in IndexedDB
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-HARNESS-03",
        reason: "Bản ghi kiểm tra rollback khi abort",
      })
    );
    fakeIdb.faults.abortNextTransaction = true;
    let abortedAsExpected = false;
    try {
      await offlineDraftStore.deleteDraftWithBlobs("u1::TK-HARNESS-03");
    } catch {
      abortedAsExpected = true;
    }
    const rawStillPresent = await offlineDraftStore.hasRawRecordInIndexedDbForQa(
      "drafts",
      "u1::TK-HARNESS-03"
    );

    recordResult(
      "IDB-HARNESS-03",
      "R12-F04",
      "Fake IndexedDB rolls back delete mutations when transaction aborts (abortNextTransaction)",
      abortedAsExpected && rawStillPresent === true,
      `abortedAsExpected=${abortedAsExpected}, rawStillPresent=${rawStillPresent}`
    );
  }

  // =========================================================================
  // GROUP 5: R12-F05 — Employee UI Terminology Hygiene
  // (TERM-01 .. TERM-04)
  // =========================================================================
  {
    resetEnvironment();
    // TERM-01: OfflineDraftBanner renders natural Vietnamese for DURABLE_SAVED and MEMORY_ONLY without enum leaks
    const draftDurable: OfflineDraftRecord = {
      ...makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-TERM-01",
        reason: "Lý do",
      }),
      storageDurability: "DURABLE_SAVED",
    };
    const draftMemory: OfflineDraftRecord = {
      ...makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-TERM-01",
        reason: "Lý do",
      }),
      storageDurability: "MEMORY_ONLY",
    };

    const m1 = mountNode(
      React.createElement(
        "div",
        null,
        React.createElement(
          "div",
          { id: "durable-host" },
          React.createElement(OfflineDraftBanner, {
            draft: draftDurable,
            onRetry: () => {},
            onDiscard: () => {},
          })
        ),
        React.createElement(
          "div",
          { id: "memory-host" },
          React.createElement(OfflineDraftBanner, {
            draft: draftMemory,
            onRetry: () => {},
            onDiscard: () => {},
          })
        )
      )
    );
    await flushAsync(2);
    const fullText = m1.container.textContent || "";
    const memoryBanner = m1.container.querySelector(
      '#memory-host [data-testid="offline-draft-banner"]'
    );
    const hasDiagnosticAttr =
      memoryBanner?.getAttribute("data-storage-durability") === "MEMORY_ONLY";
    const hasNaturalMemoryNotice = fullText.includes(
      "Bản nháp chỉ được lưu tạm và có thể bị mất nếu bạn đóng ứng dụng"
    );
    const leaksRawEnum =
      fullText.includes("MEMORY_ONLY") ||
      fullText.includes("DURABLE_SAVED") ||
      fullText.includes("SAVE_FAILED");

    m1.unmount();

    recordResult(
      "TERM-01",
      "R12-F05",
      "OfflineDraftBanner displays natural Vietnamese copy and keeps technical enum values strictly in data-storage-durability attribute",
      hasDiagnosticAttr && hasNaturalMemoryNotice && !leaksRawEnum,
      `hasDiagnosticAttr=${hasDiagnosticAttr}, hasNaturalCopy=${hasNaturalMemoryNotice}, leaksRawEnum=${leaksRawEnum}`
    );
  }

  {
    resetEnvironment();
    // TERM-02: TicketExplanationForm renders natural Vietnamese for SAVE_FAILED without leaking raw enum
    setNavigatorOnline(false);
    offlineDraftStore.simulateSaveFailureForQa = true;

    const mounted = mountNode(
      React.createElement(TicketExplanationForm, {
        ticketId: "TK-TERM-02",
        ticketType: "forgot_in",
        employeeId: "u1",
        onSubmit: async () => ({ ok: false }),
      })
    );
    await flushAsync(2);

    const textarea = mounted.container.querySelector(
      '[data-testid="single-reason-input"]'
    ) as HTMLTextAreaElement | null;
    await act(async () => {
      if (textarea) setTextareaValue(textarea, "Thử nhập khi bộ nhớ đầy hoàn toàn");
    });
    await act(async () => {
      (
        mounted.container.querySelector(
          '[data-testid="ticket-explanation-submit-btn"]'
        ) as HTMLButtonElement
      )?.click();
    });
    await flushAsync(3);

    const errBanner = mounted.container.querySelector(
      '[data-testid="form-error-banner"]'
    ) as HTMLElement | null;
    const errText = errBanner?.textContent || "";
    const errAttr = errBanner?.getAttribute("data-storage-outcome");

    offlineDraftStore.simulateSaveFailureForQa = false;
    setNavigatorOnline(true);
    mounted.unmount();

    recordResult(
      "TERM-02",
      "R12-F05",
      "TicketExplanationForm displays natural Vietnamese error on SAVE_FAILED without leaking 'SAVE_FAILED' or 'MEMORY_ONLY' in textContent",
      errAttr === "SAVE_FAILED" &&
        errText.includes(EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE) &&
        !errText.includes("SAVE_FAILED") &&
        !errText.includes("MEMORY_ONLY"),
      `attr=${errAttr}, text="${errText}"`
    );
  }

  {
    resetEnvironment();
    // TERM-03: EvidenceUploader renders natural Vietnamese on blob SAVE_FAILED without leaking raw enum
    setNavigatorOnline(false);
    offlineDraftStore.simulateBlobSaveFailureForQa = true;

    const mounted = mountNode(
      React.createElement(EvidenceUploader, {
        ticketId: "TK-TERM-03",
        draftKey: "u1::TK-TERM-03",
        employeeId: "u1",
        attachments: [],
        onChange: () => {},
        isOffline: true,
      })
    );
    await flushAsync(2);

    const fileInput = mounted.container.querySelector(
      'input[type="file"]'
    ) as HTMLInputElement | null;
    const testFile = makeFile("evidence.jpg", "image/jpeg", 512);
    await act(async () => {
      if (fileInput) {
        Object.defineProperty(fileInput, "files", {
          value: [testFile],
          configurable: true,
        });
        fileInput.dispatchEvent(
          new happyWindow.Event("change", { bubbles: true }) as unknown as Event
        );
      }
      await new Promise((r) => setTimeout(r, 40));
    });

    const uploaderText = mounted.container.textContent || "";
    offlineDraftStore.simulateBlobSaveFailureForQa = false;
    setNavigatorOnline(true);
    mounted.unmount();

    recordResult(
      "TERM-03",
      "R12-F05",
      "EvidenceUploader displays natural Vietnamese copy on storage failure without leaking raw enum tokens",
      uploaderText.includes(EMPLOYEE_COPY.BLOB_SAVE_FAILED_MESSAGE) &&
        !uploaderText.includes("SAVE_FAILED") &&
        !uploaderText.includes("MEMORY_ONLY"),
      `uploaderText="${uploaderText}"`
    );
  }

  {
    resetEnvironment();
    // TERM-04: TravelClaimExceptionForm renders natural Vietnamese on draft SAVE_FAILED without leaking raw enum
    setNavigatorOnline(false);
    offlineDraftStore.simulateSaveFailureForQa = true;

    const eligibility: TravelEligibilityModel = {
      segmentId: "SEG-TERM-04",
      employeeId: "u1",
      segmentDirection: "A_TO_B",
      sourceBranchId: "B1",
      sourceBranchName: "HMK Quận 1",
      destinationBranchId: "B2",
      destinationBranchName: "HMK Quận 3",
      costCenterBranchId: "B2",
      costCenterBranchName: "HMK Quận 3",
      eligibilityState: "READY_FOR_TRAVEL_RECONCILIATION",
      windowAuthority: "RAW_ACTUAL_PAIR",
      sourceBoundary: {
        provenance: "RAW_ACTUAL_BOUNDARY",
        rawActualTime: "12:00",
        displayTimeZone: "Asia/Ho_Chi_Minh",
      },
      destinationBoundary: {
        provenance: "RAW_ACTUAL_BOUNDARY",
        rawActualTime: "12:45",
        displayTimeZone: "Asia/Ho_Chi_Minh",
      },
      derivedActualAbsenceMinutes: 45,
      authorizedTravelWindowMinutes: 45,
      evaluationRevision: 1,
      lastEvaluatedAt: "2026-12-01T12:46:00+07:00",
    };

    const mounted = mountNode(
      React.createElement(TravelClaimExceptionForm, {
        ticketId: "TK-TERM-04",
        employeeId: "u1",
        eligibility,
        onSubmit: async () => ({ ok: false }),
      })
    );
    await flushAsync(2);

    const submitBtn = Array.from(mounted.container.querySelectorAll("button")).find(
      (b) => (b.textContent || "").includes("Lưu bản nháp") || (b.textContent || "").includes("Gửi")
    );
    await act(async () => {
      submitBtn?.click();
    });
    await flushAsync(3);

    const formText = mounted.container.textContent || "";
    offlineDraftStore.simulateSaveFailureForQa = false;
    setNavigatorOnline(true);
    mounted.unmount();

    recordResult(
      "TERM-04",
      "R12-F05",
      "TravelClaimExceptionForm displays natural Vietnamese copy on draft save failure without leaking raw enum tokens",
      formText.includes(EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE) &&
        !formText.includes("SAVE_FAILED") &&
        !formText.includes("MEMORY_ONLY"),
      `formText="${formText}"`
    );
  }

  // =========================================================================
  // GROUP 6: R12-G01 — Concurrent Per-Item Draft Cleanup Verification
  // (RACE-01 .. RACE-07)
  // =========================================================================
  const seedTwoItemDraftWithBlobs = async (ticketId: string, employeeId = "u1") => {
    const draftKey = buildBoundDraftKey(employeeId, ticketId);
    const blobAKey = `blob-${ticketId}-A`;
    const blobBKey = `blob-${ticketId}-B`;
    await offlineDraftStore.saveBlobWithDurability({
      blobKey: blobAKey,
      draftKey,
      employeeId,
      fileName: "a.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 512,
      blob: makeFile("a.jpg", "image/jpeg", 512),
      savedAt: new Date().toISOString(),
    });
    await offlineDraftStore.saveBlobWithDurability({
      blobKey: blobBKey,
      draftKey,
      employeeId,
      fileName: "b.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 512,
      blob: makeFile("b.jpg", "image/jpeg", 512),
      savedAt: new Date().toISOString(),
    });
    const attA: EvidenceAttachment = {
      localId: `loc-${ticketId}-A`,
      attachmentId: `att-${ticketId}-A`,
      ticketId,
      ticketItemId: `${ticketId}-I1`,
      employeeId,
      fileName: "a.jpg",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: 512,
      category: "IMAGE",
      uploadState: "LOCAL_SELECTED",
      localBlobKey: blobAKey,
    };
    const attB: EvidenceAttachment = {
      localId: `loc-${ticketId}-B`,
      attachmentId: `att-${ticketId}-B`,
      ticketId,
      ticketItemId: `${ticketId}-I2`,
      employeeId,
      fileName: "b.jpg",
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: 512,
      category: "IMAGE",
      uploadState: "LOCAL_SELECTED",
      localBlobKey: blobBKey,
    };
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId,
        ticketId,
        reason: "Lý do Item A",
        localBlobKeys: [blobAKey, blobBKey],
        items: [
          {
            itemId: `${ticketId}-I1`,
            itemType: "LATE_IN",
            reason: "Lý do Item A",
            submissionMode: "EVIDENCE_EXCEPTION",
            attachments: [attA],
            idempotencyKey: `idem-${ticketId}-I1`,
            status: "WAITING_TO_SEND",
          },
          {
            itemId: `${ticketId}-I2`,
            itemType: "EARLY_OUT",
            reason: "Lý do Item B",
            submissionMode: "REASON_ONLY",
            attachments: [attB],
            idempotencyKey: `idem-${ticketId}-I2`,
            status: "WAITING_TO_SEND",
          },
        ],
      })
    );
    return { draftKey, blobAKey, blobBKey };
  };

  {
    resetEnvironment();
    // RACE-01: Item A then Item B sequential cleanup
    const { draftKey, blobAKey, blobBKey } = await seedTwoItemDraftWithBlobs("TK-RACE-01");
    const step1 = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey,
      employeeId: "u1",
      ticketId: "TK-RACE-01",
      committedItemId: "TK-RACE-01-I1",
      allAuthoritativeSubmittedItemIds: ["TK-RACE-01-I1"],
      allTicketItemsSubmitted: false,
      committedAttachmentBlobKeys: [blobAKey],
    });
    const midDraft = await offlineDraftStore.getDraft(draftKey);
    const step2 = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey,
      employeeId: "u1",
      ticketId: "TK-RACE-01",
      committedItemId: "TK-RACE-01-I2",
      allAuthoritativeSubmittedItemIds: ["TK-RACE-01-I1", "TK-RACE-01-I2"],
      allTicketItemsSubmitted: true,
      committedAttachmentBlobKeys: [blobBKey],
    });
    const finalDraft = await offlineDraftStore.getDraft(draftKey);
    const blobA = await offlineDraftStore.getBlob(blobAKey);
    const blobB = await offlineDraftStore.getBlob(blobBKey);

    recordResult(
      "RACE-01",
      "R12-G01",
      "Sequential cleanup (Item A then Item B) preserves Item B after step 1 and removes entire draft + both blobs after step 2",
      step1.status === "CLEANED" &&
        midDraft?.payload.items?.length === 1 &&
        midDraft.payload.items[0].itemId === "TK-RACE-01-I2" &&
        step2.status === "CLEANED" &&
        finalDraft === null &&
        blobA === null &&
        blobB === null,
      `midCount=${midDraft?.payload.items?.length}, finalDraft=${finalDraft}`
    );
  }

  {
    resetEnvironment();
    // RACE-02: Item B then Item A sequential cleanup
    const { draftKey, blobAKey, blobBKey } = await seedTwoItemDraftWithBlobs("TK-RACE-02");
    const step1 = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey,
      employeeId: "u1",
      ticketId: "TK-RACE-02",
      committedItemId: "TK-RACE-02-I2",
      allAuthoritativeSubmittedItemIds: ["TK-RACE-02-I2"],
      allTicketItemsSubmitted: false,
      committedAttachmentBlobKeys: [blobBKey],
    });
    const midDraft = await offlineDraftStore.getDraft(draftKey);
    const step2 = await offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey,
      employeeId: "u1",
      ticketId: "TK-RACE-02",
      committedItemId: "TK-RACE-02-I1",
      allAuthoritativeSubmittedItemIds: ["TK-RACE-02-I2", "TK-RACE-02-I1"],
      allTicketItemsSubmitted: true,
      committedAttachmentBlobKeys: [blobAKey],
    });
    const finalDraft = await offlineDraftStore.getDraft(draftKey);
    const blobA = await offlineDraftStore.getBlob(blobAKey);
    const blobB = await offlineDraftStore.getBlob(blobBKey);

    recordResult(
      "RACE-02",
      "R12-G01",
      "Reverse sequential cleanup (Item B then Item A) preserves Item A after step 1 and removes entire draft + both blobs after step 2",
      step1.status === "CLEANED" &&
        midDraft?.payload.items?.length === 1 &&
        midDraft.payload.items[0].itemId === "TK-RACE-02-I1" &&
        step2.status === "CLEANED" &&
        finalDraft === null &&
        blobA === null &&
        blobB === null,
      `midItem=${midDraft?.payload.items?.[0]?.itemId}, finalDraft=${finalDraft}`
    );
  }

  {
    resetEnvironment();
    // RACE-03: Overlapping concurrent Item A + Item B cleanup with read delay
    const { draftKey, blobAKey, blobBKey } = await seedTwoItemDraftWithBlobs("TK-RACE-03");
    offlineDraftStore.simulateCleanupReadDelayMsForQa = 25;

    const [resA, resB] = await Promise.all([
      offlineDraftStore.cleanupCommittedTicketDraft({
        draftKey,
        employeeId: "u1",
        ticketId: "TK-RACE-03",
        committedItemId: "TK-RACE-03-I1",
        allAuthoritativeSubmittedItemIds: ["TK-RACE-03-I1"],
        allTicketItemsSubmitted: false,
        committedAttachmentBlobKeys: [blobAKey],
      }),
      offlineDraftStore.cleanupCommittedTicketDraft({
        draftKey,
        employeeId: "u1",
        ticketId: "TK-RACE-03",
        committedItemId: "TK-RACE-03-I2",
        allAuthoritativeSubmittedItemIds: ["TK-RACE-03-I2"],
        allTicketItemsSubmitted: false,
        committedAttachmentBlobKeys: [blobBKey],
      }),
    ]);

    offlineDraftStore.simulateCleanupReadDelayMsForQa = 0;

    const afterConcurrentDraft = await offlineDraftStore.getDraft(draftKey);
    const rawInIdb = await offlineDraftStore.hasRawRecordInIndexedDbForQa("drafts", draftKey);
    const blobA = await offlineDraftStore.getBlob(blobAKey);
    const blobB = await offlineDraftStore.getBlob(blobBKey);

    recordResult(
      "RACE-03",
      "R12-G01",
      "Overlapping concurrent Item A + Item B cleanup serializes per draftKey so neither committed item is resurrected and draft + blobs are completely removed",
      resA.status === "CLEANED" &&
        (resB.status === "CLEANED" || resB.status === "SKIPPED") &&
        afterConcurrentDraft === null &&
        rawInIdb === false &&
        blobA === null &&
        blobB === null,
      `resA=${resA.status}, resB=${resB.status}, afterDraft=${afterConcurrentDraft}, rawInIdb=${rawInIdb}`
    );
  }

  {
    resetEnvironment();
    // RACE-04: Concurrent cleanup where one item succeeds and the second fails IndexedDB delete
    const { draftKey, blobAKey, blobBKey } = await seedTwoItemDraftWithBlobs("TK-RACE-04");
    offlineDraftStore.simulateCleanupReadDelayMsForQa = 15;

    const p1 = offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey,
      employeeId: "u1",
      ticketId: "TK-RACE-04",
      committedItemId: "TK-RACE-04-I1",
      allAuthoritativeSubmittedItemIds: ["TK-RACE-04-I1"],
      allTicketItemsSubmitted: false,
      committedAttachmentBlobKeys: [blobAKey],
    });
    fakeIdb.faults.failAllDeletes = true;
    const p2 = offlineDraftStore.cleanupCommittedTicketDraft({
      draftKey,
      employeeId: "u1",
      ticketId: "TK-RACE-04",
      committedItemId: "TK-RACE-04-I2",
      allAuthoritativeSubmittedItemIds: ["TK-RACE-04-I1", "TK-RACE-04-I2"],
      allTicketItemsSubmitted: true,
      committedAttachmentBlobKeys: [blobBKey],
    });

    const [r1, r2] = await Promise.all([p1, p2]);
    offlineDraftStore.simulateCleanupReadDelayMsForQa = 0;
    fakeIdb.faults.failAllDeletes = false;

    const activeDraft = await offlineDraftStore.getDraft(draftKey);
    const reconcileRes = await offlineDraftStore.reconcileDraftAgainstAuthoritativeTicket({
      draftKey,
      employeeId: "u1",
      ticketId: "TK-RACE-04",
      authoritativeSubmittedItemIds: ["TK-RACE-04-I1", "TK-RACE-04-I2"],
      allTicketItemsSubmitted: true,
    });
    const rawInIdbAfterReconcile = await offlineDraftStore.hasRawRecordInIndexedDbForQa(
      "drafts",
      draftKey
    );

    recordResult(
      "RACE-04",
      "R12-G01",
      "Concurrent cleanup where final delete fails never exposes committed items as editable and reconciles cleanly upon recovery",
      (r1.status === "FAILED" || r2.status === "FAILED") &&
        activeDraft === null &&
        reconcileRes.status === "CLEANED" &&
        rawInIdbAfterReconcile === false,
      `r1=${r1.status}, r2=${r2.status}, activeDraft=${activeDraft}, reconcile=${reconcileRes.status}, rawAfter=${rawInIdbAfterReconcile}`
    );
  }

  {
    resetEnvironment();
    // RACE-05: 3-item ticket with overlapping concurrent Item A + Item B commits while Item C remains pending
    const draftKey = "u1::TK-RACE-05";
    await offlineDraftStore.saveBlobWithDurability({
      blobKey: "blob-r05-A",
      draftKey,
      employeeId: "u1",
      fileName: "a.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 256,
      blob: makeFile("a.jpg", "image/jpeg", 256),
      savedAt: new Date().toISOString(),
    });
    await offlineDraftStore.saveBlobWithDurability({
      blobKey: "blob-r05-B",
      draftKey,
      employeeId: "u1",
      fileName: "b.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 256,
      blob: makeFile("b.jpg", "image/jpeg", 256),
      savedAt: new Date().toISOString(),
    });
    await offlineDraftStore.saveBlobWithDurability({
      blobKey: "blob-r05-C",
      draftKey,
      employeeId: "u1",
      fileName: "c.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 256,
      blob: makeFile("c.jpg", "image/jpeg", 256),
      savedAt: new Date().toISOString(),
    });

    const mkAtt = (id: string, itemId: string, blobKey: string, fileName: string): EvidenceAttachment => ({
      localId: `loc-${id}`,
      attachmentId: id,
      ticketId: "TK-RACE-05",
      ticketItemId: itemId,
      employeeId: "u1",
      fileName,
      mimeType: "image/jpeg",
      extension: "jpg",
      sizeBytes: 256,
      category: "IMAGE",
      uploadState: "LOCAL_SELECTED",
      localBlobKey: blobKey,
    });

    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-RACE-05",
        reason: "Lý do A",
        localBlobKeys: ["blob-r05-A", "blob-r05-B", "blob-r05-C"],
        items: [
          {
            itemId: "TK-RACE-05-I1",
            itemType: "LATE_IN",
            reason: "Lý do A đã gửi",
            submissionMode: "EVIDENCE_EXCEPTION",
            attachments: [mkAtt("att-r05-a", "TK-RACE-05-I1", "blob-r05-A", "a.jpg")],
            idempotencyKey: "idem-r05-I1",
            status: "WAITING_TO_SEND",
          },
          {
            itemId: "TK-RACE-05-I2",
            itemType: "EARLY_OUT",
            reason: "Lý do B đã gửi",
            submissionMode: "EVIDENCE_EXCEPTION",
            attachments: [mkAtt("att-r05-b", "TK-RACE-05-I2", "blob-r05-B", "b.jpg")],
            idempotencyKey: "idem-r05-I2",
            status: "WAITING_TO_SEND",
          },
          {
            itemId: "TK-RACE-05-I3",
            itemType: "MISSING_OUT",
            reason: "Lý do C chưa gửi phải còn nguyên",
            submissionMode: "REASON_ONLY",
            attachments: [mkAtt("att-r05-c", "TK-RACE-05-I3", "blob-r05-C", "c.jpg")],
            idempotencyKey: "idem-r05-I3",
            status: "WAITING_TO_SEND",
          },
        ],
      })
    );

    offlineDraftStore.simulateCleanupReadDelayMsForQa = 25;
    await Promise.all([
      offlineDraftStore.cleanupCommittedTicketDraft({
        draftKey,
        employeeId: "u1",
        ticketId: "TK-RACE-05",
        committedItemId: "TK-RACE-05-I1",
        allAuthoritativeSubmittedItemIds: ["TK-RACE-05-I1"],
        allTicketItemsSubmitted: false,
        committedAttachmentBlobKeys: ["blob-r05-A"],
      }),
      offlineDraftStore.cleanupCommittedTicketDraft({
        draftKey,
        employeeId: "u1",
        ticketId: "TK-RACE-05",
        committedItemId: "TK-RACE-05-I2",
        allAuthoritativeSubmittedItemIds: ["TK-RACE-05-I2"],
        allTicketItemsSubmitted: false,
        committedAttachmentBlobKeys: ["blob-r05-B"],
      }),
    ]);
    offlineDraftStore.simulateCleanupReadDelayMsForQa = 0;

    const remainingDraft = await offlineDraftStore.getDraft(draftKey);
    const blobA = await offlineDraftStore.getBlob("blob-r05-A");
    const blobB = await offlineDraftStore.getBlob("blob-r05-B");
    const blobC = await offlineDraftStore.getBlob("blob-r05-C");

    recordResult(
      "RACE-05",
      "R12-G01",
      "Concurrent Item A + Item B cleanup on 3-item ticket leaves ONLY pending Item C and blob-C matching authoritative server state",
      remainingDraft?.payload.items?.length === 1 &&
        remainingDraft.payload.items[0].itemId === "TK-RACE-05-I3" &&
        remainingDraft.payload.items[0].reason === "Lý do C chưa gửi phải còn nguyên" &&
        remainingDraft.payload.items[0].submissionMode === "REASON_ONLY" &&
        remainingDraft.payload.items[0].idempotencyKey === "idem-r05-I3" &&
        blobA === null &&
        blobB === null &&
        blobC?.fileName === "c.jpg",
      `remainingItems=${JSON.stringify(remainingDraft?.payload.items?.map((i) => i.itemId))}, blobA=${!!blobA}, blobB=${!!blobB}, blobC=${blobC?.fileName}`
    );
  }

  {
    resetEnvironment();
    // RACE-06: No duplicate Submit of already-committed items after concurrent cleanup
    const harness = makeAppHarness();
    try {
      const ctx = harness.getCtx();
      const ticket = makeTicketFixture({
        id: "TK-RACE-06",
        ticketItems: [
          makeMutableItem("TK-RACE-06", "TK-RACE-06-I1", "LATE_IN"),
          makeMutableItem("TK-RACE-06", "TK-RACE-06-I2", "EARLY_OUT"),
        ],
      });
      await seedBackendAndContextTicket(ctx, ticket);

      const submit1 = await ctx.submitTicketExplanation({
        ticketId: "TK-RACE-06",
        itemId: "TK-RACE-06-I1",
        submissionMode: "REASON_ONLY",
        reasonText: "Giải trình mục 1",
        attachments: [],
      });

      const duplicateAttempt = await ctx.submitTicketExplanation({
        ticketId: "TK-RACE-06",
        itemId: "TK-RACE-06-I1",
        submissionMode: "REASON_ONLY",
        reasonText: "Thử gửi trùng mục 1",
        attachments: [],
      });

      recordResult(
        "RACE-06",
        "R12-G01",
        "Already-committed item cannot be re-submitted after cleanup (rejected cleanly without corrupting committed snapshot)",
        submit1.success === true && duplicateAttempt.success === false,
        `submit1=${submit1.success}, dup=${duplicateAttempt.success} (${duplicateAttempt.message})`
      );
    } finally {
      harness.unmount();
    }
  }

  {
    resetEnvironment();
    // RACE-07: Unrelated Tickets are unaffected during concurrent cleanups
    await seedTwoItemDraftWithBlobs("TK-RACE-07A", "u1");
    await seedTwoItemDraftWithBlobs("TK-RACE-07B", "u1");
    await offlineDraftStore.saveDraftWithDurability(
      makeDraftRecord({
        employeeId: "u1",
        ticketId: "TK-UNTOUCHED",
        reason: "Ticket độc lập không bị ảnh hưởng",
      })
    );

    offlineDraftStore.simulateCleanupReadDelayMsForQa = 20;
    await Promise.all([
      offlineDraftStore.cleanupCommittedTicketDraft({
        draftKey: "u1::TK-RACE-07A",
        employeeId: "u1",
        ticketId: "TK-RACE-07A",
        committedItemId: "TK-RACE-07A-I1",
        allAuthoritativeSubmittedItemIds: ["TK-RACE-07A-I1"],
        allTicketItemsSubmitted: false,
      }),
      offlineDraftStore.cleanupCommittedTicketDraft({
        draftKey: "u1::TK-RACE-07B",
        employeeId: "u1",
        ticketId: "TK-RACE-07B",
        committedItemId: "TK-RACE-07B-I2",
        allAuthoritativeSubmittedItemIds: ["TK-RACE-07B-I2"],
        allTicketItemsSubmitted: false,
      }),
    ]);
    offlineDraftStore.simulateCleanupReadDelayMsForQa = 0;

    const draft7A = await offlineDraftStore.getDraft("u1::TK-RACE-07A");
    const draft7B = await offlineDraftStore.getDraft("u1::TK-RACE-07B");
    const draftUntouched = await offlineDraftStore.getDraft("u1::TK-UNTOUCHED");

    recordResult(
      "RACE-07",
      "R12-G01",
      "Concurrent cleanups across different Tickets isolate per-key locks without affecting unrelated Tickets",
      draft7A?.payload.items?.length === 1 &&
        draft7A.payload.items[0].itemId === "TK-RACE-07A-I2" &&
        draft7B?.payload.items?.length === 1 &&
        draft7B.payload.items[0].itemId === "TK-RACE-07B-I1" &&
        draftUntouched?.payload.reason === "Ticket độc lập không bị ảnh hưởng",
      `7A=${draft7A?.payload.items?.[0]?.itemId}, 7B=${draft7B?.payload.items?.[0]?.itemId}, untouched="${draftUntouched?.payload.reason}"`
    );
  }

  // =========================================================================
  // SUMMARY
  // =========================================================================
  const passCount = results.filter((r) => r.status === "PASS").length;
  const failCount = results.filter((r) => r.status === "FAIL").length;

  console.log("\n======================================================================");
  console.log(
    `HH-780 R1.3 STORAGE & CLEANUP QA SUMMARY: ${passCount}/${results.length} PASS, ${failCount} FAIL`
  );
  console.log("======================================================================");

  if (failCount > 0) {
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error("Fatal error in verify-hh780-r13-storage-cleanup:", err);
  process.exit(1);
});
