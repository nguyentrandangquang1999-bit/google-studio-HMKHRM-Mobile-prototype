/**
 * Selective IndexedDB Offline Draft & Binary Blob Store
 * Database: hmk_hrm_offline_drafts_v1
 *
 * GOVERNANCE (R1.1-B07, R1.2-B10, R1.2 F09/F11, R1.3 F01/F02/F03/F05/G01):
 * - Supports both BOUND_TO_TICKET (${employeeId}::${ticketId})
 *   and PROVISIONAL_UNBOUND (provisional::${employeeId}::${shiftId}::${actionType}::${violationType}::${workDate}).
 * - NEVER calls localStorage.clear() or sessionStorage.clear().
 * - Cleans up selectively by draftKey (post-confirm), itemId (partial multi-item), or employeeId (on logout).
 * - R12-F01: Strictly monotonic in-session revision authority ensures a newer MEMORY_ONLY fallback record
 *   is NEVER overwritten or shadowed by an older stale IndexedDB record when IndexedDB becomes readable again.
 * - R12-F02: Never swallows IndexedDB deletion/cleanup transaction errors; distinguishes SERVER_COMMITTED,
 *   LOCAL_CLEANUP_COMPLETED, and LOCAL_CLEANUP_FAILED while remaining idempotent across retries.
 * - R12-G01: Per-draftKey serialized mutation queue + cumulative server-committed item tracking prevents
 *   overlapping item cleanups from resurrecting committed items or leaking committed blobs.
 */

import type {
  DraftCleanupResult,
  OfflineDraftRecord,
  OfflineStorageDurability,
  OfflineStorageSaveResult,
} from "@/types/attendanceEvidence";
import { buildBoundDraftKey } from "@/lib/evidenceValidation";
import { EMPLOYEE_COPY } from "@/lib/attendancePresentationLabels";

const DB_NAME = "hmk_hrm_offline_drafts_v1";
const DB_VERSION = 1;
const STORE_DRAFTS = "drafts";
const STORE_BLOBS = "blobs";

export interface StoredLocalBlob {
  blobKey: string;
  draftKey: string;
  employeeId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  savedAt: string;
  /** R12-F01: Strictly monotonic in-session revision counter */
  sessionRevision?: number;
  /** R11-F11 / R12-F01: Durability tier of this blob revision */
  storageDurability?: Exclude<OfflineStorageDurability, "SAVE_FAILED">;
}

interface PendingCleanupState {
  draftKey: string;
  employeeId: string;
  ticketId: string;
  allTicketItemsSubmitted: boolean;
  committedItemIds: Set<string>;
  committedBlobKeys: Set<string>;
  lastErrorMessage: string;
  failedAt: string;
}

class OfflineDraftStore {
  private memDrafts = new Map<string, OfflineDraftRecord>();
  private memBlobs = new Map<string, StoredLocalBlob>();

  /** R12-F01: Monotonic session revision generator (never relies on wall-clock timestamps alone) */
  private sessionRevisionCounter = 0;
  private latestDraftRevisionByKey = new Map<string, number>();
  private latestBlobRevisionByKey = new Map<string, number>();

  /**
   * R12-F02 / R12-F03 / R12-G01: Authoritative in-session registry of server-committed items & full tickets
   * per draftKey so stale persisted drafts in IndexedDB can NEVER become editable after SERVER_COMMITTED,
   * even if local IndexedDB cleanup failed temporarily.
   */
  private committedItemIdsByDraftKey = new Map<string, Set<string>>();
  private fullyCommittedDraftRevisionByKey = new Map<string, number>();
  private pendingCleanupByDraftKey = new Map<string, PendingCleanupState>();

  /** R12-G01: Per-draftKey FIFO serialization queue (does NOT block unrelated draftKeys) */
  private draftKeyLocks = new Map<string, Promise<unknown>>();

  /** QA-only fault hook to test truthful SAVE_FAILED error handling (F01 / R11-F11) */
  public simulateSaveFailureForQa = false;
  /** QA-only fault hook to simulate IndexedDB failure falling back to MEMORY_ONLY (R11-F11 / R12-F01) */
  public simulateIndexedDbFailureForQa = false;
  /** QA-only fault hook to simulate IndexedDB write failure while allowing reads (R12-F01) */
  public simulateIndexedDbWriteFailureForQa = false;
  /** QA-only fault hook to simulate Blob persistence SAVE_FAILED (R11-F11) */
  public simulateBlobSaveFailureForQa = false;
  /** QA-only fault hook to simulate post-commit draft cleanup failure (R11-F09 / R12-F02) */
  public simulateCleanupFailureForQa = false;
  /** QA-only hook to inject artificial delay after initial read inside cleanup to test R12-G01 concurrency */
  public simulateCleanupReadDelayMsForQa = 0;

  private nextRevision(): number {
    this.sessionRevisionCounter += 1;
    return this.sessionRevisionCounter;
  }

  private hasIndexedDB(): boolean {
    return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
  }

  /**
   * R12-G01: Serializes mutations scoped to a single draftKey while allowing
   * different draftKeys (unrelated tickets / employees) to execute concurrently.
   */
  private withDraftKeyLock<T>(draftKey: string, task: () => Promise<T>): Promise<T> {
    const prev = this.draftKeyLocks.get(draftKey) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(() => task());
    const tracked = next
      .catch(() => undefined)
      .finally(() => {
        if (this.draftKeyLocks.get(draftKey) === tracked) {
          this.draftKeyLocks.delete(draftKey);
        }
      });
    this.draftKeyLocks.set(draftKey, tracked);
    return next;
  }

