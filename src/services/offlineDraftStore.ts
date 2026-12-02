/**
 * Selective IndexedDB Offline Draft & Binary Blob Store
 * Database: hmk_hrm_offline_drafts_v1
 *
 * GOVERNANCE (R1.1-B07, R1.2-B10, RULE 09):
 * - Supports both BOUND_TO_TICKET (${employeeId}::${ticketId})
 *   and PROVISIONAL_UNBOUND (provisional::${employeeId}::${shiftId}::${actionType}::${violationType}::${workDate}).
 * - NEVER calls localStorage.clear() or sessionStorage.clear().
 * - Cleans up selectively by draftKey (post-confirm) or employeeId (on logout).
 * - Includes deterministic in-memory fallback when running in non-browser Node/QA runtimes.
 */

import type { OfflineDraftRecord } from "@/types/attendanceEvidence";
import { buildBoundDraftKey } from "@/lib/evidenceValidation";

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
}

class OfflineDraftStore {
  private memDrafts = new Map<string, OfflineDraftRecord>();
  private memBlobs = new Map<string, StoredLocalBlob>();

  private hasIndexedDB(): boolean {
    return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
  }

  private openDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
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
      req.onerror = () => reject(req.error);
    });
  }

  async saveDraft(draft: OfflineDraftRecord): Promise<OfflineDraftRecord> {
    const normalized: OfflineDraftRecord = {
      ...draft,
      updatedAt: new Date().toISOString(),
    };

    if (!this.hasIndexedDB()) {
      this.memDrafts.set(normalized.draftKey, normalized);
      return normalized;
    }

    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_DRAFTS, "readwrite");
        tx.objectStore(STORE_DRAFTS).put(normalized);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      return normalized;
    } catch {
      this.memDrafts.set(normalized.draftKey, normalized);
      return normalized;
    }
  }

  async getDraft(draftKey: string): Promise<OfflineDraftRecord | null> {
    if (!this.hasIndexedDB()) {
      return this.memDrafts.get(draftKey) ?? null;
    }

    try {
      const db = await this.openDB();
      const result = await new Promise<OfflineDraftRecord | null>((resolve, reject) => {
        const tx = db.transaction(STORE_DRAFTS, "readonly");
        const req = tx.objectStore(STORE_DRAFTS).get(draftKey);
        req.onsuccess = () => resolve((req.result as OfflineDraftRecord) ?? null);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return result;
    } catch {
      return this.memDrafts.get(draftKey) ?? null;
    }
  }

  async listDraftsForEmployee(employeeId: string): Promise<OfflineDraftRecord[]> {
    if (!this.hasIndexedDB()) {
      return Array.from(this.memDrafts.values()).filter((d) => d.employeeId === employeeId);
    }

    try {
      const db = await this.openDB();
      const result = await new Promise<OfflineDraftRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_DRAFTS, "readonly");
        const idx = tx.objectStore(STORE_DRAFTS).index("byEmployee");
        const req = idx.getAll(employeeId);
        req.onsuccess = () => resolve((req.result as OfflineDraftRecord[]) || []);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return result;
    } catch {
      return Array.from(this.memDrafts.values()).filter((d) => d.employeeId === employeeId);
    }
  }

  async saveBlob(record: StoredLocalBlob): Promise<void> {
    if (!this.hasIndexedDB()) {
      this.memBlobs.set(record.blobKey, record);
      return;
    }

    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, "readwrite");
        tx.objectStore(STORE_BLOBS).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      this.memBlobs.set(record.blobKey, record);
    }
  }

  async getBlob(blobKey: string): Promise<StoredLocalBlob | null> {
    if (!this.hasIndexedDB()) {
      return this.memBlobs.get(blobKey) ?? null;
    }

    try {
      const db = await this.openDB();
      const result = await new Promise<StoredLocalBlob | null>((resolve, reject) => {
        const tx = db.transaction(STORE_BLOBS, "readonly");
        const req = tx.objectStore(STORE_BLOBS).get(blobKey);
        req.onsuccess = () => resolve((req.result as StoredLocalBlob) ?? null);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return result;
    } catch {
      return this.memBlobs.get(blobKey) ?? null;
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

    // Re-key blobs to boundKey
    for (const blobKey of existing.localBlobKeys) {
      const blobRec = await this.getBlob(blobKey);
      if (blobRec) {
        await this.saveBlob({ ...blobRec, draftKey: boundKey });
      }
    }

    await this.saveDraft(boundDraft);
    if (provisionalDraftKey !== boundKey) {
      await this.deleteDraftRecordOnly(provisionalDraftKey);
    }
    return boundDraft;
  }

  private async deleteDraftRecordOnly(draftKey: string): Promise<void> {
    this.memDrafts.delete(draftKey);
    if (!this.hasIndexedDB()) return;

    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_DRAFTS, "readwrite");
        tx.objectStore(STORE_DRAFTS).delete(draftKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // Ignore fallback error
    }
  }

  /**
   * Selective cleanup of a single draft + its owned binary blobs ONLY after authoritative confirmation.
   */
  async deleteDraftWithBlobs(draftKey: string): Promise<void> {
    const existing = await this.getDraft(draftKey);
    const blobKeys = existing?.localBlobKeys || [];
    this.memDrafts.delete(draftKey);
    for (const bk of blobKeys) {
      this.memBlobs.delete(bk);
    }

    if (!this.hasIndexedDB()) return;

    try {
      const db = await this.openDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_DRAFTS, STORE_BLOBS], "readwrite");
        tx.objectStore(STORE_DRAFTS).delete(draftKey);
        const blobStore = tx.objectStore(STORE_BLOBS);
        for (const bk of blobKeys) {
          blobStore.delete(bk);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // Ignore fallback error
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
    return drafts.length;
  }

  /** Helper for QA tests to reset in-memory store cleanly without touching browser storage */
  resetInMemoryForQa(): void {
    this.memDrafts.clear();
    this.memBlobs.clear();
  }
}

export const offlineDraftStore = new OfflineDraftStore();
