import { format } from "date-fns";
import { vi } from "date-fns/locale";

// ============================================================================
// CANONICAL SHIFT DOMAIN MODEL (FRS v1.5 R2.1 — Shift Group > Global Shift > Shift Instance)
// ============================================================================

export interface ShiftGroupMaster {
  shiftGroupId: string;
  groupCode: string;
  groupName: string;
  status: "ACTIVE" | "INACTIVE";
}

export interface GlobalShiftMaster {
  globalShiftId: string;
  shiftCode: string;
  /** Optional standardized Global Shift Name (Tên ca chuẩn) */
  shiftName?: string | null;
  shiftGroupId: string;
  startTime: string;
  endTime: string;
  scheduledDurationMinutes: number;
  status: "ACTIVE" | "INACTIVE";
}

/**
 * Immutable snapshot of Shift Identity preserved on historical shifts,
 * Leave affected-shift records, Attendance Tickets, Cancel Requests, and Swaps (§12).
 */
export interface ShiftHistoricalIdentitySnapshot {
  instanceCode?: string | null;
  instanceName?: string | null;
  globalShiftId?: string | null;
  globalShiftCode?: string | null;
  globalShiftName?: string | null;
  shiftGroupId?: string | null;
  shiftGroupCode?: string | null;
  shiftGroupName?: string | null;
  hasGlobalShiftRelationship?: boolean;
}

/**
 * Minimal operational Shift Instance shape accepted by the unified display adapter.
 * Compatible with Shift, AttendanceTicket["relatedShift"], AffectedShiftSnapshot, and Swap shift refs.
 */
export interface ShiftInstanceLike {
  id?: string;
  shiftId?: string;
  /** Business-facing Shift Instance Code (Mã ca) — distinct from internal technical id */
  instanceCode?: string | null;
  /** Optional genuine Shift Instance Name (Tên ca) — never fabricated or copied from Global Shift Name */
  instanceName?: string | null;
  /** Legacy prototype title (kept for backward-compatible operational context; never treated as canonical code) */
  shiftName?: string | null;
  globalShiftId?: string | null;
  /** Explicitly false for Ad-hoc / non-catalog shifts where Global Shift & Shift Group do not apply */
  hasGlobalShiftRelationship?: boolean;
  identitySnapshot?: ShiftHistoricalIdentitySnapshot | null;
  date?: Date | string | null;
  timeStr?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  hours?: number | null;
  scheduledDurationMinutes?: number | null;
  storeName?: string | null;
  branchId?: string | null;
  status?: string | null;
  rosterStatus?: string | null;
  skillTag?: string | null;
  requestedSkillTagId?: string | null;
  assignedSkillTagId?: string | null;
  currentStaff?: number | null;
  maxStaff?: number | null;
  isAdhoc?: boolean;
  adhocReason?: string | null;
  cancelReason?: string | null;
  isSupportShift?: boolean;
  isReturnShift?: boolean;
  isBuddyStore?: boolean;
  requireHandshake?: boolean;
  allowSwap?: boolean;
  isPendingSwap?: boolean;
  createdBy?: string | null;
  createdAt?: Date | string | null;
  statusUpdatedAt?: Date | string | null;
  registrationId?: string | null;
}

// ============================================================================
// CANONICAL VIETNAMESE LABELS (STRICT TERMINOLOGY — §4.1 & §4.2)
// ============================================================================

export const SHIFT_IDENTITY_LABELS = {
  SHEET_TITLE: "Chi tiết ca làm việc",
  SECTION_IDENTITY_HEADER: "THÔNG TIN CA LÀM VIỆC",
  INSTANCE_CODE: "Mã ca",
  GLOBAL_SHIFT_CODE: "Mã ca chuẩn",
  SHIFT_GROUP_NAME: "Tên nhóm ca",
  SHIFT_GROUP_CODE: "Mã nhóm ca",
  GLOBAL_SHIFT_NAME: "Tên ca chuẩn",
  INSTANCE_NAME: "Tên ca",
  FALLBACK_MISSING_REQUIRED: "Chưa có dữ liệu",
  FALLBACK_NOT_APPLICABLE: "Không áp dụng",
} as const;

// ============================================================================
// PROTOTYPE MASTER DATA CATALOGS (Shift Group -> Global Shift)
// ============================================================================