  private openDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      if (this.simulateIndexedDbFailureForQa) {
        reject(new Error("INDEXEDDB_UNAVAILABLE_QA"));
        return;
      }
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
          const draftStore = db.createObjectStore(STORE_DRAFTS, { keyPath: "draftKey" });
          draftStore.createIndex("byEmployee", "employeeId", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_BLOBS)) {
          const blobStore = db.createObjectStore(STORE_BLOBS, { keyPath: "blobKey" });
          blobStore.createIndex("byDraft", "draftKey", { unique: false });
          blobStore.createIndex("byEmployee", "employeeId", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("IDB_OPEN_FAILED"));
    });
  }

  /**
   * Filters out any already-committed items or full-ticket tombstones from a candidate draft record
   * so a stale persisted IndexedDB draft can NEVER resurrect a submitted item as editable (R12-F02 / R12-F03).
   */
  private sanitizeDraftAgainstCommittedState(
    draft: OfflineDraftRecord | null | undefined
  ): OfflineDraftRecord | null {
    if (!draft) return null;
    const fullCommitRev = this.fullyCommittedDraftRevisionByKey.get(draft.draftKey);
    if (
      fullCommitRev !== undefined &&
      (draft.sessionRevision ?? 0) <= fullCommitRev
    ) {
      return null;
    }

    const committedItems = this.committedItemIdsByDraftKey.get(draft.draftKey);
    if (
      committedItems &&
      committedItems.size > 0 &&
      Array.isArray(draft.payload.items)
    ) {
      const filteredItems = draft.payload.items.filter(
        (it) => !committedItems.has(it.itemId)
      );
      if (filteredItems.length === 0) {
        return null;
      }
      if (filteredItems.length !== draft.payload.items.length) {
        const validBlobKeys = new Set<string>(
          filteredItems.flatMap((it) =>
            (it.attachments || [])
              .map((a) => a.localBlobKey)
              .filter((k): k is string => Boolean(k))
          )
        );
        return {
          ...draft,
          localBlobKeys: Array.from(validBlobKeys),
          payload: {
            ...draft.payload,
            items: filteredItems,
          },
        };
      }
    }
    return draft;
  }

  /**
   * R12-F01: Deterministic authority resolution when the same draftKey exists in both
   * session memory (`memDrafts`) and IndexedDB (`idbDraft`).
   * - Never uses wall-clock timestamps alone.
   * - Always preserves the higher monotonic `sessionRevision` in the current session.
   * - Never allows an older IndexedDB record to replace a newer MEMORY_ONLY record.
   */
  private resolveAuthoritativeDraftRecord(
    draftKey: string,
    idbDraft: OfflineDraftRecord | null | undefined,
    memDraft: OfflineDraftRecord | null | undefined
  ): OfflineDraftRecord | null {
    const cleanIdb = this.sanitizeDraftAgainstCommittedState(idbDraft);
    const cleanMem = this.sanitizeDraftAgainstCommittedState(memDraft);

    if (cleanMem && !cleanIdb) return cleanMem;
    if (cleanIdb && !cleanMem) return cleanIdb;
    if (!cleanMem && !cleanIdb) return null;

    const memRev = cleanMem!.sessionRevision ?? 0;
    const idbRev = cleanIdb!.sessionRevision ?? 0;

    if (memRev > idbRev) {
      return cleanMem!;
    }
    if (idbRev > memRev) {
      return cleanIdb!;
    }
    // Equal sessionRevision: prefer MEMORY_ONLY if present in memDrafts
    if (cleanMem!.storageDurability === "MEMORY_ONLY") {
      return cleanMem!;
    }
    return cleanIdb!;
  }

  /**
   * R12-F01: Deterministic authority resolution for binary blobs across IndexedDB and session memory.
   */
  private resolveAuthoritativeBlobRecord(
    idbBlob: StoredLocalBlob | null | undefined,
    memBlob: StoredLocalBlob | null | undefined
  ): StoredLocalBlob | null {
    if (memBlob && !idbBlob) return memBlob;
    if (idbBlob && !memBlob) return idbBlob;
    if (!memBlob && !idbBlob) return null;

    const memRev = memBlob!.sessionRevision ?? 0;
    const idbRev = idbBlob!.sessionRevision ?? 0;

    if (memRev >= idbRev) {
      return memBlob!;
    }
    return idbBlob!;
  }

  /**
   * R11-F11 + R12-F01 + R12-F05: Explicit durability-classified draft persistence.
   * Returns DURABLE_SAVED (IndexedDB committed), MEMORY_ONLY (session-only fallback),
   * or SAVE_FAILED (not saved). Uses natural Vietnamese copy without leaking enum identifiers.
   */
  async saveDraftWithDurability(
    draft: OfflineDraftRecord
  ): Promise<OfflineStorageSaveResult<OfflineDraftRecord>> {
    if (this.simulateSaveFailureForQa) {
      return {
        outcome: "SAVE_FAILED",
        errorMessage: EMPLOYEE_COPY.DRAFT_SAVE_FAILED_MESSAGE,
      };
    }

    const revision = this.nextRevision();
    this.latestDraftRevisionByKey.set(draft.draftKey, revision);

    // Filter out any already-committed items for this draftKey so a late auto-save never resurrects them
    const committedItems = this.committedItemIdsByDraftKey.get(draft.draftKey);
    const filteredItems =
      committedItems && committedItems.size > 0 && Array.isArray(draft.payload.items)
        ? draft.payload.items.filter((it) => !committedItems.has(it.itemId))
        : draft.payload.items;

    const baseNormalized: OfflineDraftRecord = {
      ...draft,
      payload:
        filteredItems !== undefined
          ? { ...draft.payload, items: filteredItems }
          : draft.payload,
      sessionRevision: revision,
      updatedAt: new Date().toISOString(),
    };

    if (
      !this.hasIndexedDB() ||
      this.simulateIndexedDbFailureForQa ||
      this.simulateIndexedDbWriteFailureForQa
    ) {
      const memRecord: OfflineDraftRecord = {
        ...baseNormalized,
        storageDurability: "MEMORY_ONLY",
      };
      const currentMemRev = this.memDrafts.get(memRecord.draftKey)?.sessionRevision ?? -1;
      if (revision >= currentMemRev) {
        this.memDrafts.set(memRecord.draftKey, memRecord);
      }
      return {
        outcome: "MEMORY_ONLY",
        record: this.memDrafts.get(memRecord.draftKey) ?? memRecord,
        errorMessage: EMPLOYEE_COPY.DRAFT_MEMORY_ONLY_NOTICE,
      };
    }

    try {
      const durableRecord: OfflineDraftRecord = {
        ...baseNormalized,
        storageDurability: "DURABLE_SAVED",
      };
      const db = await this.openDB();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_DRAFTS, "readwrite");
          const req = tx.objectStore(STORE_DRAFTS).put(durableRecord);
          req.onerror = () => reject(req.error || tx.error || new Error("IDB_PUT_FAILED"));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error("IDB_TX_ERROR"));
          tx.onabort = () => reject(tx.error || new Error("IDB_TX_ABORTED"));
        });
      } finally {
        db.close();
      }

      // R12-F01 Guard 8: Prevent an older async write from overwriting a newer logical revision
      const latestStartedRev =
        this.latestDraftRevisionByKey.get(durableRecord.draftKey) ?? revision;
      const existingMem = this.memDrafts.get(durableRecord.draftKey);
      if (existingMem && (existingMem.sessionRevision ?? 0) > revision) {
        return {
          outcome: existingMem.storageDurability ?? "MEMORY_ONLY",
          record: existingMem,
        };
      }
      if (latestStartedRev === revision) {
        this.memDrafts.delete(durableRecord.draftKey);
      } else if (existingMem && (existingMem.sessionRevision ?? 0) <= revision) {
        this.memDrafts.delete(durableRecord.draftKey);
      }

      return {
        outcome: "DURABLE_SAVED",
        record: durableRecord,
      };
    } catch {
      const memRecord: OfflineDraftRecord = {
        ...baseNormalized,
        storageDurability: "MEMORY_ONLY",
      };
      const existingMem = this.memDrafts.get(memRecord.draftKey);
      if (!existingMem || (existingMem.sessionRevision ?? 0) <= revision) {
        this.memDrafts.set(memRecord.draftKey, memRecord);
      }
      const authoritativeMem = this.memDrafts.get(memRecord.draftKey) ?? memRecord;
      return {
        outcome: "MEMORY_ONLY",
        record: authoritativeMem,
        errorMessage: EMPLOYEE_COPY.DRAFT_MEMORY_ONLY_NOTICE,
      };
    }
  }

  async saveDraft(draft: OfflineDraftRecord): Promise<OfflineDraftRecord> {
    const res = await this.saveDraftWithDurability(draft);
    if (res.outcome === "SAVE_FAILED" || !res.record) {
      throw new Error("SAVE_FAILED");
    }
    return res.record;
  }

  async getDraft(draftKey: string): Promise<OfflineDraftRecord | null> {
    const memDraft = this.memDrafts.get(draftKey) ?? null;
    if (!this.hasIndexedDB() || this.simulateIndexedDbFailureForQa) {
      return this.resolveAuthoritativeDraftRecord(draftKey, null, memDraft);
    }

    try {
      const db = await this.openDB();
      let idbResult: OfflineDraftRecord | null = null;
      try {
        idbResult = await new Promise<OfflineDraftRecord | null>((resolve, reject) => {
          const tx = db.transaction(STORE_DRAFTS, "readonly");
          const req = tx.objectStore(STORE_DRAFTS).get(draftKey);
          req.onsuccess = () => resolve((req.result as OfflineDraftRecord) ?? null);
          req.onerror = () => reject(req.error || new Error("IDB_GET_FAILED"));
          tx.onerror = () => reject(tx.error || new Error("IDB_TX_ERROR"));
          tx.onabort = () => reject(tx.error || new Error("IDB_TX_ABORTED"));
        });
      } finally {
        db.close();
      }
      // Re-read memDraft after async IDB read in case an in-session write completed meanwhile
      const latestMemDraft = this.memDrafts.get(draftKey) ?? memDraft;
      return this.resolveAuthoritativeDraftRecord(draftKey, idbResult, latestMemDraft);
    } catch {
      const latestMemDraft = this.memDrafts.get(draftKey) ?? memDraft;
      return this.resolveAuthoritativeDraftRecord(draftKey, null, latestMemDraft);
    }
  }

  async listDraftsForEmployee(employeeId: string): Promise<OfflineDraftRecord[]> {
    const memList = Array.from(this.memDrafts.values()).filter(
      (d) => d.employeeId === employeeId
    );
    if (!this.hasIndexedDB() || this.simulateIndexedDbFailureForQa) {
      return memList
        .map((d) => this.resolveAuthoritativeDraftRecord(d.draftKey, null, d))
        .filter((d): d is OfflineDraftRecord => d !== null);
    }

    try {
      const db = await this.openDB();
      let idbList: OfflineDraftRecord[] = [];
      try {
        idbList = await new Promise<OfflineDraftRecord[]>((resolve, reject) => {
          const tx = db.transaction(STORE_DRAFTS, "readonly");
          const idx = tx.objectStore(STORE_DRAFTS).index("byEmployee");
          const req = idx.getAll(employeeId);
          req.onsuccess = () => resolve((req.result as OfflineDraftRecord[]) || []);
          req.onerror = () => reject(req.error || new Error("IDB_INDEX_GETALL_FAILED"));
          tx.onerror = () => reject(tx.error || new Error("IDB_TX_ERROR"));
          tx.onabort = () => reject(tx.error || new Error("IDB_TX_ABORTED"));
        });
      } finally {
        db.close();
      }

      const allKeys = new Set<string>();
      const idbByKey = new Map<string, OfflineDraftRecord>();
      for (const d of idbList) {
        if (d.employeeId === employeeId) {
          allKeys.add(d.draftKey);
          idbByKey.set(d.draftKey, d);
        }
      }
      const memByKey = new Map<string, OfflineDraftRecord>();
      for (const d of this.memDrafts.values()) {
        if (d.employeeId === employeeId) {
          allKeys.add(d.draftKey);
          memByKey.set(d.draftKey, d);
        }
      }

      const resolved: OfflineDraftRecord[] = [];
      for (const key of allKeys) {
        const winner = this.resolveAuthoritativeDraftRecord(
          key,
          idbByKey.get(key) ?? null,
          memByKey.get(key) ?? null
        );
        if (winner && winner.employeeId === employeeId) {
          resolved.push(winner);
        }
      }
      return resolved;
    } catch {
      return memList
        .map((d) => this.resolveAuthoritativeDraftRecord(d.draftKey, null, d))
        .filter((d): d is OfflineDraftRecord => d !== null);
    }
  }

  /**
   * R11-F11 + R12-F01 + R12-F05: Explicit durability-classified binary blob persistence.
   */
  async saveBlobWithDurability(
    record: StoredLocalBlob
  ): Promise<OfflineStorageSaveResult<StoredLocalBlob>> {
    if (this.simulateSaveFailureForQa || this.simulateBlobSaveFailureForQa) {
      return {
        outcome: "SAVE_FAILED",
        errorMessage: EMPLOYEE_COPY.BLOB_SAVE_FAILED_MESSAGE,
      };
    }

    const revision = this.nextRevision();
    this.latestBlobRevisionByKey.set(record.blobKey, revision);

    const baseRecord: StoredLocalBlob = {
      ...record,
      sessionRevision: revision,
      savedAt: record.savedAt || new Date().toISOString(),
    };

    if (
      !this.hasIndexedDB() ||
      this.simulateIndexedDbFailureForQa ||
      this.simulateIndexedDbWriteFailureForQa
    ) {
      const memRecord: StoredLocalBlob = {
        ...baseRecord,
        storageDurability: "MEMORY_ONLY",
      };
      const existingMem = this.memBlobs.get(record.blobKey);
      if (!existingMem || (existingMem.sessionRevision ?? 0) <= revision) {
        this.memBlobs.set(record.blobKey, memRecord);
      }
      return {
        outcome: "MEMORY_ONLY",
        record: this.memBlobs.get(record.blobKey) ?? memRecord,
        errorMessage: EMPLOYEE_COPY.BLOB_MEMORY_ONLY_NOTICE,
      };
    }

    try {
      const durableRecord: StoredLocalBlob = {
        ...baseRecord,
        storageDurability: "DURABLE_SAVED",
      };
      const db = await this.openDB();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_BLOBS, "readwrite");
          const req = tx.objectStore(STORE_BLOBS).put(durableRecord);
          req.onerror = () => reject(req.error || tx.error || new Error("IDB_BLOB_PUT_FAILED"));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error("IDB_TX_ERROR"));
          tx.onabort = () => reject(tx.error || new Error("IDB_TX_ABORTED"));
        });
      } finally {
        db.close();
      }

      const existingMem = this.memBlobs.get(record.blobKey);
      if (existingMem && (existingMem.sessionRevision ?? 0) > revision) {
        return {
          outcome: existingMem.storageDurability ?? "MEMORY_ONLY",
          record: existingMem,
        };
      }
      this.memBlobs.delete(record.blobKey);

      return {
        outcome: "DURABLE_SAVED",
        record: durableRecord,
      };
    } catch {
      const memRecord: StoredLocalBlob = {
        ...baseRecord,
        storageDurability: "MEMORY_ONLY",
      };
      const existingMem = this.memBlobs.get(record.blobKey);
      if (!existingMem || (existingMem.sessionRevision ?? 0) <= revision) {
        this.memBlobs.set(record.blobKey, memRecord);
      }
      return {
        outcome: "MEMORY_ONLY",
        record: this.memBlobs.get(record.blobKey) ?? memRecord,
        errorMessage: EMPLOYEE_COPY.BLOB_MEMORY_ONLY_NOTICE,
      };
    }
  }

  async saveBlob(record: StoredLocalBlob): Promise<void> {
    const res = await this.saveBlobWithDurability(record);
    if (res.outcome === "SAVE_FAILED") {
      throw new Error("SAVE_FAILED");
    }
  }

  async getBlob(blobKey: string): Promise<StoredLocalBlob | null> {
    const memBlob = this.memBlobs.get(blobKey) ?? null;
    if (!this.hasIndexedDB() || this.simulateIndexedDbFailureForQa) {
      return this.resolveAuthoritativeBlobRecord(null, memBlob);
    }

    try {
      const db = await this.openDB();
      let idbBlob: StoredLocalBlob | null = null;
      try {
        idbBlob = await new Promise<StoredLocalBlob | null>((resolve, reject) => {
          const tx = db.transaction(STORE_BLOBS, "readonly");
          const req = tx.objectStore(STORE_BLOBS).get(blobKey);
          req.onsuccess = () => resolve((req.result as StoredLocalBlob) ?? null);
          req.onerror = () => reject(req.error || new Error("IDB_BLOB_GET_FAILED"));
          tx.onerror = () => reject(tx.error || new Error("IDB_TX_ERROR"));
          tx.onabort = () => reject(tx.error || new Error("IDB_TX_ABORTED"));
        });
      } finally {
        db.close();
      }
      const latestMemBlob = this.memBlobs.get(blobKey) ?? memBlob;
      return this.resolveAuthoritativeBlobRecord(idbBlob, latestMemBlob);
    } catch {
      const latestMemBlob = this.memBlobs.get(blobKey) ?? memBlob;
      return this.resolveAuthoritativeBlobRecord(null, latestMemBlob);
    }
  }

  /**
   * R1.2-B10 & R1.4-B06: Binds a PROVISIONAL_UNBOUND Draft (Security or Travel) to an authoritative backend ticketId
   * without losing local blobs or idempotency keys.
   */
  async bindProvisionalDraftToTicket(
    provisionalDraftKey: string,
    authoritativeTicketId: string
  ): Promise<OfflineDraftRecord | null> {
    const existing = await this.getDraft(provisionalDraftKey);
    if (!existing) return null;

    const boundKey = buildBoundDraftKey(existing.employeeId, authoritativeTicketId);
    const boundDraft: OfflineDraftRecord = {
      ...existing,
      draftKey: boundKey,
      bindingState: "BOUND_TO_TICKET",
      ticketId: authoritativeTicketId,
      payload: {
        ...existing.payload,
        attachments: existing.payload.attachments.map((att) => ({
          ...att,
          ticketId: authoritativeTicketId,
        })),
      },
      updatedAt: new Date().toISOString(),
    };

    for (const blobKey of existing.localBlobKeys) {
      const blobRec = await this.getBlob(blobKey);
      if (blobRec) {
        await this.saveBlob({ ...blobRec, draftKey: boundKey });
      }
    }

    const saved = await this.saveDraft(boundDraft);
    if (provisionalDraftKey !== boundKey) {
      await this.deleteDraftRecordOnly(provisionalDraftKey);
    }
    return saved;
  }

  private async deleteDraftRecordOnly(draftKey: string): Promise<void> {
    if (this.simulateCleanupFailureForQa) {
      throw new Error("DRAFT_CLEANUP_FAILED");
    }
    if (this.hasIndexedDB()) {
      const db = await this.openDB();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_DRAFTS, "readwrite");
          const req = tx.objectStore(STORE_DRAFTS).delete(draftKey);
          req.onerror = () => reject(req.error || tx.error || new Error("IDB_DELETE_DRAFT_FAILED"));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error("IDB_TX_ERROR"));
          tx.onabort = () => reject(tx.error || new Error("IDB_TX_ABORTED"));
        });
      } finally {
        db.close();
      }
    }
    this.memDrafts.delete(draftKey);
  }

  /**
   * R12-F02: Deletes a single binary blob from IndexedDB and memory.
   * Never swallows IndexedDB transaction errors; only deletes from memory after
   * persistent IndexedDB transaction completes (when IndexedDB is present).
   */
  async deleteBlob(blobKey: string): Promise<void> {
    if (this.simulateCleanupFailureForQa) {
      throw new Error("DRAFT_CLEANUP_FAILED");
    }
    if (this.hasIndexedDB()) {
      const db = await this.openDB();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_BLOBS, "readwrite");
          const req = tx.objectStore(STORE_BLOBS).delete(blobKey);
          req.onerror = () => reject(req.error || tx.error || new Error("IDB_DELETE_BLOB_FAILED"));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error("IDB_TX_ERROR"));
          tx.onabort = () => reject(tx.error || new Error("IDB_TX_ABORTED"));
        });
      } finally {
        db.close();
      }
    }
    this.memBlobs.delete(blobKey);
  }

  /**
   * Reads a draft directly from IndexedDB without applying in-session committed tombstones,
   * so cleanup routines can discover all persisted blobKeys that need physical deletion.
   */
  private async readRawPersistedDraftForCleanup(
    draftKey: string
  ): Promise<OfflineDraftRecord | null> {
    const mem = this.memDrafts.get(draftKey) ?? null;
    if (!this.hasIndexedDB()) return mem;
    const db = await this.openDB();
    try {
      const idbRec = await new Promise<OfflineDraftRecord | null>((resolve, reject) => {
        const tx = db.transaction(STORE_DRAFTS, "readonly");
        const req = tx.objectStore(STORE_DRAFTS).get(draftKey);
        req.onsuccess = () => resolve((req.result as OfflineDraftRecord) ?? null);
        req.onerror = () => reject(req.error || new Error("IDB_GET_FAILED"));
        tx.onerror = () => reject(tx.error || new Error("IDB_TX_ERROR"));
        tx.onabort = () => reject(tx.error || new Error("IDB_TX_ABORTED"));
      });
      if (!mem) return idbRec;
      if (!idbRec) return mem;
      return (mem.sessionRevision ?? 0) >= (idbRec.sessionRevision ?? 0) ? mem : idbRec;
    } finally {
      db.close();
    }
  }

  /**
   * R12-F02: Selective cleanup of a full draft + its owned binary blobs.
   * - Transactionally deletes draft metadata and owned blobs in IndexedDB first.
   * - Never swallows IndexedDB delete or abort errors.
   * - Safe and idempotent across repeated calls.
   */
  async deleteDraftWithBlobs(
    draftKey: string,
    extraBlobKeys: string[] = []
  ): Promise<void> {
    return this.withDraftKeyLock(draftKey, async () => {
      await this.deleteDraftWithBlobsUnlocked(draftKey, extraBlobKeys);
    });
  }

  private async deleteDraftWithBlobsUnlocked(
    draftKey: string,
    extraBlobKeys: string[] = []
  ): Promise<void> {
    if (this.simulateCleanupFailureForQa) {
      throw new Error("DRAFT_CLEANUP_FAILED");
    }

    const existing = await this.readRawPersistedDraftForCleanup(draftKey);
    const blobKeySet = new Set<string>(existing?.localBlobKeys || []);
    for (const att of existing?.payload.attachments || []) {
      if (att.localBlobKey) blobKeySet.add(att.localBlobKey);
    }
    if (existing?.payload.items) {
      for (const item of existing.payload.items) {
        for (const att of item.attachments || []) {
          if (att.localBlobKey) blobKeySet.add(att.localBlobKey);
        }
      }
    }
    for (const bk of extraBlobKeys) {
      if (bk) blobKeySet.add(bk);
    }
    const blobKeys = Array.from(blobKeySet);

    if (this.hasIndexedDB()) {
      const db = await this.openDB();
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction([STORE_DRAFTS, STORE_BLOBS], "readwrite");
          const draftReq = tx.objectStore(STORE_DRAFTS).delete(draftKey);
          draftReq.onerror = () =>
            reject(draftReq.error || tx.error || new Error("IDB_DELETE_DRAFT_FAILED"));
          const blobStore = tx.objectStore(STORE_BLOBS);
          for (const bk of blobKeys) {
            const bReq = blobStore.delete(bk);
            bReq.onerror = () =>
              reject(bReq.error || tx.error || new Error("IDB_DELETE_BLOB_FAILED"));
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error("IDB_TX_ERROR"));
          tx.onabort = () => reject(tx.error || new Error("IDB_TX_ABORTED"));
        });
      } finally {
        db.close();
      }
    }

    this.memDrafts.delete(draftKey);
    for (const bk of blobKeys) {
      this.memBlobs.delete(bk);
    }
    this.pendingCleanupByDraftKey.delete(draftKey);
  }

  /**
   * R12-F02 / R12-F03 / R12-G01: Authoritative post-commit Draft & Blob cleanup.
   *
   * 1. Immediately records SERVER_COMMITTED state in memory so the committed item(s)
   *    can NEVER be restored as an active editable draft, even if IndexedDB cleanup fails.
   * 2. Serializes all read-modify-write / delete operations per `draftKey` (R12-G01) so
   *    overlapping concurrent item commits never resurrect a sibling item that just committed.
   * 3. Executes IndexedDB draft update/delete + committed blob deletions atomically in one
   *    readwrite transaction across `[STORE_DRAFTS, STORE_BLOBS]`.
   * 4. Returns explicit `LOCAL_CLEANUP_COMPLETED` (`CLEANED` / `SKIPPED`) or
   *    `LOCAL_CLEANUP_FAILED` (`FAILED`) without throwing or rolling back the server commit.
   */
  async cleanupCommittedTicketDraft(params: {
    draftKey: string;
    employeeId: string;
    ticketId: string;
    committedItemId?: string | null;
    allAuthoritativeSubmittedItemIds?: string[];
    allTicketItemsSubmitted: boolean;
    committedAttachmentBlobKeys?: string[];
  }): Promise<DraftCleanupResult> {
    const {
      draftKey,
      employeeId,
      ticketId,
      committedItemId,
      allAuthoritativeSubmittedItemIds = [],
      allTicketItemsSubmitted,
      committedAttachmentBlobKeys = [],
    } = params;

    // Step 1: Register SERVER_COMMITTED item(s) immediately before acquiring the async lock
    // so any concurrent cleanup or read in the same session observes the cumulative committed set.
    let committedSet = this.committedItemIdsByDraftKey.get(draftKey);
    if (!committedSet) {
      committedSet = new Set<string>();
      this.committedItemIdsByDraftKey.set(draftKey, committedSet);
    }
    if (committedItemId) {
      committedSet.add(committedItemId);
    }
    for (const id of allAuthoritativeSubmittedItemIds) {
      if (id) committedSet.add(id);
    }
    if (allTicketItemsSubmitted || !committedItemId) {
      const currentMaxRev = Math.max(
        this.sessionRevisionCounter,
        this.latestDraftRevisionByKey.get(draftKey) ?? 0
      );
      this.fullyCommittedDraftRevisionByKey.set(draftKey, currentMaxRev);
    }

    // Step 2: Execute serialized per-draftKey cleanup
    return this.withDraftKeyLock(draftKey, async () => {
      const cumulativeCommittedIds = new Set<string>(
        this.committedItemIdsByDraftKey.get(draftKey) ?? []
      );
      const pendingPrev = this.pendingCleanupByDraftKey.get(draftKey);
      const extraCommittedBlobKeys = new Set<string>(committedAttachmentBlobKeys);
      if (pendingPrev) {
        for (const bk of pendingPrev.committedBlobKeys) {
          extraCommittedBlobKeys.add(bk);
        }
        for (const id of pendingPrev.committedItemIds) {
          cumulativeCommittedIds.add(id);
        }
      }

      try {
        if (this.simulateCleanupFailureForQa) {
          throw new Error("DRAFT_CLEANUP_FAILED");
        }

        const existingDraft = await this.readRawPersistedDraftForCleanup(draftKey);

        if (this.simulateCleanupReadDelayMsForQa > 0) {
          await new Promise((r) => setTimeout(r, this.simulateCleanupReadDelayMsForQa));
        }

        // Re-read cumulative committed set after any async read/delay!
        for (const id of this.committedItemIdsByDraftKey.get(draftKey) ?? []) {
          cumulativeCommittedIds.add(id);
        }
        const isFullyCommittedNow =
          allTicketItemsSubmitted ||
          !committedItemId ||
          this.fullyCommittedDraftRevisionByKey.has(draftKey);

        // Legacy single-item or all items on ticket committed -> delete entire draft + blobs
        if (!committedItemId || isFullyCommittedNow) {
          const allBlobKeysToDelete = new Set<string>(extraCommittedBlobKeys);
          for (const bk of existingDraft?.localBlobKeys || []) {
            if (bk) allBlobKeysToDelete.add(bk);
          }
          for (const att of existingDraft?.payload.attachments || []) {
            if (att.localBlobKey) allBlobKeysToDelete.add(att.localBlobKey);
          }
          for (const item of existingDraft?.payload.items || []) {
            for (const att of item.attachments || []) {
              if (att.localBlobKey) allBlobKeysToDelete.add(att.localBlobKey);
            }
          }

          const blobList = Array.from(allBlobKeysToDelete);
          if (!existingDraft && blobList.length === 0) {
            this.pendingCleanupByDraftKey.delete(draftKey);
            return {
              status: "SKIPPED",
              lifecycleState: "LOCAL_CLEANUP_COMPLETED",
              draftKey,
              cleanedDraft: false,
              cleanedBlobKeys: [],
              remainingItemIds: [],
            };
          }

          await this.deleteDraftWithBlobsUnlocked(draftKey, blobList);
          return {
            status: "CLEANED",
            lifecycleState: "LOCAL_CLEANUP_COMPLETED",
            draftKey,
            cleanedDraft: Boolean(existingDraft),
            cleanedBlobKeys: blobList,
            remainingItemIds: [],
          };
        }

        // Itemized partial cleanup: keep ONLY items that are NOT in cumulativeCommittedIds
        const rawItems = existingDraft?.payload.items || [];
        const remainingDraftItems = rawItems.filter(
          (di) => !cumulativeCommittedIds.has(di.itemId)
        );
        const removedDraftItems = rawItems.filter((di) =>
          cumulativeCommittedIds.has(di.itemId)
        );

        const remainingSiblingBlobKeys = new Set<string>(
          remainingDraftItems.flatMap((di) =>
            (di.attachments || [])
              .map((a) => a.localBlobKey)
              .filter((k): k is string => Boolean(k))
          )
        );

        const committedBlobKeys = new Set<string>();
        for (const bk of extraCommittedBlobKeys) {
          if (bk && !remainingSiblingBlobKeys.has(bk)) {
            committedBlobKeys.add(bk);
          }
        }
        for (const removedItem of removedDraftItems) {
          for (const att of removedItem.attachments || []) {
            if (att.localBlobKey && !remainingSiblingBlobKeys.has(att.localBlobKey)) {
              committedBlobKeys.add(att.localBlobKey);
            }
          }
        }

        const committedBlobList = Array.from(committedBlobKeys);

        if (!existingDraft) {
          for (const bk of committedBlobList) {
            await this.deleteBlob(bk);
          }
          this.pendingCleanupByDraftKey.delete(draftKey);
          return {
            status: committedBlobList.length > 0 ? "CLEANED" : "SKIPPED",
            lifecycleState: "LOCAL_CLEANUP_COMPLETED",
            draftKey,
            cleanedDraft: false,
            cleanedBlobKeys: committedBlobList,
            remainingItemIds: [],
          };
        }

        if (remainingDraftItems.length === 0) {
          await this.deleteDraftWithBlobsUnlocked(draftKey, committedBlobList);
          return {
            status: "CLEANED",
            lifecycleState: "LOCAL_CLEANUP_COMPLETED",
            draftKey,
            cleanedDraft: true,
            cleanedBlobKeys: committedBlobList,
            remainingItemIds: [],
          };
        }

        // Partial multi-item draft remains: atomically update draft + delete committed blobs
        const nextRev = this.nextRevision();
        this.latestDraftRevisionByKey.set(draftKey, nextRev);
        const updatedDraft: OfflineDraftRecord = {
          ...existingDraft,
          localBlobKeys: Array.from(remainingSiblingBlobKeys),
          payload: {
            ...existingDraft.payload,
            items: remainingDraftItems,
          },
          sessionRevision: nextRev,
          storageDurability: this.hasIndexedDB() ? "DURABLE_SAVED" : "MEMORY_ONLY",
          updatedAt: new Date().toISOString(),
        };

        if (this.hasIndexedDB()) {
          const db = await this.openDB();
          try {
            await new Promise<void>((resolve, reject) => {
              const tx = db.transaction([STORE_DRAFTS, STORE_BLOBS], "readwrite");
              const putReq = tx.objectStore(STORE_DRAFTS).put(updatedDraft);
              putReq.onerror = () =>
                reject(putReq.error || tx.error || new Error("IDB_PUT_PARTIAL_CLEANUP_FAILED"));
              const blobStore = tx.objectStore(STORE_BLOBS);
              for (const bk of committedBlobList) {
                const delReq = blobStore.delete(bk);
                delReq.onerror = () =>
                  reject(delReq.error || tx.error || new Error("IDB_DELETE_BLOB_FAILED"));
              }
              tx.oncomplete = () => resolve();
              tx.onerror = () => reject(tx.error || new Error("IDB_TX_ERROR"));
              tx.onabort = () => reject(tx.error || new Error("IDB_TX_ABORTED"));
            });
          } finally {
            db.close();
          }
          this.memDrafts.delete(draftKey);
        } else {
          this.memDrafts.set(draftKey, updatedDraft);
        }

        for (const bk of committedBlobList) {
          this.memBlobs.delete(bk);
        }
        this.pendingCleanupByDraftKey.delete(draftKey);

        return {
          status: "CLEANED",
          lifecycleState: "LOCAL_CLEANUP_COMPLETED",
          draftKey,
          cleanedDraft: true,
          cleanedBlobKeys: committedBlobList,
          remainingItemIds: remainingDraftItems.map((it) => it.itemId),
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        this.pendingCleanupByDraftKey.set(draftKey, {
          draftKey,
          employeeId,
          ticketId,
          allTicketItemsSubmitted:
            allTicketItemsSubmitted || !committedItemId,
          committedItemIds: cumulativeCommittedIds,
          committedBlobKeys: extraCommittedBlobKeys,
          lastErrorMessage: errMsg,
          failedAt: new Date().toISOString(),
        });
        return {
          status: "FAILED",
          lifecycleState: "LOCAL_CLEANUP_FAILED",
          draftKey,
          cleanedDraft: false,
          cleanedBlobKeys: [],
          remainingItemIds: [],
          errorMessage: errMsg,
        };
      }
    });
  }

  /**
   * R12-F02 / R12-F03: Reconciles local draft storage against authoritative submitted Ticket/Item state
   * on Ticket re-entry or explicit retry. If a prior cleanup failed and IndexedDB has recovered,
   * completes the physical deletion in IndexedDB and clears the pending cleanup state.
   */
  async reconcileDraftAgainstAuthoritativeTicket(params: {
    draftKey: string;
    employeeId: string;
    ticketId: string;
    authoritativeSubmittedItemIds: string[];
    allTicketItemsSubmitted: boolean;
  }): Promise<DraftCleanupResult> {
    const hasPending = this.pendingCleanupByDraftKey.has(params.draftKey);
    const hasSubmitted =
      params.allTicketItemsSubmitted ||
      params.authoritativeSubmittedItemIds.length > 0;

    if (!hasPending && !hasSubmitted) {
      return {
        status: "SKIPPED",
        lifecycleState: "LOCAL_CLEANUP_COMPLETED",
        draftKey: params.draftKey,
        cleanedDraft: false,
        cleanedBlobKeys: [],
        remainingItemIds: [],
      };
    }

    const firstSubmittedId =
      params.authoritativeSubmittedItemIds[0] ?? null;

    return this.cleanupCommittedTicketDraft({
      draftKey: params.draftKey,
      employeeId: params.employeeId,
      ticketId: params.ticketId,
      committedItemId: params.allTicketItemsSubmitted
        ? null
        : firstSubmittedId,
      allAuthoritativeSubmittedItemIds: params.authoritativeSubmittedItemIds,
      allTicketItemsSubmitted: params.allTicketItemsSubmitted,
    });
  }

  hasPendingCleanup(draftKey: string): boolean {
    return this.pendingCleanupByDraftKey.has(draftKey);
  }

  /**
   * QA/diagnostic helper to inspect raw physical record in IndexedDB (bypassing in-session tombstones/memory)
   * to verify whether an IndexedDB delete transaction actually persisted or aborted.
   */
  async hasRawRecordInIndexedDbForQa(
    storeName: "drafts" | "blobs",
    key: string
  ): Promise<boolean> {
    if (!this.hasIndexedDB()) return false;
    const db = await this.openDB();
    try {
      const rec = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      });
      return rec !== null && rec !== undefined;
    } finally {
      db.close();
    }
  }

  /**
   * Selective cleanup on logout for ONLY the signing-out employeeId.
   * NEVER clears localStorage, sessionStorage, or unrelated IndexedDB stores.
   */
  async cleanupEmployeeDraftsOnLogout(employeeId: string): Promise<number> {
    const drafts = await this.listDraftsForEmployee(employeeId);
    for (const d of drafts) {
      await this.deleteDraftWithBlobs(d.draftKey);
    }
    // Also remove any orphaned in-memory drafts/blobs belonging ONLY to this employeeId
    for (const [dk, rec] of this.memDrafts.entries()) {
      if (rec.employeeId === employeeId) {
        this.memDrafts.delete(dk);
      }
    }
    for (const [bk, rec] of this.memBlobs.entries()) {
      if (rec.employeeId === employeeId) {
        this.memBlobs.delete(bk);
      }
    }
    return drafts.length;
  }

  /**
   * R12-F01 (STORE-R13-08): Simulates a full application process restart in QA
   * by clearing ONLY volatile session memory (`memDrafts`, `memBlobs`, in-session revision maps)
   * while leaving durable IndexedDB contents untouched.
   */
  simulateAppRestartForQa(): void {
    this.memDrafts.clear();
    this.memBlobs.clear();
    this.sessionRevisionCounter = 0;
    this.latestDraftRevisionByKey.clear();
    this.latestBlobRevisionByKey.clear();
    this.committedItemIdsByDraftKey.clear();
    this.fullyCommittedDraftRevisionByKey.clear();
    this.pendingCleanupByDraftKey.clear();
    this.draftKeyLocks.clear();
  }

  /** Helper for QA tests to reset in-memory store cleanly without touching browser storage */
  resetInMemoryForQa(): void {
    this.simulateAppRestartForQa();
    this.simulateSaveFailureForQa = false;
    this.simulateIndexedDbFailureForQa = false;
    this.simulateIndexedDbWriteFailureForQa = false;
    this.simulateBlobSaveFailureForQa = false;
    this.simulateCleanupFailureForQa = false;
    this.simulateCleanupReadDelayMsForQa = 0;
  }
}

export const offlineDraftStore = new OfflineDraftStore();