export const SHIFT_GROUP_CATALOG: Record<string, ShiftGroupMaster> = {
  "SG-RETAIL": {
    shiftGroupId: "SG-RETAIL",
    groupCode: "RETAIL",
    groupName: "Khối bán lẻ cửa hàng",
    status: "ACTIVE",
  },
  "SG-OPTOM": {
    shiftGroupId: "SG-OPTOM",
    groupCode: "OPTOM",
    groupName: "Khối chuyên môn khúc xạ",
    status: "ACTIVE",
  },
  "SG-OPS-SUP": {
    shiftGroupId: "SG-OPS-SUP",
    groupCode: "OPS-SUP",
    groupName: "Khối điều phối hỗ trợ",
    status: "ACTIVE",
  },
  "SG-LEGACY-2025": {
    shiftGroupId: "SG-LEGACY-2025",
    groupCode: "RETAIL-V1",
    groupName: "Khối bán lẻ tiêu chuẩn (Cũ)",
    status: "INACTIVE",
  },
};

export const GLOBAL_SHIFT_CATALOG: Record<string, GlobalShiftMaster> = {
  gs_0800_1500: {
    globalShiftId: "gs_0800_1500",
    shiftCode: "GS-0800-0700",
    shiftName: "Ca chuẩn sáng 7 giờ",
    shiftGroupId: "SG-RETAIL",
    startTime: "08:00",
    endTime: "15:00",
    scheduledDurationMinutes: 420,
    status: "ACTIVE",
  },
  gs_1500_2200: {
    globalShiftId: "gs_1500_2200",
    shiftCode: "GS-1500-0700",
    shiftName: "Ca chuẩn chiều 7 giờ",
    shiftGroupId: "SG-RETAIL",
    startTime: "15:00",
    endTime: "22:00",
    scheduledDurationMinutes: 420,
    status: "ACTIVE",
  },
  // Intentionally WITHOUT shiftName (Tên ca chuẩn = null) to cover TC10 & TC12 naturally
  gs_1800_2200_noname: {
    globalShiftId: "gs_1800_2200_noname",
    shiftCode: "GS-1800-0400",
    shiftName: null,
    shiftGroupId: "SG-RETAIL",
    startTime: "18:00",
    endTime: "22:00",
    scheduledDurationMinutes: 240,
    status: "ACTIVE",
  },
  // 11:30 - 13:00 (90 minutes = 1 giờ 30 phút) — verifies §8.3 exact non-rounded duration
  gs_1130_1300: {
    globalShiftId: "gs_1130_1300",
    shiftCode: "GS-1130-0130",
    shiftName: "Ca chuẩn giữa trưa",
    shiftGroupId: "SG-RETAIL",
    startTime: "11:30",
    endTime: "13:00",
    scheduledDurationMinutes: 90,
    status: "ACTIVE",
  },
  gs_1700_2300_sup: {
    globalShiftId: "gs_1700_2300_sup",
    shiftCode: "GS-1700-0600",
    shiftName: "Ca điều phối tối 6 giờ",
    shiftGroupId: "SG-OPS-SUP",
    startTime: "17:00",
    endTime: "23:00",
    scheduledDurationMinutes: 360,
    status: "ACTIVE",
  },
  // Intentionally WITHOUT shiftName
  gs_1900_2200_ret: {
    globalShiftId: "gs_1900_2200_ret",
    shiftCode: "GS-1900-0300",
    shiftName: null,
    shiftGroupId: "SG-OPS-SUP",
    startTime: "19:00",
    endTime: "22:00",
    scheduledDurationMinutes: 180,
    status: "ACTIVE",
  },
  gs_0800_1800_dispatch: {
    globalShiftId: "gs_0800_1800_dispatch",
    shiftCode: "GS-0800-1000",
    shiftName: "Ca điều động liên chi nhánh",
    shiftGroupId: "SG-OPS-SUP",
    startTime: "08:00",
    endTime: "18:00",
    scheduledDurationMinutes: 600,
    status: "ACTIVE",
  },
  gs_0000_0800_night: {
    globalShiftId: "gs_0000_0800_night",
    shiftCode: "GS-0000-0800",
    shiftName: "Ca chuẩn xuyên đêm",
    shiftGroupId: "SG-RETAIL",
    startTime: "00:00",
    endTime: "08:00",
    scheduledDurationMinutes: 480,
    status: "ACTIVE",
  },
  gs_1000_1500_split: {
    globalShiftId: "gs_1000_1500_split",
    shiftCode: "GS-1000-0500",
    shiftName: "Ca chuẩn gãy 5 giờ",
    shiftGroupId: "SG-RETAIL",
    startTime: "10:00",
    endTime: "15:00",
    scheduledDurationMinutes: 300,
    status: "ACTIVE",
  },
  // Intentionally WITHOUT shiftName
  gs_0730_1430: {
    globalShiftId: "gs_0730_1430",
    shiftCode: "GS-0730-0700",
    shiftName: null,
    shiftGroupId: "SG-RETAIL",
    startTime: "07:30",
    endTime: "14:30",
    scheduledDurationMinutes: 420,
    status: "ACTIVE",
  },
  gs_1800_2300_optom: {
    globalShiftId: "gs_1800_2300_optom",
    shiftCode: "GS-1800-0500-OPT",
    shiftName: "Ca khúc xạ tối",
    shiftGroupId: "SG-OPTOM",
    startTime: "18:00",
    endTime: "23:00",
    scheduledDurationMinutes: 300,
    status: "ACTIVE",
  },
  // Intentionally WITHOUT shiftName
  gs_1700_2100_ot: {
    globalShiftId: "gs_1700_2100_ot",
    shiftCode: "GS-1700-0400",
    shiftName: null,
    shiftGroupId: "SG-RETAIL",
    startTime: "17:00",
    endTime: "21:00",
    scheduledDurationMinutes: 240,
    status: "ACTIVE",
  },
  gs_1000_1400_lunch: {
    globalShiftId: "gs_1000_1400_lunch",
    shiftCode: "GS-1000-0400",
    shiftName: "Ca gãy cao điểm trưa",
    shiftGroupId: "SG-RETAIL",
    startTime: "10:00",
    endTime: "14:00",
    scheduledDurationMinutes: 240,
    status: "ACTIVE",
  },
  gs_0800_1600_std8: {
    globalShiftId: "gs_0800_1600_std8",
    shiftCode: "GS-0800-0800",
    shiftName: "Ca chuẩn hành chính 8 giờ",
    shiftGroupId: "SG-RETAIL",
    startTime: "08:00",
    endTime: "16:00",
    scheduledDurationMinutes: 480,
    status: "ACTIVE",
  },
  gs_1400_2200_std8: {
    globalShiftId: "gs_1400_2200_std8",
    shiftCode: "GS-1400-0800",
    shiftName: "Ca chuẩn chiều tối 8 giờ",
    shiftGroupId: "SG-RETAIL",
    startTime: "14:00",
    endTime: "22:00",
    scheduledDurationMinutes: 480,
    status: "ACTIVE",
  },
  // Inactive historical Global Shift master (§12 preservation test)
  gs_legacy_inactive_0800_1500: {
    globalShiftId: "gs_legacy_inactive_0800_1500",
    shiftCode: "GS-0800-0700-V1",
    shiftName: "Ca sáng chuẩn phiên bản cũ",
    shiftGroupId: "SG-LEGACY-2025",
    startTime: "08:00",
    endTime: "15:00",
    scheduledDurationMinutes: 420,
    status: "INACTIVE",
  },
};

// ============================================================================
// DURATION & ANTI-INTERNAL-ID HELPERS (§3.3, §4.3, §4.4, §8.3)
// ============================================================================

const INTERNAL_TECHNICAL_ID_PATTERNS: RegExp[] = [
  /^reg_case_/i,
  /^shift_cr_demo_/i,
  /^(past|current|next|future)_-?\d+_/i,
  /^case_/i,
  /^adhoc_/i,
  /^s-(mb|tv|lw|nw|twa|ar|tomorrow)-/i,
  /^s-d-/i,
  /^s-deep$/i,
  /^shift_TK-/i,
  /^uuid-/i,
];

/**
 * Guards against accidentally printing internal mock/DB technical keys as business `Mã ca` (§3.3).
 */
export function isInternalTechnicalShiftId(value?: string | null): boolean {
  if (!value) return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  return INTERNAL_TECHNICAL_ID_PATTERNS.some((re) => re.test(trimmed));
}

function cleanOptionalText(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed.toLowerCase() === "undefined" ||
    trimmed.toLowerCase() === "null"
  ) {
    return null;
  }
  return trimmed;
}

/**
 * Parses `HH:mm - HH:mm` (including overnight ranges) into exact scheduled minutes.
 * Never arbitrarily rounds half-hour / non-integer durations (§8.3).
 */
export function computeScheduledDurationMinutes(
  timeStr?: string | null,
  fallbackMinutes?: number | null,
  fallbackHours?: number | null
): number | null {
  if (typeof timeStr === "string" && timeStr.includes("-")) {
    const parts = timeStr.split("-").map((p) => p.trim());
    if (parts.length === 2) {
      const m1 = /^(\d{1,2}):(\d{2})$/.exec(parts[0]);
      const m2 = /^(\d{1,2}):(\d{2})$/.exec(parts[1]);
      if (m1 && m2) {
        const startMins = Number(m1[1]) * 60 + Number(m1[2]);
        const endMins = Number(m2[1]) * 60 + Number(m2[2]);
        if (
          !Number.isNaN(startMins) &&
          !Number.isNaN(endMins) &&
          startMins >= 0 &&
          startMins < 1440 &&
          endMins >= 0 &&
          endMins <= 1440
        ) {
          const diff =
            endMins > startMins ? endMins - startMins : 1440 - startMins + endMins;
          if (diff > 0) return diff;
        }
      }
    }
  }

  if (typeof fallbackMinutes === "number" && fallbackMinutes > 0) {
    return Math.round(fallbackMinutes);
  }
  if (typeof fallbackHours === "number" && fallbackHours > 0) {
    return Math.round(fallbackHours * 60);
  }
  return null;
}

/**
 * Formats scheduled duration accurately in Vietnamese without rounding (§8.3):
 * - 300 -> "5 giờ"
 * - 90  -> "1 giờ 30 phút" (never "2 giờ"!)
 * - 45  -> "45 phút"
 */
export function formatScheduledDurationVi(
  durationMinutes: number | null
): string {
  if (durationMinutes === null || durationMinutes <= 0) {
    return SHIFT_IDENTITY_LABELS.FALLBACK_MISSING_REQUIRED;
  }
  const hrs = Math.floor(durationMinutes / 60);
  const mins = durationMinutes % 60;
  if (hrs > 0 && mins > 0) {
    return `${hrs} giờ ${mins} phút`;
  }
  if (hrs > 0) {
    return `${hrs} giờ`;
  }
  return `${mins} phút`;
}

export function formatShiftWorkDateVi(date?: Date | string | null): string {
  if (!date) return SHIFT_IDENTITY_LABELS.FALLBACK_MISSING_REQUIRED;
  const parsed =
    date instanceof Date
      ? date
      : typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
      ? (() => {
          const [y, m, d] = date.trim().split("-").map(Number);
          return new Date(y, m - 1, d);
        })()
      : new Date(date);

  if (Number.isNaN(parsed.getTime())) {
    return typeof date === "string" && date.trim()
      ? date.trim()
      : SHIFT_IDENTITY_LABELS.FALLBACK_MISSING_REQUIRED;
  }
  const formatted = format(parsed, "EEEE, dd/MM/yyyy", { locale: vi });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function formatShiftShortDateVi(date?: Date | string | null): string {
  if (!date) return "";
  const parsed =
    date instanceof Date
      ? date
      : typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
      ? (() => {
          const [y, m, d] = date.trim().split("-").map(Number);
          return new Date(y, m - 1, d);
        })()
      : new Date(date);
  if (Number.isNaN(parsed.getTime())) return "";
  return format(parsed, "dd/MM", { locale: vi });
}

// ============================================================================
// UNIFIED DISPLAY VIEW-MODEL & ADAPTER (§4.1 – §4.4, §12)
// ============================================================================

export interface ShiftDisplayModel {
  /** Stable technical reference ID used strictly for selection / navigation */
  stableId: string;
  /** 1. Mã ca (Required) */
  instanceCodeDisplay: string;
  /** 2. Mã ca chuẩn (Required) */
  globalShiftCodeDisplay: string;
  /** 3. Tên nhóm ca (Required) */
  shiftGroupNameDisplay: string;
  /** 4. Mã nhóm ca (Required) */
  shiftGroupCodeDisplay: string;
  /** 5. Tên ca chuẩn (Optional — null when absent -> row hidden!) */
  globalShiftNameOptional: string | null;
  /** 6. Tên ca (Optional — null when absent -> row hidden; NEVER copied from globalShiftName!) */
  instanceNameOptional: string | null;
  /** Operational summary fields */
  scheduledTimeStr: string;
  scheduledDurationMinutes: number | null;
  scheduledDurationLabel: string;
  workDateLabel: string;
  shortDateLabel: string;
  branchName: string;
  isGlobalRelationshipApplicable: boolean;
  isHistoricalMasterInactive: boolean;
}

/**
 * Resolves any ShiftInstanceLike record into the single canonical `ShiftDisplayModel`
 * used across all 4 Mobile screens and the shared `UnifiedShiftDetailSheet`.
 */
export function resolveShiftDisplayModel(
  shift?: ShiftInstanceLike | null
): ShiftDisplayModel {
  const missing = SHIFT_IDENTITY_LABELS.FALLBACK_MISSING_REQUIRED;
  const notApplicable = SHIFT_IDENTITY_LABELS.FALLBACK_NOT_APPLICABLE;

  if (!shift) {
    return {
      stableId: "unknown-shift",
      instanceCodeDisplay: missing,
      globalShiftCodeDisplay: missing,
      shiftGroupNameDisplay: missing,
      shiftGroupCodeDisplay: missing,
      globalShiftNameOptional: null,
      instanceNameOptional: null,
      scheduledTimeStr: missing,
      scheduledDurationMinutes: null,
      scheduledDurationLabel: missing,
      workDateLabel: missing,
      shortDateLabel: "",
      branchName: missing,
      isGlobalRelationshipApplicable: true,
      isHistoricalMasterInactive: false,
    };
  }

  const stableId =
    cleanOptionalText(shift.id) ||
    cleanOptionalText(shift.shiftId) ||
    "unknown-shift";
  const snap = shift.identitySnapshot || null;

  // Determine whether Global Shift / Shift Group relationship genuinely applies (§4.4, TC14)
  const isAdhocOrNoGlobalRel =
    Boolean(shift.isAdhoc) ||
    shift.hasGlobalShiftRelationship === false ||
    snap?.hasGlobalShiftRelationship === false;

  // 1. Resolve Shift Instance Code (Mã ca) — NEVER print raw internal technical IDs (§3.3)
  const rawInstanceCode =
    cleanOptionalText(snap?.instanceCode) ?? cleanOptionalText(shift.instanceCode);
  const instanceCodeDisplay =
    rawInstanceCode && !isInternalTechnicalShiftId(rawInstanceCode)
      ? rawInstanceCode
      : missing;

  // Resolve Global Shift & Shift Group masters
  const resolvedGlobalShiftId =
    cleanOptionalText(snap?.globalShiftId) ?? cleanOptionalText(shift.globalShiftId);
  const globalMaster = resolvedGlobalShiftId
    ? GLOBAL_SHIFT_CATALOG[resolvedGlobalShiftId] || null
    : null;

  const resolvedShiftGroupId =
    cleanOptionalText(snap?.shiftGroupId) ??
    (globalMaster ? globalMaster.shiftGroupId : null);
  const groupMaster = resolvedShiftGroupId
    ? SHIFT_GROUP_CATALOG[resolvedShiftGroupId] || null
    : null;

  const isHistoricalMasterInactive = Boolean(
    globalMaster?.status === "INACTIVE" || groupMaster?.status === "INACTIVE"
  );

  // 2. Mã ca chuẩn, 3. Tên nhóm ca, 4. Mã nhóm ca, 5. Tên ca chuẩn (Optional)
  let globalShiftCodeDisplay: string;
  let shiftGroupNameDisplay: string;
  let shiftGroupCodeDisplay: string;
  let globalShiftNameOptional: string | null;

  if (isAdhocOrNoGlobalRel) {
    globalShiftCodeDisplay = notApplicable;
    shiftGroupNameDisplay = notApplicable;
    shiftGroupCodeDisplay = notApplicable;
    globalShiftNameOptional = null;
  } else {
    // Snapshot takes priority when present so historical approved snapshots stay intact (§12)
    globalShiftCodeDisplay =
      cleanOptionalText(snap?.globalShiftCode) ??
      cleanOptionalText(globalMaster?.shiftCode) ??
      missing;

    shiftGroupNameDisplay =
      cleanOptionalText(snap?.shiftGroupName) ??
      cleanOptionalText(groupMaster?.groupName) ??
      missing;

    shiftGroupCodeDisplay =
      cleanOptionalText(snap?.shiftGroupCode) ??
      cleanOptionalText(groupMaster?.groupCode) ??
      missing;

    globalShiftNameOptional =
      snap && "globalShiftName" in snap && snap.globalShiftName !== undefined
        ? cleanOptionalText(snap.globalShiftName)
        : cleanOptionalText(globalMaster?.shiftName);
  }

  // 6. Tên ca (Optional) — STRICTLY from Shift Instance / snapshot instanceName.
  // NEVER copy globalShiftNameOptional into instanceNameOptional, and NEVER fabricate from code (§4.3)!
  const rawInstanceName =
    snap && "instanceName" in snap && snap.instanceName !== undefined
      ? cleanOptionalText(snap.instanceName)
      : cleanOptionalText(shift.instanceName);

  const instanceNameOptional = rawInstanceName;

  // Scheduled time & exact duration (§8.3)
  const scheduledTimeStr =
    cleanOptionalText(shift.timeStr) ||
    (cleanOptionalText(shift.startTime) && cleanOptionalText(shift.endTime)
      ? `${cleanOptionalText(shift.startTime)} - ${cleanOptionalText(shift.endTime)}`
      : null) ||
    (globalMaster ? `${globalMaster.startTime} - ${globalMaster.endTime}` : null) ||
    missing;

  const scheduledDurationMinutes = computeScheduledDurationMinutes(
    scheduledTimeStr !== missing ? scheduledTimeStr : null,
    shift.scheduledDurationMinutes ?? globalMaster?.scheduledDurationMinutes ?? null,
    shift.hours ?? null
  );

  const scheduledDurationLabel = formatScheduledDurationVi(
    scheduledDurationMinutes
  );

  const branchName = cleanOptionalText(shift.storeName) || missing;

  return {
    stableId,
    instanceCodeDisplay,
    globalShiftCodeDisplay,
    shiftGroupNameDisplay,
    shiftGroupCodeDisplay,
    globalShiftNameOptional,
    instanceNameOptional,
    scheduledTimeStr,
    scheduledDurationMinutes,
    scheduledDurationLabel,
    workDateLabel: formatShiftWorkDateVi(shift.date),
    shortDateLabel: formatShiftShortDateVi(shift.date),
    branchName,
    isGlobalRelationshipApplicable: !isAdhocOrNoGlobalRel,
    isHistoricalMasterInactive,
  };
}

/**
 * Resolves a Shift Instance for Detail Sheet inspection strictly by stable ID
 * (`shift.id` / `snapshot.shiftId`) while preserving immutable historical snapshot fields (§12).
 * NEVER matches by shiftName, timeStr, globalShiftCode, or list index!
 */
export function resolveShiftInstanceByIdOrSnapshot<T extends ShiftInstanceLike>(
  targetRef: ShiftInstanceLike | string | null | undefined,
  availableShifts: T[]
): (T & ShiftInstanceLike) | ShiftInstanceLike | null {
  if (!targetRef) return null;

  if (typeof targetRef === "string") {
    const exactMatch = availableShifts.find((s) => s.id === targetRef);
    return exactMatch || null;
  }

  const refId = cleanOptionalText(targetRef.id) ?? cleanOptionalText(targetRef.shiftId);
  const exactLive = refId
    ? availableShifts.find((s) => s.id === refId)
    : undefined;

  if (!exactLive) {
    return targetRef;
  }

  // Merge live operational details with immutable historical snapshot if the reference carries one (§12)
  return {
    ...exactLive,
    ...targetRef,
    id: exactLive.id || refId || undefined,
    instanceCode: targetRef.instanceCode ?? exactLive.instanceCode,
    instanceName:
      targetRef.instanceName !== undefined
        ? targetRef.instanceName
        : exactLive.instanceName,
    globalShiftId:
      targetRef.globalShiftId !== undefined
        ? targetRef.globalShiftId
        : exactLive.globalShiftId,
    hasGlobalShiftRelationship:
      targetRef.hasGlobalShiftRelationship !== undefined
        ? targetRef.hasGlobalShiftRelationship
        : exactLive.hasGlobalShiftRelationship,
    identitySnapshot: targetRef.identitySnapshot ?? exactLive.identitySnapshot,
    storeName: targetRef.storeName || exactLive.storeName,
    timeStr: targetRef.timeStr || exactLive.timeStr,
    date: targetRef.date || exactLive.date,
  };
}

/**
 * Builds an immutable historical snapshot from a Shift Instance at creation/approval time (§12).
 */
export function createHistoricalIdentitySnapshot(
  shift: ShiftInstanceLike
): ShiftHistoricalIdentitySnapshot {
  const isAdhocOrNoRel =
    Boolean(shift.isAdhoc) || shift.hasGlobalShiftRelationship === false;
  if (isAdhocOrNoRel) {
    return {
      instanceCode: cleanOptionalText(shift.instanceCode),
      instanceName: cleanOptionalText(shift.instanceName),
      hasGlobalShiftRelationship: false,
      globalShiftId: null,
      globalShiftCode: null,
      globalShiftName: null,
      shiftGroupId: null,
      shiftGroupCode: null,
      shiftGroupName: null,
    };
  }

  const globalMaster = shift.globalShiftId
    ? GLOBAL_SHIFT_CATALOG[shift.globalShiftId] || null
    : null;
  const groupMaster = globalMaster
    ? SHIFT_GROUP_CATALOG[globalMaster.shiftGroupId] || null
    : null;

  return {
    instanceCode:
      cleanOptionalText(shift.identitySnapshot?.instanceCode) ??
      cleanOptionalText(shift.instanceCode),
    instanceName:
      shift.identitySnapshot?.instanceName !== undefined
        ? cleanOptionalText(shift.identitySnapshot.instanceName)
        : cleanOptionalText(shift.instanceName),
    hasGlobalShiftRelationship: true,
    globalShiftId:
      cleanOptionalText(shift.identitySnapshot?.globalShiftId) ??
      cleanOptionalText(shift.globalShiftId),
    globalShiftCode:
      cleanOptionalText(shift.identitySnapshot?.globalShiftCode) ??
      cleanOptionalText(globalMaster?.shiftCode),
    globalShiftName:
      shift.identitySnapshot?.globalShiftName !== undefined
        ? cleanOptionalText(shift.identitySnapshot.globalShiftName)
        : cleanOptionalText(globalMaster?.shiftName),
    shiftGroupId:
      cleanOptionalText(shift.identitySnapshot?.shiftGroupId) ??
      cleanOptionalText(groupMaster?.shiftGroupId),
    shiftGroupCode:
      cleanOptionalText(shift.identitySnapshot?.shiftGroupCode) ??
      cleanOptionalText(groupMaster?.groupCode),
    shiftGroupName:
      cleanOptionalText(shift.identitySnapshot?.shiftGroupName) ??
      cleanOptionalText(groupMaster?.groupName),
  };
}

/**
 * Search helper so Schedule / Registration search boxes match Mã ca & Mã ca chuẩn alongside branch/skill.
 */
export function matchesShiftIdentityQuery(
  shift: ShiftInstanceLike,
  rawQuery: string
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const model = resolveShiftDisplayModel(shift);
  return (
    model.instanceCodeDisplay.toLowerCase().includes(q) ||
    model.globalShiftCodeDisplay.toLowerCase().includes(q) ||
    model.shiftGroupCodeDisplay.toLowerCase().includes(q) ||
    model.shiftGroupNameDisplay.toLowerCase().includes(q) ||
    (model.globalShiftNameOptional?.toLowerCase().includes(q) ?? false) ||
    (model.instanceNameOptional?.toLowerCase().includes(q) ?? false) ||
    (shift.shiftName?.toLowerCase().includes(q) ?? false) ||
    model.branchName.toLowerCase().includes(q)
  );
}
