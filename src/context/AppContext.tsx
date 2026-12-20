import React, { createContext, useContext, useState, useMemo, useEffect, useRef, ReactNode } from "react";
import { format } from "date-fns";
import { QaScenario, QaDiagnosticResult } from "@/types/qaNotification";
import {
  AttendanceTicketItem,
  BackendDeviationCode,
  CheckInCommitOutcome,
  DraftCleanupResult,
  EmployeeResolutionIntent,
  EvidenceAttachment,
  ExceptionCategory,
  PayableProvenance,
  PayableResolutionState,
  RawAttendanceFacts,
  SubmissionMode,
  SystemClosureClassification,
  TicketDecisionReadback,
  TicketItemViolationType,
  TicketPermissions,
  TimeDeviationContext,
  TravelComponentClaim,
  TravelEligibilityModel,
  TravelIncidentCategory,
  TravelResolutionReadback,
} from "@/types/attendanceEvidence";
import { EMPLOYEE_COPY } from "@/lib/attendancePresentationLabels";
import {
  buildBoundDraftKey,
  isValidCommittedAttendanceStatus,
  reconcileTicketItemsMonotonically,
  resolveEffectiveTravelWindow,
  resolveTicketCardinalityModel,
  validateExplanationSubmission,
  validateTravelClaim,
} from "@/lib/evidenceValidation";
import {
  attendanceEvidenceApi,
  isApiError,
  runOfflineDraftRevalidationAndRetry,
  type SubmitTravelClaimResponse,
} from "@/services/attendanceEvidenceAdapter";
import { offlineDraftStore } from "@/services/offlineDraftStore";
import {
  createHistoricalIdentitySnapshot,
  type ShiftHistoricalIdentitySnapshot,
} from "@/lib/shiftDisplayAdapter";

export type WorkingBranch = {
  branchId: string;
  branchName: string;
  status: "ACTIVE" | "INACTIVE";
  isHome?: boolean;
};

export type SkillTag = {
  skillTagId: string;
  skillTagName: string;
  isPrimary?: boolean;
  status: "ACTIVE" | "INACTIVE";
};

export type User = {
  id: string;
  name: string;
  employeeId: string;
  role: string;
  department: string;
  avatar: string;
  skills: string[]; // Backward compat list
  skillTags?: SkillTag[]; // CR-12SEP-02: Structured multi-skill tags
  annualLeaveEligible: boolean; // Thêm cho Leave Foundation MOB-01
  phone?: string;
  email?: string;
  joinDate?: string;
  homeBranchId?: string; // CR-12SEP-01: Home Branch ID
  homeBranchName?: string; // CR-12SEP-01: Home Branch Name
  mainBranch?: string;
  workingBranches?: WorkingBranch[]; // CR-12SEP-01: Working branches with eligibility status
  branchPhone?: string;
  authorizedBranches?: string[]; // Backward compat list
};

export type ShiftSlot = {
  id: string;
  skillTagId?: string;
  skillTag: string;
  title: string;
  current: number;
  max: number;
};

export type ShiftStatus =
  | "open"
  | "full"
  | "pending"
  | "approved"
  | "assigned"
  | "rejected"
  | "cancelled"
  | "removed_due_to_leave"; // Added for leave logic

export type LeaveRequestStatus =
  | "DRAFT"
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED"
  | "AUTO_REJECTED";

export type LeaveRequestType = "ANNUAL_LEAVE" | "UNPAID_LEAVE";

export type RoundingRule = "ROUND_UP_TO_BLOCK" | "EXACT" | "ROUND_DOWN";

export type LeavePolicy = {
  standardLeaveDayMinutes: number; // e.g. 480 (8 hours)
  minimumLeaveBlockDays: number; // e.g. 0.5
  roundingRule: RoundingRule; // "ROUND_UP_TO_BLOCK"
};

export type LeaveBalance = {
  currentBalance: number; // Official balance (e.g. 6.0)
  reserved: number; // Reserved balance for PENDING requests (e.g. 1.0)
  available: number; // Available balance = currentBalance - reserved (e.g. 5.0)
};

export type ReservationStatus = "ACTIVE" | "RELEASED" | "CONVERTED";

export type LeaveCancelRequestStatus = "PENDING" | "APPROVED" | "REJECTED" | "AUTO_REJECTED";

export type AttendanceTicketStatus = "PENDING" | "APPROVED" | "REJECTED" | "AUTO_REJECTED" | "CANCELLED";
export type AttendanceOutcomeType = "ANNUAL_LEAVE" | "UNPAID_ABSENCE" | null;

export type AttendanceTicketType =
  | "missing_both"
  | "missing_check_in"
  | "missing_checkout"
  | "forgot_in"
  | "forgot_out"
  | "device_error"
  | "security_violation"
  | "travel_return";

export type SecurityViolationType = "GPS" | "WIFI" | "DEVICE";
export type AttendanceActionType = "CHECK_IN" | "CHECK_OUT";

export type ShiftAttendanceSession = {
  id: string;
  shiftId: string;
  employeeId?: string;
  shiftName: string;
  storeName: string;
  branchId?: string;
  dispatchGroupId?: string;
  timeStr: string;
  hours: number;
  date: Date;
  checkInTime: Date;
  checkOutTime?: Date;
  /** Operational/system closure timestamp when no Raw Actual Out exists (B11/G02) */
  systemClosedAt?: Date;
  /** Authoritative closure provenance distinguishing 4 closure sources (G02) */
  closeSource?: SystemClosureClassification;
  /** Set when Ad-hoc shift is closed operationally due to Standard Shift B overlap (G02 Case C) */
  overlapClosedByShiftId?: string;
  /** Payable resolution status (OB-10): PENDING_REGULARIZATION prevents Final Zero / unapproved hours */
  payableResolutionState?: PayableResolutionState;
  /** Separates BACKEND_RESOLVED vs MOCK_SEEDED_HISTORICAL vs PENDING_REGULARIZATION vs UNKNOWN */
  payableProvenance?: PayableProvenance;
  /** Authoritative payable minutes if resolved; null when PENDING_REGULARIZATION (OB-10) */
  finalPayableMinutes?: number | null;
  /** True only when Backend/Manager finalized payable minutes (OB-10) */
  payableIsAuthoritative?: boolean;
  status: "working" | "completed" | "pending_qc" | "IN_PROGRESS";
  statusBadge: string;
  isAdhoc?: boolean;
  isSupportShift?: boolean;
  isReturnShift?: boolean;
  note?: string;
};

export type CheckInResult = {
  success: boolean;
  status: 200 | 409;
  /** Explicit B08 commit outcome separating new punch vs same-shift resume vs conflict */
  commitOutcome: CheckInCommitOutcome;
  errorCode?: "ACTIVE_ATTENDANCE_EXISTS";
  message?: string;
  activeContext?: {
    activeAttendanceId: string;
    activeShiftId: string;
    activeShiftName: string;
    activeBranch: string;
    actualCheckInTime: Date;
  };
  session?: ShiftAttendanceSession;
  resumed?: boolean;
  /** Ticket IDs atomically auto-cancelled strictly on NEW_PUNCH_COMMITTED (B02/B08) */
  autoCancelledTicketIds?: string[];
};

export type AttendanceTicket = {
  id: string;
  employeeId: string;
  type: AttendanceTicketType;
  date: Date;
  actualTime?: string;
  reason: string;
  useAnnualLeaveIntent: boolean;
  relatedShift?: {
    id: string;
    shiftName: string;
    timeStr: string;
    storeName: string;
    hours: number;
    scheduledDurationMinutes?: number;
    isReturnShift?: boolean;
    isSupportShift?: boolean;
    isAdhoc?: boolean;
    instanceCode?: string | null;
    instanceName?: string | null;
    globalShiftId?: string | null;
    hasGlobalShiftRelationship?: boolean;
    identitySnapshot?: ShiftHistoricalIdentitySnapshot | null;
  };
  submittedAt: Date;
  status: AttendanceTicketStatus;
  outcomeType?: AttendanceOutcomeType;
  systemReason?: string;
  managerNote?: string;
  violationType?: SecurityViolationType;
  actionType?: AttendanceActionType;
  claimMinutes?: number;
  actualAbsenceMinutes?: number;
  checkoutBTime?: string;
  checkinATime?: string;
  isExplained?: boolean;
  employeeExplanation?: string;
  dispatchGroupId?: string;
  resolutionPath?: "ATTENDANCE_CORRECTION" | "BACKDATED_LEAVE" | null;
  linkedLeaveRequestId?: string | null;
  leaveRoutingAt?: Date;
  isPeriodLocked?: boolean;
  // R1.2 / R1.3 Evidence-Based Attendance Exception Extensions (B05: additive, no EXCEPTION type)
  backendTicketTypeCode?: string;
  deviationCode?: BackendDeviationCode;
  rawAttendanceFacts?: RawAttendanceFacts;
  resolutionIntent?: EmployeeResolutionIntent;
  explanationItem?: AttendanceTicketItem;
  /** HH-780 Q03: Optional multi-item TicketItems list (submissionMode belongs to each TicketItem) */
  ticketItems?: AttendanceTicketItem[];
  /** HH-780 Q01/Q02: Optional server-derived read-only time deviation/threshold context */
  deviationContext?: TimeDeviationContext | null;
  /** HH-780 Q02: Marks an existing Ad-hoc shift ticket ("Đăng ký ca bổ sung") */
  isAdhocTicket?: boolean;
  travelClaim?: TravelComponentClaim;
  travelEligibility?: TravelEligibilityModel;
  travelResolution?: TravelResolutionReadback;
  decisionReadback?: TicketDecisionReadback;
  permissions?: TicketPermissions;
  branchCommitmentConfirmedAt?: Date;
};

export type LeaveCancelRequest = {
  id: string;
  leaveRequestId: string;
  employeeId: string;
  reason: string;
  submittedAt: Date;
  status: LeaveCancelRequestStatus;
  approvedAt?: Date;
  rejectedAt?: Date;
  rejectionReason?: string;
  systemReason?: string;
};

export type LeaveReservation = {
  id: string;
  leaveRequestId: string;
  reservedDays: number;
  status: ReservationStatus;
  createdAt: Date;
};

export type AffectedShiftSnapshot = {
  shiftId?: string;
  date: string;
  shiftName: string;
  timeStr?: string;
  startTime?: string;
  endTime?: string;
  storeName?: string;
  hours?: number;
  scheduledDurationMinutes: number;
  instanceCode?: string | null;
  instanceName?: string | null;
  globalShiftId?: string | null;
  hasGlobalShiftRelationship?: boolean;
  identitySnapshot?: ShiftHistoricalIdentitySnapshot | null;
};

export type LeaveRequest = {
  id: string;
  employeeId: string;
  type: LeaveRequestType;
  fromDate: Date;
  toDate: Date;
  reason: string;
  status: LeaveRequestStatus;
  submittedAt: Date;
  managerNote?: string;
  rejectionReason?: string;
  affectedShiftIds?: string[];
  affectedShiftsList?: AffectedShiftSnapshot[];
  affectedShiftMinutes?: number;
  requestedLeaveDays?: number;
  officialDebitedDays?: number;
  reservationId?: string;
  reservedDays?: number;
  balanceBefore?: number;
  availableBalanceAfterReservation?: number;
  approvedAt?: Date;
  rejectedAt?: Date;
  cancelledAt?: Date;
  cancellationSource?: "EMPLOYEE_CANCEL_PENDING" | "APPROVED_CANCEL_REQUEST";
  systemReason?: string;
  branch?: string;
  attachment?: string;
  period?: "Cả ngày" | "Buổi sáng" | "Buổi chiều" | "Theo ca đã xếp";
  affectedShifts?: number;
  requestMode?: "STANDARD" | "BACKDATED_MISSING_BOTH";
  sourceType?: "FUTURE_LEAVE" | "MISSING_BOTH";
  sourceTicketId?: string;
};

export type ShiftRosterStatus =
  | "OPEN_FOR_REGISTRATION"
  | "PENDING_APPROVAL"
  | "PUBLISHED";

export type ShiftRegistrationCancelRequestStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "WITHDRAWN"
  | "AUTO_REJECTED";

export type ShiftRegistrationCancelRequest = {
  id: string;
  registrationId: string;
  shiftId: string;
  employeeId: string;
  requestedSkillTagId?: string;
  reason: string;
  submittedAt: Date;
  status: ShiftRegistrationCancelRequestStatus;
  decidedAt?: Date;
  decidedBy?: string;
  managerNote?: string;
  systemReason?: string;
  withdrawnAt?: Date;
  withdrawnBy?: string;
};

export type ShiftCancelQaScenarioId =
  | "NONE"
  | "QA-SRC-01"
  | "QA-SRC-02"
  | "QA-SRC-03"
  | "QA-SRC-04"
  | "QA-SRC-05"
  | "QA-SRC-06"
  | "QA-SRC-07"
  | "QA-SRC-08"
  | "QA-SRC-09"
  | "QA-SRC-10"
  | "QA-SRC-WD-01"
  | "QA-SRC-WD-02"
  | "QA-SRC-WD-03"
  | "QA-SRC-WD-04"
  | "QA-SRC-WD-05"
  | "QA-SRC-WD-06";

export type ShiftCancelQaDiagnostic = {
  scenarioId: ShiftCancelQaScenarioId;
  title: string;
  targetShiftId: string;
  registrationId: string;
  activeRequestId?: string;
  requestStatus?: string;
  expectedResult: string;
};

export type Shift = {
  id: string;
  date: Date;
  shiftName: string;
  timeStr: string;
  hours: number;
  currentStaff: number;
  maxStaff: number;
  status: ShiftStatus;
  rosterStatus?: ShiftRosterStatus;
  registrationId?: string;
  registrationCountsTowardQuota?: boolean;
  createdBy?: string; // Tên người xếp / tạo ca (CHT / QL / Hệ thống)
  createdAt?: Date; // Thời gian tạo ca
  statusUpdatedAt?: Date; // Added for status update timestamp
  storeName: string;
  branchId?: string; // CR-12SEP-01: Explicit branch identifier
  skillTag: string; // Keep for legacy/marketplace matching or fallback
  requestedSkillTagId?: string; // CR-12SEP-02: Explicit requested skill tag persisted upon registration
  assignedSkillTagId?: string; // CR-12SEP-02: Actual assigned skill tag for approved shift
  slots?: ShiftSlot[]; // Detailed skill slots
  isNew?: boolean;
  isPendingSwap?: boolean;
  isBuddyStore?: boolean;
  requireHandshake?: boolean;
  isSandwichHandshake?: boolean;
  isSupportShift?: boolean;
  isReturnShift?: boolean;
  dispatchGroupId?: string;
  linkedSourceShiftId?: string;
  sandwichDetails?: {
    originalStore: string;
    supportStore: string;
    returnStore: string;
    originalHours: string;
    supportHours: string;
    returnHours: string;
    status: "pending" | "accepted" | "rejected";
  };
  cancelReason?: string; // e.g., "no_show_replaced"
  allowSwap?: boolean; // Mock flag allowing swap button testing anytime
  isAdhoc?: boolean;
  adhocReason?: string;
  /** Canonical Shift Instance business code (Mã ca) — distinct from internal id */
  instanceCode?: string | null;
  /** Optional genuine Shift Instance name (Tên ca) — never fabricated or duplicated from Global Shift */
  instanceName?: string | null;
  /** Canonical Global Shift master reference (Ca chuẩn) */
  globalShiftId?: string | null;
  /** Explicitly false when Global Shift / Shift Group relationship does not apply (e.g. Ad-hoc shifts) */
  hasGlobalShiftRelationship?: boolean;
  /** Frozen identity snapshot for historical / approved shift integrity (§12) */
  identitySnapshot?: ShiftHistoricalIdentitySnapshot | null;
};

export type ShiftBriefing = {
  id: string;
  title: string;
  message: string;
  storeName: string;
  shiftName?: string;
  shiftTime?: string;
  senderName: string;
  senderRole: string;
  sentAt: Date;
  effectiveDate: Date;
  isUrgent: boolean;
  isRead: boolean;
  isAcknowledged: boolean;
  acknowledgedAt?: Date;
  goals?: string[];
};

type AppContextType = {
  user: User | null;
  login: (email: string, pass: string) => void;
  logout: () => void;
  hasCheckedIn: boolean;
  setHasCheckedIn: (val: boolean) => void;
  hasAcknowledgedBriefing: boolean;
  setHasAcknowledgedBriefing: (val: boolean) => void;

  // Shift Registration Management
  availableShifts: Shift[];
  registeredHours: number;
  maxHoursPerWeek: number;
  handleShiftAction: (shiftId: string, action: "register" | "cancel", requestedSkillTagId?: string) => boolean;
  acknowledgeDispatch: (shiftId: string) => void;
  addAdhocShift: (
    storeName: string,
    skill: string,
    reason: string,
  ) => Shift;

  // Shift Registration Cancellation Requests (CR: Pending Approval Cancel)
  shiftRegistrationCancelRequests: ShiftRegistrationCancelRequest[];
  submitShiftRegistrationCancelRequest: (
    shiftId: string,
    reason: string
  ) => { success: boolean; message: string; request?: ShiftRegistrationCancelRequest };
  withdrawShiftRegistrationCancelRequest: (
    requestId: string
  ) => { success: boolean; message: string };
  getShiftRegistrationCancelRequest: (
    registrationId: string
  ) => ShiftRegistrationCancelRequest | undefined;
  getShiftRegistrationCancelRequestHistory: (
    registrationId: string
  ) => ShiftRegistrationCancelRequest[];
  processShiftRegistrationCancelRequest: (
    requestId: string,
    action: "APPROVE" | "REJECT",
    note?: string
  ) => { success: boolean; message: string };
  simulateRegistrationApproval: (shiftId: string) => { success: boolean; message: string };
  simulateShiftPublish: (shiftId: string) => { success: boolean; message: string };
  applyShiftCancelQaScenario: (
    scenarioId: ShiftCancelQaScenarioId
  ) => ShiftCancelQaDiagnostic;
  resetShiftCancelQa: () => void;
  shiftCancelQaDiagnostic: ShiftCancelQaDiagnostic | null;
  setShiftRegistrationCancelRequests: React.Dispatch<React.SetStateAction<ShiftRegistrationCancelRequest[]>>;
  isShiftCancelQaFocusMode: boolean;
  setIsShiftCancelQaFocusMode: (val: boolean) => void;

  // Leave Management & MOB-01
  leaveRequests: LeaveRequest[];
  leaveCancelRequests: LeaveCancelRequest[];
  leavePolicy: LeavePolicy;
  leaveBalance: LeaveBalance;
  leaveReservations: LeaveReservation[];
  submitLeaveRequest: (req: Partial<LeaveRequest>, affectedShiftsCount?: number) => void;
  cancelLeaveRequest: (id: string, isApproved?: boolean) => void;
  cancelPendingLeaveRequest: (id: string) => void;
  submitLeaveCancelRequest: (leaveRequestId: string, reason: string) => { success: boolean; message: string };
  getCancelRequestForLeave: (leaveRequestId: string) => LeaveCancelRequest | undefined;
  processLeaveCancelRequest: (cancelRequestId: string, action: "APPROVE" | "REJECT", note?: string) => void;
  hasLeaveConflict: (date: Date) => boolean;
  getLeaveRequestsByDateRange: (start: Date, end: Date) => LeaveRequest[];
  getLeaveStatusLabel: (status: LeaveRequestStatus) => string;
  getLeaveTypeLabel: (type: LeaveRequestType) => string;
  calculateLeaveDaysFromMinutes: (totalMinutes: number, policy?: LeavePolicy) => { rawDays: number; finalDays: number };
  toggleAnnualLeaveEligibility: () => void;

  // Attendance Records & Sessions
  attendanceSessions: ShiftAttendanceSession[];
  setAttendanceSessions: React.Dispatch<React.SetStateAction<ShiftAttendanceSession[]>>;
  getActiveAttendance: (employeeId?: string) => ShiftAttendanceSession | null;
  activeAttendance: ShiftAttendanceSession | null;
  recordCheckIn: (
    shift: Shift,
    isAdhoc?: boolean,
    options?: { isApprovedTransition?: boolean }
  ) => CheckInResult;
  recordCheckOut: (shiftId: string, note?: string) => void;
  simulateAutoCheckout: (shiftId?: string) => void;
  closeAdhocOnStandardShiftOverlap: (
    adhocShiftId: string,
    standardShiftId: string
  ) => { success: boolean; closedSession?: ShiftAttendanceSession; message: string };
  executeAdhocToStandardTransition: (
    standardShift: Shift,
    preValidateSecurity: () => boolean
  ) => { success: boolean; message: string; errorCode?: string };
  applyBackendPayableResolution: (
    shiftId: string,
    resolution: {
      finalPayableMinutes: number;
      payableResolutionState?: PayableResolutionState;
      note?: string;
    }
  ) => void;
  setAvailableShifts: React.Dispatch<React.SetStateAction<Shift[]>>;

  // Attendance Tickets & MOB-06 + CR HMK-HRM-ATT-EVIDENCE-001 (T02/T06)
  attendanceTickets: AttendanceTicket[];
  submitAttendanceTicket: (
    ticket: Omit<AttendanceTicket, "id" | "employeeId" | "submittedAt" | "status">
  ) => AttendanceTicket;
  cancelPendingAttendanceTicket: (id: string) => void;
  submitSecurityTicket: (data: {
    shift: Shift;
    action: AttendanceActionType;
    violationType: SecurityViolationType;
    reason: string;
  }) => AttendanceTicket;
  ensureSecurityTicket: (data: {
    shift: Shift;
    action: AttendanceActionType;
    violationType: SecurityViolationType;
    idempotencyKey?: string;
  }) => Promise<{
    ticket: AttendanceTicket | null;
    isExisting: boolean;
    isSubmitted: boolean;
    isOfflineProvisional?: boolean;
    message?: string;
  }>;
  submitTicketExplanation: (params: {
    ticketId: string;
    itemId?: string;
    itemType?: TicketItemViolationType;
    submissionMode: SubmissionMode;
    exceptionCategory?: ExceptionCategory;
    reasonText: string;
    attachments: EvidenceAttachment[];
    idempotencyKey?: string;
    confirmAttendanceCorrectionBranch?: boolean;
  }) => Promise<{
    success: boolean;
    ticket?: AttendanceTicket;
    committedItemId?: string;
    draftCleanupStatus?: "CLEANED" | "SKIPPED" | "FAILED";
    draftCleanupError?: string;
    draftCleanupNotice?: string;
    savedOffline?: boolean;
    errorCode?: string;
    message: string;
  }>;
  reconcileTicketDraftCleanup: (ticketId: string) => Promise<DraftCleanupResult>;
  getTicketDraftCleanupStatus: (
    ticketId: string
  ) => "CLEANED" | "SKIPPED" | "FAILED" | null;
  retryOfflineDraft: (draftKey: string) => Promise<{
    success: boolean;
    partialSuccess?: boolean;
    ticketId?: string;
    message: string;
  }>;
  ensureTravelTicket: (params: {
    eligibility: TravelEligibilityModel;
    idempotencyKey?: string;
  }) => Promise<{
    ticketId: string | null;
    isExisting: boolean;
    isSubmitted: boolean;
    isOfflineProvisional?: boolean;
    message?: string;
  }>;
  submitTravelComponentsClaim: (params: {
    eligibility: TravelEligibilityModel;
    normalTravelMinutes: number;
    hasIncident: boolean;
    incidentCategory?: TravelIncidentCategory;
    incidentMinutes?: number;
    incidentReason?: string;
    incidentEvidence: EvidenceAttachment[];
    idempotencyKey?: string;
    existingTicketId?: string | null;
  }) => Promise<{
    success: boolean;
    ticket?: AttendanceTicket;
    result?: SubmitTravelClaimResponse;
    savedOffline?: boolean;
    message: string;
  }>;
  revalidateTravelEligibility: (params: {
    ticketId?: string;
    segmentId: string;
  }) => Promise<TravelEligibilityModel | null>;
  submitMissingCheckInExplanation: (ticketId: string, reason: string) => void;
  autoCancelMissingCheckInOnSuccess: (shiftId?: string) => AttendanceTicket | undefined;
  acceptSandwichHandshake: (shiftId: string) => void;
  rejectSandwichHandshake: (shiftId: string, reason?: string) => void;
  transitionShiftToMissingBoth: (shiftId?: string) => AttendanceTicket;
  createBackdatedLeaveFromMissingBoth: (
    ticketId: string,
    leaveTypeOrData: LeaveRequestType | { leaveType: LeaveRequestType; reason: string },
    maybeReason?: string,
    attachment?: any
  ) => { success: boolean; message: string; leaveRequest?: LeaveRequest };
  commitAttendanceCorrection: (
    ticketId: string,
    inTimeOrData?: string | { actualInTime?: string; actualOutTime?: string; reason?: string },
    maybeOutTime?: string,
    maybeReason?: string,
    attachment?: any
  ) => { success: boolean; message: string; ticket?: AttendanceTicket };
  togglePeriodLockForTicket: (ticketId: string) => void;

  // Briefing Management
  briefings: ShiftBriefing[];
  markBriefingAsRead: (id: string) => void;
  acknowledgeBriefing: (id: string) => void;
  setBriefings: React.Dispatch<React.SetStateAction<ShiftBriefing[]>>;

  // Data Setters for QA Test Harness
  setAttendanceTickets: React.Dispatch<React.SetStateAction<AttendanceTicket[]>>;
  setLeaveRequests: React.Dispatch<React.SetStateAction<LeaveRequest[]>>;

  // QA Notification Contextual Navigation Harness
  qaNotificationScenario: QaScenario | null;
  setQaNotificationScenario: (scenario: QaScenario | null) => void;
  qaDiagnosticResult: QaDiagnosticResult | null;
  setQaDiagnosticResult: (result: QaDiagnosticResult | null) => void;
};

const mockUser: User = {
  id: "u1",
  name: "Dương Như Mỹ",
  employeeId: "HMK-2023-045",
  role: "Nhân viên bán hàng (NV)",
  department: "Cửa hàng HMK Nguyễn Trãi",
  avatar: "https://i.pravatar.cc/150?u=a042581f4e29026024d",
  homeBranchId: "br-nt",
  homeBranchName: "HMK Nguyễn Trãi",
  mainBranch: "HMK Nguyễn Trãi",
  workingBranches: [
    {
      branchId: "br-nt",
      branchName: "HMK Nguyễn Trãi",
      status: "ACTIVE",
      isHome: true,
    },
    {
      branchId: "br-cg",
      branchName: "HMK Cầu Giấy",
      status: "ACTIVE",
      isHome: false,
    },
  ],
  skillTags: [
    {
      skillTagId: "sk-tuvan",
      skillTagName: "Tư vấn",
      isPrimary: true,
      status: "ACTIVE",
    },
    {
      skillTagId: "sk-thungan",
      skillTagName: "Thu ngân",
      isPrimary: false,
      status: "ACTIVE",
    },
  ],
  skills: ["Tư vấn", "Thu ngân"], // Backward compat list
  authorizedBranches: ["HMK Nguyễn Trãi", "HMK Cầu Giấy"], // Backward compat list
  annualLeaveEligible: true, // Default: eligible for Annual Leave
  phone: "0987 654 321",
  email: "my.duong@hmkoptics.com",
  joinDate: "15/04/2023",
  branchPhone: "028 7300 6886",
};

const defaultLeavePolicy: LeavePolicy = {
  standardLeaveDayMinutes: 480, // 8 hours = 480 minutes
  minimumLeaveBlockDays: 0.5,
  roundingRule: "ROUND_UP_TO_BLOCK",
};

const initialLeaveBalance: LeaveBalance = {
  currentBalance: 6.0,
  reserved: 1.0,
  available: 5.0, // available = currentBalance - reserved
};

const initialLeaveReservations: LeaveReservation[] = [
  {
    id: "RES-001",
    leaveRequestId: "LR-001",
    reservedDays: 1.0,
    status: "ACTIVE",
    createdAt: new Date(),
  },
];

export const calculateLeaveDaysFromMinutes = (
  totalMinutes: number,
  policy: LeavePolicy = defaultLeavePolicy
): { rawDays: number; finalDays: number } => {
  if (totalMinutes <= 0) {
    return { rawDays: 0, finalDays: 0 };
  }
  const rawDays = totalMinutes / policy.standardLeaveDayMinutes;
  let finalDays = rawDays;

  if (policy.roundingRule === "ROUND_UP_TO_BLOCK") {
    const block = policy.minimumLeaveBlockDays || 0.5;
    finalDays = Math.ceil(rawDays / block) * block;
  }

  return { rawDays, finalDays };
};

export const getLeaveStatusLabel = (status: LeaveRequestStatus | string): string => {
  switch (status) {
    case "DRAFT":
      return "Bản nháp";
    case "PENDING":
    case "Chờ duyệt":
      return "Chờ duyệt";
    case "APPROVED":
    case "Đã duyệt":
      return "Đã duyệt";
    case "REJECTED":
    case "Đã từ chối":
      return "Đã từ chối";
    case "CANCELLED":
    case "Đã hủy":
      return "Đã hủy";
    case "AUTO_REJECTED":
      return "Tự động từ chối";
    default:
      return status;
  }
};

export const getLeaveTypeLabel = (type: LeaveRequestType | string): string => {
  switch (type) {
    case "ANNUAL_LEAVE":
    case "Phép năm":
      return "Phép năm";
    case "UNPAID_LEAVE":
    case "Nghỉ không lương":
      return "Nghỉ không lương";
    default:
      return type;
  }
};

const getNextMonday = () => {
  const d = new Date();
  d.setDate(d.getDate() + ((1 + 7 - d.getDay()) % 7 || 7));
  return d;
};

let shiftCancelRequestSeq = 1;
export const generateShiftCancelRequestId = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `SRC-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `SRC-${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${shiftCancelRequestSeq++}`;
};

export const resolveSkillLabel = (tagOrId?: string): string => {
  if (!tagOrId) return "N/A";
  const map: Record<string, string> = {
    "sk-tuvan": "Tư vấn",
    "sk-thungan": "Thu ngân",
    "sk-kho": "Kho",
    "sk-baove": "Bảo vệ",
    "sk-phucvu": "Phục vụ",
    "sk-phache": "Pha chế",
  };
  return map[tagOrId] || tagOrId;
};

export const CR_DEMO_SHIFT_IDS = [
  "shift_cr_demo_1_open",
  "shift_cr_demo_2_direct_cancel",
  "shift_cr_demo_3_pending_approval",
  "shift_cr_demo_4_cancel_pending",
  "shift_cr_demo_5_withdrawn",
  "shift_cr_demo_6_probation",
];

export const getCrDemoShifts = (baseDate?: Date): Shift[] => {
  const targetDate = baseDate || (() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + 7);
    return d;
  })();

  return [
    {
      id: "shift_cr_demo_1_open",
      instanceCode: "CA00000301",
      instanceName: null, // TC11: Global Shift has name, Shift Instance has NO name
      globalShiftId: "gs_0800_1500",
      date: targetDate,
      shiftName: "Ca Sáng — Có thể đăng ký",
      timeStr: "08:00 - 15:00",
      hours: 7,
      currentStaff: 1,
      maxStaff: 3,
      status: "open",
      rosterStatus: "OPEN_FOR_REGISTRATION",
      storeName: "HMK Nguyễn Trãi",
      branchId: "br-nt",
      skillTag: "Tư vấn",
      requestedSkillTagId: undefined,
      registrationCountsTowardQuota: true,
      slots: [
        {
          id: "slot_cr_1_tuvan",
          skillTagId: "sk-tuvan",
          skillTag: "Tư vấn",
          title: "Tư vấn bán hàng",
          current: 1,
          max: 2,
        },
        {
          id: "slot_cr_1_thungan",
          skillTagId: "sk-thungan",
          skillTag: "Thu ngân",
          title: "Thu ngân",
          current: 0,
          max: 1,
        },
      ],
    },
    {
      id: "shift_cr_demo_2_direct_cancel",
      instanceCode: "CA00000302",
      instanceName: "Ca chiều tiêu chuẩn NT-02", // TC09: All 6 fields populated
      globalShiftId: "gs_1500_2200",
      date: targetDate,
      createdBy: "Nguyễn Trần Đăng Quang (Bạn)",
      createdAt: new Date(targetDate.getTime() - 24 * 3600 * 1000),
      statusUpdatedAt: new Date(targetDate.getTime() - 24 * 3600 * 1000),
      shiftName: "Ca Chiều — Đã đăng ký, cổng còn mở",
      timeStr: "15:00 - 22:00",
      hours: 7,
      currentStaff: 2,
      maxStaff: 4,
      status: "pending",
      rosterStatus: "OPEN_FOR_REGISTRATION",
      registrationId: "REG-CR-002",
      storeName: "HMK Nguyễn Trãi",
      branchId: "br-nt",
      skillTag: "Tư vấn",
      requestedSkillTagId: "sk-tuvan",
      assignedSkillTagId: "sk-tuvan",
      registrationCountsTowardQuota: true,
      slots: [
        {
          id: "slot_cr_2_tuvan",
          skillTagId: "sk-tuvan",
          skillTag: "Tư vấn",
          title: "Tư vấn bán hàng",
          current: 2,
          max: 3,
        },
        {
          id: "slot_cr_2_thungan",
          skillTagId: "sk-thungan",
          skillTag: "Thu ngân",
          title: "Thu ngân",
          current: 0,
          max: 1,
        },
      ],
    },
    {
      id: "shift_cr_demo_3_pending_approval",
      instanceCode: "CA00000303",
      instanceName: null,
      globalShiftId: "gs_1700_2300_sup",
      date: targetDate,
      createdBy: "Nguyễn Trần Đăng Quang (Bạn)",
      createdAt: new Date(targetDate.getTime() - 48 * 3600 * 1000),
      statusUpdatedAt: new Date(targetDate.getTime() - 24 * 3600 * 1000),
      shiftName: "Ca Tối — Đang duyệt",
      timeStr: "17:00 - 23:00",
      hours: 6,
      currentStaff: 2,
      maxStaff: 3,
      status: "pending",
      rosterStatus: "PENDING_APPROVAL",
      registrationId: "REG-CR-003",
      storeName: "HMK Nguyễn Trãi",
      branchId: "br-nt",
      skillTag: "Tư vấn",
      requestedSkillTagId: "sk-tuvan",
      assignedSkillTagId: "sk-tuvan",
      registrationCountsTowardQuota: true,
      slots: [
        {
          id: "slot_cr_3_tuvan",
          skillTagId: "sk-tuvan",
          skillTag: "Tư vấn",
          title: "Tư vấn bán hàng",
          current: 2,
          max: 2,
        },
        {
          id: "slot_cr_3_thungan",
          skillTagId: "sk-thungan",
          skillTag: "Thu ngân",
          title: "Thu ngân",
          current: 0,
          max: 1,
        },
      ],
    },
    {
      id: "shift_cr_demo_4_cancel_pending",
      instanceCode: "CA00000304",
      instanceName: "Ca gãy quầy thu ngân NT",
      globalShiftId: "gs_1000_1500_split",
      date: targetDate,
      createdBy: "Nguyễn Trần Đăng Quang (Bạn)",
      createdAt: new Date(targetDate.getTime() - 48 * 3600 * 1000),
      statusUpdatedAt: new Date(targetDate.getTime() - 12 * 3600 * 1000),
      shiftName: "Ca Gãy — Đã gửi yêu cầu hủy",
      timeStr: "10:00 - 15:00",
      hours: 5,
      currentStaff: 2,
      maxStaff: 3,
      status: "pending",
      rosterStatus: "PENDING_APPROVAL",
      registrationId: "REG-CR-004",
      storeName: "HMK Nguyễn Trãi",
      branchId: "br-nt",
      skillTag: "Thu ngân",
      requestedSkillTagId: "sk-thungan",
      assignedSkillTagId: "sk-thungan",
      registrationCountsTowardQuota: true,
      slots: [
        {
          id: "slot_cr_4_tuvan",
          skillTagId: "sk-tuvan",
          skillTag: "Tư vấn",
          title: "Tư vấn bán hàng",
          current: 1,
          max: 2,
        },
        {
          id: "slot_cr_4_thungan",
          skillTagId: "sk-thungan",
          skillTag: "Thu ngân",
          title: "Thu ngân",
          current: 1,
          max: 1,
        },
      ],
    },
    {
      id: "shift_cr_demo_5_withdrawn",
      instanceCode: "CA00000305",
      instanceName: null, // TC12: Neither Global Shift Name nor Instance Name exists
      globalShiftId: "gs_0730_1430",
      date: targetDate,
      createdBy: "Nguyễn Trần Đăng Quang (Bạn)",
      createdAt: new Date(targetDate.getTime() - 48 * 3600 * 1000),
      statusUpdatedAt: new Date(targetDate.getTime() - 6 * 3600 * 1000),
      shiftName: "Ca Sáng 2 — Đã thu hồi yêu cầu hủy",
      timeStr: "07:30 - 14:30",
      hours: 7,
      currentStaff: 2,
      maxStaff: 4,
      status: "pending",
      rosterStatus: "PENDING_APPROVAL",
      registrationId: "REG-CR-005",
      storeName: "HMK Nguyễn Trãi",
      branchId: "br-nt",
      skillTag: "Tư vấn",
      requestedSkillTagId: "sk-tuvan",
      assignedSkillTagId: "sk-tuvan",
      registrationCountsTowardQuota: true,
      slots: [
        {
          id: "slot_cr_5_tuvan",
          skillTagId: "sk-tuvan",
          skillTag: "Tư vấn",
          title: "Tư vấn bán hàng",
          current: 2,
          max: 3,
        },
        {
          id: "slot_cr_5_thungan",
          skillTagId: "sk-thungan",
          skillTag: "Thu ngân",
          title: "Thu ngân",
          current: 0,
          max: 1,
        },
      ],
    },
    {
      id: "shift_cr_demo_6_probation",
      instanceCode: "CA00000306",
      instanceName: "Ca tối đào tạo thử việc",
      globalShiftId: "gs_1700_2300_sup",
      date: targetDate,
      createdBy: "Nguyễn Trần Đăng Quang (Bạn)",
      createdAt: new Date(targetDate.getTime() - 48 * 3600 * 1000),
      statusUpdatedAt: new Date(targetDate.getTime() - 24 * 3600 * 1000),
      shiftName: "Ca Tối — Thử việc",
      timeStr: "17:00 - 23:00",
      hours: 6,
      currentStaff: 2,
      maxStaff: 4,
      status: "pending",
      rosterStatus: "PENDING_APPROVAL",
      registrationId: "REG-CR-006",
      storeName: "HMK Nguyễn Trãi",
      branchId: "br-nt",
      skillTag: "Thu ngân",
      requestedSkillTagId: "sk-thungan",
      assignedSkillTagId: "sk-thungan",
      registrationCountsTowardQuota: false,
      slots: [
        {
          id: "slot_cr_6_thungan",
          skillTagId: "sk-thungan",
          skillTag: "Thu ngân",
          title: "Thu ngân",
          current: 2,
          max: 4,
        },
      ],
    },
  ];
};

export const getCanonicalCrCancellationRequests = (): ShiftRegistrationCancelRequest[] => [
  {
    id: "SRC-CR-004",
    registrationId: "REG-CR-004",
    shiftId: "shift_cr_demo_4_cancel_pending",
    employeeId: "u1",
    requestedSkillTagId: "sk-thungan",
    reason: "Bận lịch học tăng cường đột xuất vào khung giờ ca gãy.",
    submittedAt: new Date(Date.now() - 12 * 3600 * 1000),
    status: "PENDING",
  },
  {
    id: "SRC-CR-006",
    registrationId: "REG-CR-006",
    shiftId: "shift_cr_demo_6_probation",
    employeeId: "u1",
    requestedSkillTagId: "sk-thungan",
    reason: "Nhân viên thử việc xin phép hủy đăng ký ca tối do trùng lịch thi.",
    submittedAt: new Date(Date.now() - 2 * 3600 * 1000),
    status: "PENDING",
  },
  {
    id: "SRC-CR-005",
    registrationId: "REG-CR-005",
    shiftId: "shift_cr_demo_5_withdrawn",
    employeeId: "u1",
    requestedSkillTagId: "sk-tuvan",
    reason: "Đã thu xếp được việc cá nhân nên rút lại yêu cầu hủy ca.",
    submittedAt: new Date(Date.now() - 24 * 3600 * 1000),
    status: "WITHDRAWN",
    withdrawnAt: new Date(Date.now() - 6 * 3600 * 1000),
    withdrawnBy: "u1",
  },
  {
    id: "SRC-101",
    registrationId: "REG-PAST-002",
    shiftId: "case_return_today",
    employeeId: "u1",
    requestedSkillTagId: "sk-tuvan",
    reason: "Gia đình có việc đột xuất, xin phép quản lý cho hủy đăng ký ca.",
    submittedAt: new Date(Date.now() - 2 * 24 * 3600 * 1000),
    status: "APPROVED",
    decidedAt: new Date(Date.now() - 1 * 24 * 3600 * 1000),
    decidedBy: "Nguyễn Minh Anh (CHT)",
    managerNote: "Đã duyệt hủy và điều phối nhân sự thay thế.",
  },
];

export function buildShiftCancelQaScenarioState(
  scenarioId: ShiftCancelQaScenarioId
): {
  shifts: Shift[];
  cancellationRequests: ShiftRegistrationCancelRequest[];
  diagnostic: ShiftCancelQaDiagnostic;
} {
  const shifts: Shift[] = getCrDemoShifts();
  const cancellationRequests: ShiftRegistrationCancelRequest[] = getCanonicalCrCancellationRequests();

  let diagnostic: ShiftCancelQaDiagnostic = {
    scenarioId,
    title: "",
    targetShiftId: "",
    registrationId: "",
    expectedResult: "",
  };

  switch (scenarioId) {
    case "QA-SRC-01": {
      diagnostic = {
        scenarioId,
        title: "Open Registration — Direct Cancel Baseline",
        targetShiftId: "shift_cr_demo_2_direct_cancel",
        registrationId: "REG-CR-002",
        expectedResult: "Ca OPEN_FOR_REGISTRATION cho phép hủy trực tiếp trên ca mà không cần tạo yêu cầu.",
      };
      break;
    }
    case "QA-SRC-02": {
      diagnostic = {
        scenarioId,
        title: "Pending Approval — Eligible to Request Cancellation",
        targetShiftId: "shift_cr_demo_3_pending_approval",
        registrationId: "REG-CR-003",
        expectedResult: "Ca PENDING_APPROVAL ở trạng thái Chờ duyệt, hiển thị nút 'Yêu cầu hủy đăng ký'.",
      };
      break;
    }
    case "QA-SRC-03": {
      diagnostic = {
        scenarioId,
        title: "Submit Cancellation Request — Pending State",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Yêu cầu hủy ở trạng thái PENDING. Đăng ký ca vẫn pending, nút chuyển thành 'Đã gửi yêu cầu hủy' kèm 'Thu hồi yêu cầu'.",
      };
      break;
    }
    case "QA-SRC-04": {
      diagnostic = {
        scenarioId,
        title: "Duplicate Request Guard",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Hệ thống chặn tạo yêu cầu hủy trùng lặp khi đã có yêu cầu PENDING.",
      };
      break;
    }
    case "QA-SRC-05": {
      diagnostic = {
        scenarioId,
        title: "Manager Approves Cancellation",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Bấm [QA] Manager Approve. EXPECTED: Request=APPROVED, Shift=rejected, 1 suất kỹ năng Thu ngân được hoàn trả.",
      };
      break;
    }
    case "QA-SRC-06": {
      diagnostic = {
        scenarioId,
        title: "Manager Rejects Cancellation",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Bấm [QA] Manager Reject. EXPECTED: Request=REJECTED, Shift vẫn pending, số lượng slot giữ nguyên.",
      };
      break;
    }
    case "QA-SRC-07": {
      diagnostic = {
        scenarioId,
        title: "Registration Approval Wins Race",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Hành động 1: Duyệt đăng ký ca trước -> Request thành AUTO_REJECTED. Hành động 2: Quản lý duyệt hủy sau đó sẽ bị chặn.",
      };
      break;
    }
    case "QA-SRC-08": {
      diagnostic = {
        scenarioId,
        title: "Cancellation Approval Wins Race",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Hành động 1: Quản lý duyệt hủy trước -> Shift thành rejected. Hành động 2: Duyệt đăng ký ca sau đó sẽ bị chặn.",
      };
      break;
    }
    case "QA-SRC-09": {
      diagnostic = {
        scenarioId,
        title: "Shift Published Before Decision",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Hành động 1: Chốt ca trước -> Request thành AUTO_REJECTED. Hành động 2: Quản lý duyệt hủy sau đó sẽ bị chặn.",
      };
      break;
    }
    case "QA-SRC-10": {
      // Add pending request for probation demo shift
      const probationReq: ShiftRegistrationCancelRequest = {
        id: "SRC-CR-006",
        registrationId: "REG-CR-006",
        shiftId: "shift_cr_demo_6_probation",
        employeeId: "u1",
        requestedSkillTagId: "sk-thungan",
        reason: "Nhân viên thử việc xin phép hủy đăng ký ca.",
        submittedAt: new Date(Date.now() - 3600 * 1000),
        status: "PENDING",
      };
      if (!cancellationRequests.some((r) => r.id === "SRC-CR-006")) {
        cancellationRequests.unshift(probationReq);
      }

      diagnostic = {
        scenarioId,
        title: "Probation Registration — No False Quota Release",
        targetShiftId: "shift_cr_demo_6_probation",
        registrationId: "REG-CR-006",
        activeRequestId: "SRC-CR-006",
        requestStatus: "PENDING",
        expectedResult: "Bấm [QA] Manager Approve. EXPECTED: Shift thành rejected, nhưng slot current không bị giảm trừ vì là nhân viên thử việc.",
      };
      break;
    }
    case "QA-SRC-WD-01": {
      diagnostic = {
        scenarioId,
        title: "Pending Request — Employee May Withdraw",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "START: Ticket=PENDING, Registration=pending. Bấm [QA] Employee Withdraw. EXPECTED: Ticket=WITHDRAWN, Registration vẫn pending, quota không đổi.",
      };
      break;
    }
    case "QA-SRC-WD-02": {
      diagnostic = {
        scenarioId,
        title: "Withdraw Success — Registration Remains Pending",
        targetShiftId: "shift_cr_demo_5_withdrawn",
        registrationId: "REG-CR-005",
        activeRequestId: "SRC-CR-005",
        requestStatus: "WITHDRAWN",
        expectedResult: "Ticket đã WITHDRAWN. Đăng ký ca vẫn ở trạng thái Đang chờ duyệt (pending), hiển thị nút 'Yêu cầu hủy đăng ký'.",
      };
      break;
    }
    case "QA-SRC-WD-03": {
      diagnostic = {
        scenarioId,
        title: "Withdraw Wins Race",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Hành động 1: [QA] Nhân viên thu hồi trước -> Ticket=WITHDRAWN. Hành động 2: [QA] Quản lý duyệt sau -> Bị chặn ('Yêu cầu đã được Nhân viên thu hồi và không còn có thể xử lý').",
      };
      break;
    }
    case "QA-SRC-WD-04": {
      diagnostic = {
        scenarioId,
        title: "Manager Approve Wins Race",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Hành động 1: [QA] Quản lý duyệt trước -> Ticket=APPROVED, Shift=rejected. Hành động 2: [QA] Nhân viên thu hồi sau -> Bị chặn ('Yêu cầu đã được Quản lý xử lý và không thể thu hồi').",
      };
      break;
    }
    case "QA-SRC-WD-05": {
      diagnostic = {
        scenarioId,
        title: "Manager Reject Wins Race",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Hành động 1: [QA] Quản lý từ chối trước -> Ticket=REJECTED. Hành động 2: [QA] Nhân viên thu hồi sau -> Bị chặn ('Yêu cầu đã được Quản lý xử lý và không thể thu hồi').",
      };
      break;
    }
    case "QA-SRC-WD-06": {
      diagnostic = {
        scenarioId,
        title: "Withdraw Then Resubmit",
        targetShiftId: "shift_cr_demo_4_cancel_pending",
        registrationId: "REG-CR-004",
        activeRequestId: "SRC-CR-004",
        requestStatus: "PENDING",
        expectedResult: "Hành động 1: [QA] Nhân viên thu hồi -> Ticket thành WITHDRAWN. Hành động 2: [QA] Gửi yêu cầu mới -> Tạo ticket mới (PENDING), ticket cũ lưu trong lịch sử.",
      };
      break;
    }
    default:
      break;
  }

  return { shifts, cancellationRequests, diagnostic };
}

// Generate mock shifts
const generateShifts = (): Shift[] => {
  const shifts: Shift[] = [];
  const startOfCurrentWeek = new Date();
  startOfCurrentWeek.setDate(startOfCurrentWeek.getDate() - ((startOfCurrentWeek.getDay() + 6) % 7));
  startOfCurrentWeek.setHours(0, 0, 0, 0);

  // Helper to add shifts for a specific week offset
  const addShiftsForWeek = (weekOffset: number, statusPrefix: string) => {
    const monday = new Date(startOfCurrentWeek);
    monday.setDate(monday.getDate() + weekOffset * 7);

    // If next week (registration week), inject explicit test cases A through H covering all business rules
    if (weekOffset === 1) {
      const day0 = new Date(monday);
      const day1 = new Date(monday); day1.setDate(monday.getDate() + 1);
      const day2 = new Date(monday); day2.setDate(monday.getDate() + 2);
      const day3 = new Date(monday); day3.setDate(monday.getDate() + 3);
      const day4 = new Date(monday); day4.setDate(monday.getDate() + 4);
      const day5 = new Date(monday); day5.setDate(monday.getDate() + 5);
      const day6 = new Date(monday); day6.setDate(monday.getDate() + 6);

      // Case A: HMK Nguyễn Trãi — Eligible multi-skill (Tư vấn 1/3, Thu ngân 0/2)
      shifts.push({
        id: "reg_case_a_nguyentrai",
        instanceCode: "CA00000401",
        instanceName: null,
        globalShiftId: "gs_0800_1500",
        date: day0,
        statusUpdatedAt: new Date(day0.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Sáng (Multi-Skill)",
        timeStr: "08:00 - 15:00",
        hours: 7,
        currentStaff: 1,
        maxStaff: 5,
        status: "open",
        storeName: "HMK Nguyễn Trãi",
        branchId: "br-nt",
        skillTag: "Tư vấn",
        slots: [
          {
            id: "slot_a_tuvan",
            skillTagId: "sk-tuvan",
            skillTag: "Tư vấn",
            title: "Tư vấn bán hàng",
            current: 1,
            max: 3,
          },
          {
            id: "slot_a_thungan",
            skillTagId: "sk-thungan",
            skillTag: "Thu ngân",
            title: "Thu ngân",
            current: 0,
            max: 2,
          },
        ],
      });

      // Case B: HMK Cầu Giấy — Eligible (Branch in active working branches + Skill Thu ngân)
      shifts.push({
        id: "reg_case_b_caugiay",
        instanceCode: "CA00000402",
        instanceName: "Ca chiều quầy Cầu Giấy",
        globalShiftId: "gs_1500_2200",
        date: day1,
        statusUpdatedAt: new Date(day1.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Chiều (Cầu Giấy)",
        timeStr: "15:00 - 22:00",
        hours: 7,
        currentStaff: 1,
        maxStaff: 2,
        status: "open",
        storeName: "HMK Cầu Giấy",
        branchId: "br-cg",
        skillTag: "Thu ngân",
        slots: [
          {
            id: "slot_b_thungan",
            skillTagId: "sk-thungan",
            skillTag: "Thu ngân",
            title: "Thu ngân",
            current: 1,
            max: 2,
          },
        ],
      });

      // Case C: HMK Thủ Đức — Support Shift (Allowed across branches because isSupportShift: true)
      shifts.push({
        id: "reg_case_c_thuduc_support",
        instanceCode: "CA00000403",
        instanceName: "Ca hỗ trợ liên chi nhánh Thủ Đức",
        globalShiftId: "gs_1700_2300_sup",
        date: day2,
        statusUpdatedAt: new Date(day2.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Tối (Hỗ trợ tăng cường)",
        timeStr: "17:00 - 23:00",
        hours: 6,
        currentStaff: 0,
        maxStaff: 2,
        status: "open",
        isSupportShift: true,
        storeName: "HMK Thủ Đức",
        branchId: "br-td",
        skillTag: "Tư vấn",
        slots: [
          {
            id: "slot_c_tuvan",
            skillTagId: "sk-tuvan",
            skillTag: "Tư vấn",
            title: "Tư vấn bán hàng",
            current: 0,
            max: 2,
          },
        ],
      });

      // Case D: HMK Bình Thạnh — OUTSIDE working branch (isSupportShift: false) -> Ineligible
      shifts.push({
        id: "reg_case_d_outside_branch",
        instanceCode: "CA00000404",
        instanceName: null,
        globalShiftId: "gs_1500_2200",
        date: day2,
        statusUpdatedAt: new Date(day2.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Chiều (Bình Thạnh)",
        timeStr: "15:00 - 22:00",
        hours: 7,
        currentStaff: 0,
        maxStaff: 2,
        status: "open",
        isSupportShift: false,
        storeName: "HMK Bình Thạnh",
        branchId: "br-bt",
        skillTag: "Tư vấn",
        slots: [
          {
            id: "slot_d_tuvan",
            skillTagId: "sk-tuvan",
            skillTag: "Tư vấn",
            title: "Tư vấn bán hàng",
            current: 0,
            max: 2,
          },
        ],
      });

      // Case E: HMK Nguyễn Trãi — FULL CAPACITY (5/5 staff registered) -> Displays "Ca đã đầy" from outside
      shifts.push({
        id: "reg_case_e_full_capacity",
        instanceCode: "CA00000405",
        instanceName: null,
        globalShiftId: "gs_0800_1500",
        date: day3,
        statusUpdatedAt: new Date(day3.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Sáng (Đã đủ người)",
        timeStr: "08:00 - 15:00",
        hours: 7,
        currentStaff: 5,
        maxStaff: 5,
        status: "open",
        storeName: "HMK Nguyễn Trãi",
        branchId: "br-nt",
        skillTag: "Tư vấn",
        slots: [
          {
            id: "slot_e_tuvan",
            skillTagId: "sk-tuvan",
            skillTag: "Tư vấn",
            title: "Tư vấn bán hàng",
            current: 3,
            max: 3,
          },
          {
            id: "slot_e_thungan",
            skillTagId: "sk-thungan",
            skillTag: "Thu ngân",
            title: "Thu ngân",
            current: 2,
            max: 2,
          },
        ],
      });

      // Case F: HMK Nguyễn Trãi — Slots matching user skills are FULL (Tư vấn 2/2 full, Kỹ thuật 0/1 not possessed)
      shifts.push({
        id: "reg_case_f_skill_slots_full",
        instanceCode: "CA00000406",
        instanceName: null,
        globalShiftId: "gs_1500_2200",
        date: day4,
        statusUpdatedAt: new Date(day4.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Chiều (Hết slot Tư vấn)",
        timeStr: "15:00 - 22:00",
        hours: 7,
        currentStaff: 2,
        maxStaff: 3,
        status: "open",
        storeName: "HMK Nguyễn Trãi",
        branchId: "br-nt",
        skillTag: "Tư vấn",
        slots: [
          {
            id: "slot_f_tuvan",
            skillTagId: "sk-tuvan",
            skillTag: "Tư vấn",
            title: "Tư vấn bán hàng",
            current: 2,
            max: 2,
          },
          {
            id: "slot_f_mailap",
            skillTagId: "sk-mailap",
            skillTag: "Kỹ thuật mài lắp",
            title: "Kỹ thuật mài lắp",
            current: 0,
            max: 1,
          },
        ],
      });

      // Case G: HMK Nguyễn Trãi — WRONG SKILL (User only has Tư vấn & Thu ngân)
      shifts.push({
        id: "reg_case_g_wrong_skill",
        instanceCode: "CA00000407",
        instanceName: "Ca phòng đo thị lực tối",
        globalShiftId: "gs_1800_2300_optom",
        date: day5,
        statusUpdatedAt: new Date(day5.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Tối (Khúc xạ viên)",
        timeStr: "18:00 - 23:00",
        hours: 5,
        currentStaff: 0,
        maxStaff: 2,
        status: "open",
        storeName: "HMK Nguyễn Trãi",
        branchId: "br-nt",
        skillTag: "Khám khúc xạ",
        slots: [
          {
            id: "slot_g_khucxa",
            skillTagId: "sk-khucxa",
            skillTag: "Khám khúc xạ",
            title: "Kỹ thuật viên khúc xạ",
            current: 0,
            max: 2,
          },
        ],
      });

      // Case H: HMK Nguyễn Trãi — PENDING registration (allows test of "Hủy đăng ký")
      shifts.push({
        id: "reg_case_h_pending",
        instanceCode: "CA00000408",
        instanceName: null,
        globalShiftId: "gs_0800_1500",
        date: day5,
        statusUpdatedAt: new Date(day5.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Sáng (Đang chờ duyệt)",
        timeStr: "08:00 - 15:00",
        hours: 7,
        currentStaff: 2,
        maxStaff: 4,
        status: "pending",
        storeName: "HMK Nguyễn Trãi",
        branchId: "br-nt",
        skillTag: "Tư vấn",
        requestedSkillTagId: "Tư vấn",
        slots: [
          {
            id: "slot_h_tuvan",
            skillTagId: "sk-tuvan",
            skillTag: "Tư vấn",
            title: "Tư vấn bán hàng",
            current: 2,
            max: 4,
          },
        ],
      });

      // Case I: HMK Nguyễn Trãi — Weekend Overtime (Ca Tăng ca cuối tuần)
      shifts.push({
        id: "reg_case_i_overtime",
        instanceCode: "CA00000409",
        instanceName: "Ca cao điểm cuối tuần NT",
        globalShiftId: "gs_1700_2100_ot",
        date: day5,
        statusUpdatedAt: new Date(day5.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Tăng ca cuối tuần (OT)",
        timeStr: "17:00 - 21:00",
        hours: 4,
        currentStaff: 1,
        maxStaff: 2,
        status: "open",
        storeName: "HMK Nguyễn Trãi",
        branchId: "br-nt",
        skillTag: "Thu ngân",
        slots: [
          {
            id: "slot_i_thungan",
            skillTagId: "sk-thungan",
            skillTag: "Thu ngân",
            title: "Thu ngân ca cao điểm",
            current: 1,
            max: 2,
          },
        ],
      });

      // Case J: HMK Nguyễn Trãi — Full Shift without slots (Ca đã đầy không chia slot)
      shifts.push({
        id: "reg_case_j_no_slots_full",
        instanceCode: "CA00000410",
        instanceName: null,
        globalShiftId: "gs_1500_2200",
        date: day6,
        statusUpdatedAt: new Date(day6.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Chiều (Đã đủ định biên)",
        timeStr: "15:00 - 22:00",
        hours: 7,
        currentStaff: 3,
        maxStaff: 3,
        status: "open",
        storeName: "HMK Nguyễn Trãi",
        branchId: "br-nt",
        skillTag: "Tư vấn",
      });

      // Case K: HMK Nguyễn Trãi — Split Shift (Ca Gãy giờ ăn trưa)
      shifts.push({
        id: "reg_case_k_split_shift",
        instanceCode: "CA00000411",
        instanceName: null,
        globalShiftId: "gs_1000_1400_lunch",
        date: day6,
        statusUpdatedAt: new Date(day6.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Gãy (Trưa cao điểm)",
        timeStr: "10:00 - 14:00",
        hours: 4,
        currentStaff: 0,
        maxStaff: 2,
        status: "open",
        storeName: "HMK Nguyễn Trãi",
        branchId: "br-nt",
        skillTag: "Tư vấn",
        slots: [
          {
            id: "slot_k_tuvan",
            skillTagId: "sk-tuvan",
            skillTag: "Tư vấn",
            title: "Tư vấn bán hàng",
            current: 0,
            max: 2,
          },
        ],
      });

      // Case L: HMK Cầu Giấy — Support shift (Ca Hỗ trợ chi nhánh)
      shifts.push({
        id: "reg_case_l_support_cg",
        instanceCode: "CA00000412",
        instanceName: "Ca hỗ trợ chi nhánh Cầu Giấy",
        globalShiftId: "gs_1700_2300_sup",
        date: day6,
        statusUpdatedAt: new Date(day6.getTime() - 24 * 3600 * 1000),
        shiftName: "Ca Tối (Hỗ trợ chi nhánh Cầu Giấy)",
        timeStr: "17:00 - 23:00",
        hours: 6,
        currentStaff: 1,
        maxStaff: 2,
        status: "open",
        isSupportShift: true,
        storeName: "HMK Cầu Giấy",
        branchId: "br-cg",
        skillTag: "Thu ngân",
        slots: [
          {
            id: "slot_l_thungan",
            skillTagId: "sk-thungan",
            skillTag: "Thu ngân",
            title: "Thu ngân hỗ trợ",
            current: 1,
            max: 2,
          },
        ],
      });
    }

    if (weekOffset !== 1) {
      for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
      const date = new Date(monday);
      date.setDate(date.getDate() + dayOffset);

      // Add 2 shifts per day for variety
      const types = [
        { name: "Ca Sáng", time: "08:00 - 15:00", hours: 7, tag: "Tư vấn", tagId: "sk-tuvan", globalShiftId: "gs_0800_1500" },
        { name: "Ca Chiều", time: "15:00 - 22:00", hours: 7, tag: "Thu ngân", tagId: "sk-thungan", globalShiftId: "gs_1500_2200" },
      ];

      types.forEach((type, i) => {
        const isPast = date < new Date();
        const shiftStatus: ShiftStatus = isPast ? "approved" : "open";
        const rosterStatus: ShiftRosterStatus = isPast
          ? "PUBLISHED"
          : weekOffset === 1
          ? "OPEN_FOR_REGISTRATION"
          : weekOffset === 0
          ? "PUBLISHED"
          : "OPEN_FOR_REGISTRATION";
        const weekCodeTag = weekOffset < 0 ? "P1" : weekOffset === 0 ? "C0" : `F${weekOffset}`;
        const seqNum = (Math.abs(weekOffset) + 1) * 100 + dayOffset * 10 + (i + 1);
        
        shifts.push({
          id: `${statusPrefix}_${weekOffset}_${dayOffset}_${i}`,
          instanceCode: `CA-${weekCodeTag}-${String(seqNum).padStart(4, "0")}`,
          instanceName: null,
          globalShiftId: type.globalShiftId,
          date,
          statusUpdatedAt: new Date(date.getTime() - 24 * 3600 * 1000),
          shiftName: type.name,
          timeStr: type.time,
          hours: type.hours,
          currentStaff: isPast ? 4 : 1,
          maxStaff: 5,
          status: shiftStatus,
          rosterStatus,
          storeName: i % 2 === 0 ? "HMK Nguyễn Trãi" : "HMK Cầu Giấy",
          branchId: i % 2 === 0 ? "br-nt" : "br-cg",
          skillTag: type.tag,
          assignedSkillTagId: isPast ? type.tag : undefined,
          slots: [
            {
              id: `${statusPrefix}_${weekOffset}_${dayOffset}_${i}_1`,
              skillTagId: "sk-tuvan",
              skillTag: "Tư vấn",
              title: "Tư vấn bán hàng",
              current: isPast ? 3 : 1,
              max: 3,
            },
            {
              id: `${statusPrefix}_${weekOffset}_${dayOffset}_${i}_2`,
              skillTagId: "sk-thungan",
              skillTag: "Thu ngân",
              title: "Thu ngân",
              current: isPast ? 1 : 0,
              max: 2,
            },
          ],
        });
      });
    }
    }
  };

  // Generate for 4 weeks: Previous, Current, Next, Future
  addShiftsForWeek(-1, "past");
  addShiftsForWeek(0, "current");
  addShiftsForWeek(1, "next");
  addShiftsForWeek(2, "future");

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);

  const nextWeekDay = new Date(today);
  nextWeekDay.setDate(today.getDate() + 7);

  const finalShifts = shifts.filter(
    (s) =>
      s.date.getTime() !== today.getTime() &&
      s.date.getTime() !== tomorrow.getTime() &&
      s.date.getTime() !== nextWeekDay.getTime()
  );

  finalShifts.push({
    id: `case_approved_today`,
    instanceCode: "CA00000222",
    instanceName: "Ca sáng vận hành Nguyễn Trãi", // TC09: All 6 fields populated
    globalShiftId: "gs_0800_1500",
    date: today,
    createdBy: "Phan Hải Đăng (CHT)",
    createdAt: new Date(today.getTime() - 3 * 24 * 3600 * 1000 + 8 * 3600 * 1000),
    statusUpdatedAt: new Date(today.getTime() - 24 * 3600 * 1000 + 9 * 3600 * 1000),
    shiftName: "Ca Sáng",
    timeStr: "08:00 - 15:00",
    hours: 7,
    currentStaff: 4,
    maxStaff: 5,
    status: "approved",
    allowSwap: false,
    storeName: "HMK Nguyễn Trãi",
    branchId: "br-nt",
    skillTag: "Tư vấn",
    assignedSkillTagId: "Tư vấn",
  });

  // 1.5-hour Midday Shift (11:30 - 13:00 -> 1 giờ 30 phút, §8.3 non-rounded duration + TC13 long BAQC code)
  finalShifts.push({
    id: `case_midday_90m_today`,
    instanceCode: "BAQC-LVR54J2-4571111",
    instanceName: "[BA_QC_TEST] LVR54J2 4571111",
    globalShiftId: "gs_1130_1300",
    date: today,
    createdBy: "Phan Hải Đăng (CHT)",
    createdAt: new Date(today.getTime() - 2 * 24 * 3600 * 1000 + 9 * 3600 * 1000),
    statusUpdatedAt: new Date(today.getTime() - 24 * 3600 * 1000 + 10 * 3600 * 1000),
    shiftName: "Ca Giữa Trưa",
    timeStr: "11:30 - 13:00",
    hours: 1.5,
    currentStaff: 2,
    maxStaff: 2,
    status: "approved",
    allowSwap: false,
    storeName: "HMK Nguyễn Trãi",
    branchId: "br-nt",
    skillTag: "Tư vấn",
    assignedSkillTagId: "Tư vấn",
  });

  // Dedicated Shift for testing Shift Swap UI anytime
  finalShifts.push({
    id: `case_swap_test_today`,
    instanceCode: "CA00000223",
    instanceName: null, // TC11: Global Shift has name, Shift Instance has NO name
    globalShiftId: "gs_1500_2200",
    date: today,
    createdBy: "Phan Hải Đăng (CHT)",
    createdAt: new Date(today.getTime() - 3 * 24 * 3600 * 1000 + 8 * 3600 * 1000),
    statusUpdatedAt: new Date(today.getTime() - 24 * 3600 * 1000 + 9 * 3600 * 1000),
    shiftName: "Ca Chiều (Được phép đổi ca)",
    timeStr: "15:00 - 22:00",
    hours: 7,
    currentStaff: 3,
    maxStaff: 5,
    status: "approved",
    allowSwap: true,
    storeName: "HMK Nguyễn Trãi",
    branchId: "br-nt",
    skillTag: "Tư vấn",
    assignedSkillTagId: "Tư vấn",
  });

  // Normal assignment at HMK Cầu Giấy as Thu ngân (TC10: Global Shift WITHOUT name, Shift Instance WITH name)
  finalShifts.push({
    id: `case_approved_cg_today`,
    instanceCode: "CA00000224",
    instanceName: "Ca tối quầy thu ngân Cầu Giấy",
    globalShiftId: "gs_1800_2200_noname",
    date: today,
    createdBy: "Lê Hoàng Yến (QL Khu Vực)",
    createdAt: new Date(today.getTime() - 4 * 24 * 3600 * 1000 + 10 * 3600 * 1000),
    statusUpdatedAt: new Date(today.getTime() - 24 * 3600 * 1000 + 14 * 3600 * 1000),
    shiftName: "Ca Tối",
    timeStr: "18:00 - 22:00",
    hours: 4,
    currentStaff: 2,
    maxStaff: 3,
    status: "approved",
    allowSwap: false,
    storeName: "HMK Cầu Giấy",
    branchId: "br-cg",
    skillTag: "Thu ngân",
    assignedSkillTagId: "Thu ngân",
  });

  // Temporary Support assignment at HMK Thủ Đức (linked cleanly to morning home shift)
  finalShifts.push({
    id: `case_support_td_today`,
    instanceCode: "CA00000225",
    instanceName: "Ca hỗ trợ liên chi nhánh Thủ Đức",
    globalShiftId: "gs_1700_2300_sup",
    date: today,
    createdBy: "Phan Hải Đăng (CHT)",
    createdAt: new Date(today.getTime() - 2 * 24 * 3600 * 1000 + 11 * 3600 * 1000),
    statusUpdatedAt: new Date(today.getTime() - 24 * 3600 * 1000 + 15 * 3600 * 1000),
    shiftName: "Ca Tối (Hỗ trợ)",
    timeStr: "17:00 - 23:00",
    hours: 6,
    currentStaff: 1,
    maxStaff: 2,
    status: "approved",
    isSupportShift: true,
    linkedSourceShiftId: "case_approved_today",
    allowSwap: true,
    storeName: "HMK Thủ Đức",
    branchId: "br-td",
    skillTag: "Thu ngân",
    assignedSkillTagId: "Thu ngân",
  });

  // Adhoc / Overtime Shift for testing Attendance & QC verification (TC14: No Global Shift relationship -> "Không áp dụng")
  finalShifts.push({
    id: `adhoc_today_demo`,
    instanceCode: "CA-ADHOC-20261220-01",
    instanceName: "Ca bổ sung tăng viện cuối tuần",
    globalShiftId: null,
    hasGlobalShiftRelationship: false,
    date: today,
    createdBy: "Phan Hải Đăng (CHT)",
    createdAt: new Date(today.getTime() - 14 * 3600 * 1000),
    statusUpdatedAt: new Date(today.getTime() - 12 * 3600 * 1000),
    shiftName: "Ca Đột xuất (Tăng ca QC)",
    timeStr: "13:00 - 17:00",
    hours: 4,
    currentStaff: 1,
    maxStaff: 2,
    status: "approved",
    isAdhoc: true,
    adhocReason: "Tăng viện đột xuất cuối tuần - Chờ QC hậu kiểm",
    storeName: "HMK Nguyễn Trãi",
    branchId: "br-nt",
    skillTag: "Tư vấn",
    assignedSkillTagId: "Tư vấn",
  });

  // Return Shift after buddy store support (TC12: Neither Global Shift Name nor Instance Name exists)
  finalShifts.push({
    id: `case_return_today`,
    instanceCode: "CA00000226",
    instanceName: null,
    globalShiftId: "gs_1900_2200_ret",
    date: today,
    createdBy: "Hệ thống (Auto-schedule)",
    createdAt: new Date(today.getTime() - 2 * 24 * 3600 * 1000),
    statusUpdatedAt: new Date(today.getTime() - 12 * 3600 * 1000),
    shiftName: "Ca Tối (Quay lại Store A)",
    timeStr: "19:00 - 22:00",
    hours: 3,
    currentStaff: 1,
    maxStaff: 2,
    status: "approved",
    isReturnShift: true,
    linkedSourceShiftId: "case_support_td_today",
    storeName: "HMK Nguyễn Trãi",
    branchId: "br-nt",
    skillTag: "Tư vấn",
    assignedSkillTagId: "Tư vấn",
  });

  // Canonical CR QA Demo Shifts (6 Canonical test cases)
  finalShifts.push(...getCrDemoShifts(nextWeekDay));

  finalShifts.push({
    id: `case_cancelled_today`,
    instanceCode: "CA00000227",
    instanceName: null,
    globalShiftId: "gs_legacy_inactive_0800_1500",
    identitySnapshot: {
      instanceCode: "CA00000227",
      instanceName: null,
      globalShiftId: "gs_1700_2300_sup",
      globalShiftCode: "GS-1700-0600",
      globalShiftName: "Ca điều phối tối 6 giờ",
      shiftGroupId: "SG-OPS-SUP",
      shiftGroupCode: "OPS-SUP",
      shiftGroupName: "Khối điều phối hỗ trợ",
      hasGlobalShiftRelationship: true,
    },
    date: today,
    createdBy: "Nguyễn Trần Đăng Quang (Bạn)",
    createdAt: new Date(today.getTime() - 3 * 24 * 3600 * 1000),
    statusUpdatedAt: new Date(today.getTime() - 24 * 3600 * 1000),
    shiftName: "Ca Tối",
    timeStr: "17:00 - 23:00",
    hours: 6,
    currentStaff: 3,
    maxStaff: 5,
    status: "cancelled",
    cancelReason: "Nhân viên huỷ đăng ký",
    storeName: "HMK Nguyễn Trãi",
    branchId: "br-nt",
    skillTag: "Thu ngân",
  });

  finalShifts.push({
    id: `case_handshake_today`,
    instanceCode: "CA00000228",
    instanceName: "Điều động kẹp ca A → B → A",
    globalShiftId: "gs_0800_1800_dispatch",
    date: today,
    createdBy: "Lê Hoàng Yến (QL Khu Vực)",
    createdAt: new Date(today.getTime() - 3 * 24 * 3600 * 1000),
    statusUpdatedAt: new Date(today.getTime() - 24 * 3600 * 1000),
    shiftName: "Điều động Kẹp Ca (A → B → A)",
    timeStr: "08:00 - 18:00",
    hours: 10,
    currentStaff: 1,
    maxStaff: 1,
    status: "approved",
    storeName: "HMK Nguyễn Trãi",
    branchId: "br-nt",
    skillTag: "Tư vấn",
    assignedSkillTagId: "Tư vấn",
    isBuddyStore: true,
    requireHandshake: true,
    isSandwichHandshake: true,
    sandwichDetails: {
      originalStore: "HMK Nguyễn Trãi (Store A)",
      supportStore: "HMK Cầu Giấy (Store B)",
      returnStore: "HMK Nguyễn Trãi (Store A)",
      originalHours: "08:00 - 11:00",
      supportHours: "11:00 - 15:00",
      returnHours: "15:00 - 18:00",
      status: "pending",
    },
  });

  finalShifts.push({
    id: `case_swap_tomorrow`,
    instanceCode: "CA00000229",
    instanceName: null,
    globalShiftId: "gs_0000_0800_night",
    date: tomorrow,
    createdBy: "Phan Hải Đăng (CHT)",
    createdAt: new Date(tomorrow.getTime() - 3 * 24 * 3600 * 1000),
    statusUpdatedAt: new Date(tomorrow.getTime() - 24 * 3600 * 1000),
    shiftName: "Ca Xuyên Đêm",
    timeStr: "00:00 - 08:00",
    hours: 8,
    currentStaff: 2,
    maxStaff: 2,
    status: "approved",
    storeName: "HMK Nguyễn Trãi",
    branchId: "br-nt",
    skillTag: "Tư vấn",
    assignedSkillTagId: "Tư vấn",
    isPendingSwap: true,
  });

  finalShifts.push({
    id: `case_approved_next_week`,
    instanceCode: "CA00000230",
    instanceName: null,
    globalShiftId: "gs_0800_1500",
    date: nextWeekDay,
    createdBy: "Phan Hải Đăng (CHT)",
    createdAt: new Date(nextWeekDay.getTime() - 3 * 24 * 3600 * 1000),
    statusUpdatedAt: new Date(nextWeekDay.getTime() - 24 * 3600 * 1000),
    shiftName: "Ca Sáng",
    timeStr: "08:00 - 15:00",
    hours: 7,
    currentStaff: 5,
    maxStaff: 5,
    status: "approved",
    allowSwap: true,
    storeName: "HMK Nguyễn Trãi",
    skillTag: "Tư vấn",
  });

  finalShifts.push({
    id: `case_swap_test_next_week`,
    instanceCode: "CA00000231",
    instanceName: "Ca chiều Cầu Giấy tuần tới",
    globalShiftId: "gs_1500_2200",
    date: nextWeekDay,
    createdBy: "Lê Hoàng Yến (QL Khu Vực)",
    createdAt: new Date(nextWeekDay.getTime() - 3 * 24 * 3600 * 1000),
    statusUpdatedAt: new Date(nextWeekDay.getTime() - 24 * 3600 * 1000),
    shiftName: "Ca Chiều (Cho phép đổi ca)",
    timeStr: "15:00 - 22:00",
    hours: 7,
    currentStaff: 2,
    maxStaff: 4,
    status: "approved",
    allowSwap: true,
    storeName: "HMK Cầu Giấy",
    branchId: "br-cg",
    skillTag: "Thu ngân",
    assignedSkillTagId: "Thu ngân",
  });

  return finalShifts;
};

// Generate mock leave requests
const generateLeaveRequests = (): LeaveRequest[] => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);

  const lastWeek = new Date(today);
  lastWeek.setDate(today.getDate() - 7);

  const nextWeek = new Date(today);
  nextWeek.setDate(today.getDate() + 7);

  const twoWeeksAgo = new Date(today);
  twoWeeksAgo.setDate(today.getDate() - 14);

  return [
    {
      id: "LR-001",
      employeeId: "u1",
      type: "ANNUAL_LEAVE",
      fromDate: tomorrow,
      toDate: tomorrow,
      period: "Cả ngày",
      reason: "Việc gia đình",
      status: "PENDING",
      submittedAt: new Date(today.getTime() - 1000 * 60 * 60 * 2), // 2 hours ago
      branch: "HMK Nguyễn Trãi",
      affectedShifts: 1,
      affectedShiftMinutes: 480,
      requestedLeaveDays: 1.0,
      officialDebitedDays: 0,
      reservationId: "RES-001",
      reservedDays: 1.0,
      balanceBefore: 6.0,
      availableBalanceAfterReservation: 5.0,
      affectedShiftsList: [
        {
          shiftId: "s-tomorrow-1",
          instanceCode: "CA00000501",
          instanceName: null,
          globalShiftId: "gs_0800_1600_std8",
          date: tomorrow.toISOString().split("T")[0],
          shiftName: "Ca Sáng",
          timeStr: "08:00 - 16:00",
          storeName: "HMK Nguyễn Trãi",
          hours: 8,
          scheduledDurationMinutes: 480,
        },
      ],
    },
    {
      id: "LR-002",
      employeeId: "u1",
      type: "ANNUAL_LEAVE",
      fromDate: lastWeek,
      toDate: lastWeek,
      period: "Cả ngày",
      reason: "Nghỉ phép cá nhân năm",
      status: "APPROVED",
      submittedAt: new Date(lastWeek.getTime() - 1000 * 60 * 60 * 24 * 2),
      approvedAt: new Date(lastWeek.getTime() - 1000 * 60 * 60 * 24),
      branch: "HMK Nguyễn Trãi",
      managerNote: "Đã duyệt đơn nghỉ phép năm",
      affectedShifts: 2,
      affectedShiftMinutes: 840,
      requestedLeaveDays: 2.0,
      officialDebitedDays: 2.0,
      reservedDays: 0,
      affectedShiftsList: [
        {
          shiftId: "s-lw-1",
          instanceCode: "CA00000502",
          instanceName: "Ca sáng thứ Hai tuần trước",
          globalShiftId: "gs_0800_1500",
          date: lastWeek.toISOString().split("T")[0],
          shiftName: "Ca Sáng",
          timeStr: "08:00 - 15:00",
          storeName: "HMK Nguyễn Trãi",
          hours: 7,
          scheduledDurationMinutes: 420,
        },
        {
          shiftId: "s-lw-2",
          instanceCode: "CA00000503",
          instanceName: null,
          globalShiftId: "gs_1500_2200",
          date: lastWeek.toISOString().split("T")[0],
          shiftName: "Ca Tối",
          timeStr: "15:00 - 22:00",
          storeName: "HMK Nguyễn Trãi",
          hours: 7,
          scheduledDurationMinutes: 420,
        },
      ],
    },
    {
      id: "LR-003",
      employeeId: "u1",
      type: "UNPAID_LEAVE",
      fromDate: nextWeek,
      toDate: nextWeek,
      period: "Cả ngày",
      reason: "Việc cá nhân gia đình",
      status: "REJECTED",
      submittedAt: new Date(today.getTime() - 1000 * 60 * 60 * 24 * 2),
      rejectedAt: new Date(today.getTime() - 1000 * 60 * 60 * 24),
      branch: "HMK Nguyễn Trãi",
      managerNote: "Cửa hàng đang thiếu nhân sự trong ca này",
      rejectionReason: "Cửa hàng đang thiếu nhân sự trong ca này",
      affectedShifts: 1,
      affectedShiftMinutes: 480,
      requestedLeaveDays: 1.0,
      officialDebitedDays: 0,
      affectedShiftsList: [
        {
          shiftId: "s-nw-1",
          instanceCode: "CA00000504",
          instanceName: null,
          globalShiftId: "gs_0800_1600_std8",
          date: nextWeek.toISOString().split("T")[0],
          shiftName: "Ca Sáng",
          timeStr: "08:00 - 16:00",
          storeName: "HMK Nguyễn Trãi",
          hours: 8,
          scheduledDurationMinutes: 480,
        },
      ],
    },
    {
      id: "LR-004",
      employeeId: "u1",
      type: "ANNUAL_LEAVE",
      fromDate: twoWeeksAgo,
      toDate: twoWeeksAgo,
      period: "Cả ngày",
      reason: "Việc riêng gia đình",
      status: "CANCELLED",
      submittedAt: new Date(twoWeeksAgo.getTime() - 1000 * 60 * 60 * 24 * 3),
      cancelledAt: new Date(twoWeeksAgo.getTime() - 1000 * 60 * 60 * 24 * 2),
      branch: "HMK Nguyễn Trãi",
      affectedShifts: 1,
      affectedShiftMinutes: 480,
      requestedLeaveDays: 1.0,
      officialDebitedDays: 0,
      reservedDays: 1.0,
      affectedShiftsList: [
        {
          shiftId: "s-twa-1",
          instanceCode: "CA00000505",
          instanceName: null,
          globalShiftId: "gs_legacy_inactive_0800_1500",
          identitySnapshot: {
            instanceCode: "CA00000505",
            instanceName: null,
            globalShiftId: "gs_legacy_inactive_0800_1500",
            globalShiftCode: "GS-0800-0800-V1",
            globalShiftName: "Ca hành chính chuẩn cũ",
            shiftGroupId: "SG-LEGACY-2025",
            shiftGroupCode: "RETAIL-V1",
            shiftGroupName: "Khối bán lẻ tiêu chuẩn (Cũ)",
            hasGlobalShiftRelationship: true,
          },
          date: twoWeeksAgo.toISOString().split("T")[0],
          shiftName: "Ca Sáng",
          timeStr: "08:00 - 16:00",
          storeName: "HMK Nguyễn Trãi",
          hours: 8,
          scheduledDurationMinutes: 480,
        },
      ],
    },
    {
      id: "LR-005",
      employeeId: "u1",
      type: "ANNUAL_LEAVE",
      fromDate: new Date(today.getTime() + 1000 * 60 * 60 * 24 * 10),
      toDate: new Date(today.getTime() + 1000 * 60 * 60 * 24 * 10),
      period: "Cả ngày",
      reason: "Đăng ký nghỉ ngày tổng kiểm kê",
      status: "AUTO_REJECTED",
      submittedAt: new Date(today.getTime() - 1000 * 60 * 60 * 24 * 5),
      rejectedAt: new Date(today.getTime() - 1000 * 60 * 60 * 24 * 4),
      branch: "HMK Nguyễn Trãi",
      systemReason: "Tự động từ chối do trùng thời gian khóa đăng ký nghỉ phép cửa hàng",
      affectedShifts: 1,
      affectedShiftMinutes: 480,
      requestedLeaveDays: 1.0,
      officialDebitedDays: 0,
      reservedDays: 1.0,
      affectedShiftsList: [
        {
          shiftId: "s-ar-1",
          instanceCode: "CA00000506",
          instanceName: "Ca kiểm kê định kỳ NT",
          globalShiftId: "gs_0800_1600_std8",
          date: new Date(today.getTime() + 1000 * 60 * 60 * 24 * 10).toISOString().split("T")[0],
          shiftName: "Ca Sáng",
          timeStr: "08:00 - 16:00",
          storeName: "HMK Nguyễn Trãi",
          hours: 8,
          scheduledDurationMinutes: 480,
        },
      ],
    },
  ];
};

const mockBriefingsData: ShiftBriefing[] = [
  {
    id: "briefing-001",
    title: "Mục tiêu ca sáng",
    storeName: "HMK Nguyễn Trãi",
    shiftName: "Ca Sáng",
    shiftTime: "08:00 - 15:00",
    senderName: "Nguyễn Minh Anh",
    senderRole: "CHT",
    isUrgent: true,
    isRead: false,
    isAcknowledged: false,
    sentAt: new Date(new Date().getTime() - 1000 * 60 * 30),
    effectiveDate: new Date(),
    message: "Hôm nay tập trung kiểm tra trưng bày quầy kính mát, nhắc khách chương trình ưu đãi và báo ngay cho CHT nếu thiếu hàng.",
    goals: [
      "Kiểm tra trưng bày quầy kính mát",
      "Nhắc khách chương trình ưu đãi",
      "Báo CHT nếu thiếu hàng"
    ]
  },
  {
    id: "briefing-002",
    title: "Nhắc kiểm tồn cuối ca",
    storeName: "HMK Cầu Giấy",
    shiftName: "Ca Tối",
    shiftTime: "17:00 - 23:00",
    senderName: "Trần Quốc Bảo",
    senderRole: "CHT",
    isUrgent: false,
    isRead: true,
    isAcknowledged: true,
    sentAt: new Date(new Date().getTime() - 1000 * 60 * 60 * 24),
    effectiveDate: new Date(new Date().getTime() - 1000 * 60 * 60 * 24),
    acknowledgedAt: new Date(new Date().getTime() - 1000 * 60 * 60 * 23),
    message: "Các bạn ca tối nhớ kiểm tồn trước khi đóng cửa nhé."
  },
  {
    id: "briefing-003",
    title: "Lưu ý vệ sinh khu vực thử kính",
    storeName: "HMK Nguyễn Trãi",
    shiftName: "Ca Gãy",
    shiftTime: "10:00 - 14:00",
    senderName: "Lê Thanh Hà",
    senderRole: "CHT",
    isUrgent: false,
    isRead: false,
    isAcknowledged: false,
    sentAt: new Date(new Date().getTime() - 1000 * 60 * 60 * 2),
    effectiveDate: new Date(),
    message: "Khu vực thử kính đang hơi bụi, các bạn đầu ca nhớ lau qua một lượt nhé."
  }
];

const AppContext = createContext<AppContextType | undefined>(undefined);

export function AppProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(mockUser);
  const [hasCheckedIn, setHasCheckedIn] = useState(false);
  const [hasAcknowledgedBriefing, setHasAcknowledgedBriefing] = useState(false);

  const [availableShifts, setAvailableShifts] =
    useState<Shift[]>(generateShifts());
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>(generateLeaveRequests());
  const [leaveCancelRequests, setLeaveCancelRequests] = useState<LeaveCancelRequest[]>([]);
  const [shiftRegistrationCancelRequests, setShiftRegistrationCancelRequests] = useState<ShiftRegistrationCancelRequest[]>(() => getCanonicalCrCancellationRequests());
  const [isShiftCancelQaFocusMode, setIsShiftCancelQaFocusMode] = useState<boolean>(true);
  const [attendanceTickets, setAttendanceTickets] = useState<AttendanceTicket[]>([
    {
      id: "TK-MB-301",
      employeeId: "u1",
      type: "missing_both",
      date: new Date(2026, 7, 2), // 02/08/2026
      reason: "Không có dữ liệu Check-in & Check-out trong ca làm việc.",
      useAnnualLeaveIntent: false,
      relatedShift: {
        id: "s-mb-301",
        instanceCode: "CA00000601",
        instanceName: "Ca sáng Nguyễn Trãi (02/08)",
        globalShiftId: "gs_0800_1500",
        shiftName: "Ca Sáng",
        timeStr: "08:00 - 15:00",
        storeName: "HMK Nguyễn Trãi",
        hours: 7,
      },
      submittedAt: new Date(2026, 7, 2, 15, 30),
      status: "PENDING",
      resolutionPath: null,
      linkedLeaveRequestId: null,
      isPeriodLocked: false,
    },
    {
      id: "TK-TV-401",
      employeeId: "u1",
      type: "forgot_in",
      backendTicketTypeCode: "TIME_VIOLATION",
      deviationCode: "LATE_IN",
      date: new Date(2026, 7, 4),
      reason: "Ca Sáng ghi nhận đi muộn 22 phút và về sớm 25 phút cần giải trình.",
      useAnnualLeaveIntent: false,
      relatedShift: {
        id: "s-tv-401",
        instanceCode: "CA00000602",
        instanceName: null,
        globalShiftId: "gs_0800_1500",
        shiftName: "Ca Sáng",
        timeStr: "08:00 - 15:00",
        storeName: "HMK Nguyễn Trãi",
        hours: 7,
      },
      rawAttendanceFacts: {
        rawActualInTime: "08:22",
        rawActualOutTime: "14:35",
        rawInStatus: "RECORDED",
        rawOutStatus: "RECORDED",
        closeSource: "EMPLOYEE_PUNCH",
      },
      ticketItems: [
        {
          itemId: "ITEM-TV-401-LATE",
          ticketId: "TK-TV-401",
          idempotencyKey: "idem-tv-401-late",
          itemType: "LATE_IN",
          itemTitle: "Đi muộn (22 phút)",
          deviationContext: {
            deviationType: "LATE_IN",
            actualDeviationMinutes: 22,
            thresholdMinutes: 10,
            isThresholdResolved: true,
          },
          submissionMode: "REASON_ONLY",
          submissionState: "NOT_SUBMITTED",
          reason: "",
          attachments: [],
          isImmutable: false,
        },
        {
          itemId: "ITEM-TV-401-EARLY",
          ticketId: "TK-TV-401",
          idempotencyKey: "idem-tv-401-early",
          itemType: "EARLY_OUT",
          itemTitle: "Về sớm (25 phút)",
          deviationContext: {
            deviationType: "EARLY_OUT",
            actualDeviationMinutes: 25,
            thresholdMinutes: 10,
            isThresholdResolved: true,
          },
          submissionMode: "REASON_ONLY",
          submissionState: "NOT_SUBMITTED",
          reason: "",
          attachments: [],
          isImmutable: false,
        },
      ],
      submittedAt: new Date(2026, 7, 4, 15, 10),
      status: "PENDING",
      resolutionPath: null,
      linkedLeaveRequestId: null,
      isPeriodLocked: false,
    },
    {
      id: "TK-TV-402",
      employeeId: "u1",
      type: "forgot_out",
      backendTicketTypeCode: "LATE_OUT",
      deviationCode: "LATE_OUT",
      date: new Date(2026, 7, 5),
      reason: "Ra ca trễ 48 phút sau giờ kết thúc ca chiều (xét tăng ca theo quy định).",
      useAnnualLeaveIntent: false,
      relatedShift: {
        id: "s-tv-402",
        instanceCode: "CA00000603",
        instanceName: null,
        globalShiftId: "gs_1500_2200",
        shiftName: "Ca Chiều",
        timeStr: "15:00 - 22:00",
        storeName: "HMK Nguyễn Trãi",
        hours: 7,
      },
      rawAttendanceFacts: {
        rawActualInTime: "14:57",
        rawActualOutTime: "22:48",
        rawInStatus: "RECORDED",
        rawOutStatus: "RECORDED",
        closeSource: "EMPLOYEE_PUNCH",
      },
      deviationContext: {
        deviationType: "LATE_OUT",
        actualDeviationMinutes: 48,
        thresholdMinutes: 15,
        eligibleOtMinutes: 33,
        isThresholdResolved: true,
        otApprovalPolicy: "ALL_OR_NONE",
      },
      submittedAt: new Date(2026, 7, 5, 22, 55),
      status: "PENDING",
      resolutionPath: null,
      linkedLeaveRequestId: null,
      isPeriodLocked: false,
    },
    {
      id: "TK-ADHOC-501",
      employeeId: "u1",
      type: "missing_checkout",
      backendTicketTypeCode: "ADHOC_ATTENDANCE",
      deviationCode: "ADHOC_ATTENDANCE",
      isAdhocTicket: true,
      date: new Date(2026, 7, 6),
      reason: "Phiếu đăng ký ca bổ sung phát sinh đi muộn và thiếu giờ ra ca do chuyển sang ca chuẩn tiếp theo.",
      useAnnualLeaveIntent: false,
      relatedShift: {
        id: "adhoc_today_demo",
        instanceCode: "CA-ADHOC-20261220-01",
        instanceName: "Ca bổ sung tăng viện cuối tuần",
        globalShiftId: null,
        hasGlobalShiftRelationship: false,
        isAdhoc: true,
        shiftName: "Đăng ký ca bổ sung (Tăng ca QC)",
        timeStr: "13:00 - 15:00",
        storeName: "HMK Nguyễn Trãi",
        hours: 2,
      },
      rawAttendanceFacts: {
        rawActualInTime: "13:12",
        rawActualOutTime: null,
        rawInStatus: "RECORDED",
        rawOutStatus: "MISSING",
        systemClosedAt: "15:00",
        closeSource: "STANDARD_SHIFT_OVERLAP",
        overlapClosedByShiftId: "shift_standard_afternoon",
        isOperationalNonPenaltyClosure: true,
      },
      ticketItems: [
        {
          itemId: "ITEM-ADHOC-501-LATE",
          ticketId: "TK-ADHOC-501",
          idempotencyKey: "idem-adhoc-501-late",
          itemType: "LATE_IN",
          itemTitle: "Đi muộn ca bổ sung (12 phút)",
          deviationContext: {
            deviationType: "LATE_IN",
            actualDeviationMinutes: 12,
            thresholdMinutes: 10,
            isThresholdResolved: true,
          },
          submissionMode: "REASON_ONLY",
          submissionState: "NOT_SUBMITTED",
          reason: "",
          attachments: [],
          isImmutable: false,
        },
        {
          itemId: "ITEM-ADHOC-501-MISS-OUT",
          ticketId: "TK-ADHOC-501",
          idempotencyKey: "idem-adhoc-501-miss-out",
          itemType: "EMBEDDED_MISSING_OUT",
          itemTitle: "Thiếu giờ ra ca (trong ca bổ sung)",
          isEmbeddedMissingOut: true,
          systemClosureNote:
            "Hệ thống đã đóng vận hành ca bổ sung lúc 15:00 do đến giờ ca chuẩn tiếp theo. Mốc 15:00 không phải giờ ra ca thực tế, không tự tính lỗi quên ra ca và không tự chấm công vào ca chuẩn.",
          submissionMode: "REASON_ONLY",
          submissionState: "NOT_SUBMITTED",
          reason: "",
          attachments: [],
          isImmutable: false,
        },
      ],
      submittedAt: new Date(2026, 7, 6, 15, 5),
      status: "PENDING",
      resolutionPath: null,
      linkedLeaveRequestId: null,
      isPeriodLocked: false,
    },
    {
      id: "TK-SEC-601",
      employeeId: "u1",
      type: "security_violation",
      date: new Date(),
      reason: "Lỗi xác thực Wi-Fi khi chấm công vào ca tại HMK Nguyễn Trãi.",
      useAnnualLeaveIntent: false,
      relatedShift: {
        id: "case_approved_today",
        instanceCode: "CA00000222",
        instanceName: "Ca sáng vận hành Nguyễn Trãi",
        globalShiftId: "gs_0800_1500",
        shiftName: "Ca Sáng",
        timeStr: "08:00 - 15:00",
        storeName: "HMK Nguyễn Trãi",
        hours: 7,
      },
      rawAttendanceFacts: {
        rawActualInTime: null,
        rawActualOutTime: null,
        rawInStatus: "MISSING",
        rawOutStatus: "MISSING",
      },
      submittedAt: new Date(),
      status: "PENDING",
      violationType: "WIFI",
      actionType: "CHECK_IN",
      resolutionPath: null,
      linkedLeaveRequestId: null,
      isPeriodLocked: false,
    },
  ]);
  const attendanceTicketsRef = useRef<AttendanceTicket[]>(attendanceTickets);
  attendanceTicketsRef.current = attendanceTickets;
  const inFlightSubmitTargetsRef = useRef<Set<string>>(new Set());
  const draftCleanupStatusByTicketRef = useRef<
    Map<string, "CLEANED" | "SKIPPED" | "FAILED">
  >(new Map());

  const [leavePolicy] = useState<LeavePolicy>(defaultLeavePolicy);
  const [leaveBalance, setLeaveBalance] = useState<LeaveBalance>(initialLeaveBalance);
  const [leaveReservations, setLeaveReservations] = useState<LeaveReservation[]>(initialLeaveReservations);
  const [briefings, setBriefings] = useState<ShiftBriefing[]>(mockBriefingsData);
  const maxHoursPerWeek = 60;

  // QA Notification Contextual Navigation Harness State
  const [qaNotificationScenario, setQaNotificationScenario] = useState<QaScenario | null>(null);
  const [qaDiagnosticResult, setQaDiagnosticResult] = useState<QaDiagnosticResult | null>(null);

  const [attendanceSessions, setAttendanceSessions] = useState<ShiftAttendanceSession[]>(() => {
    const today = new Date();
    const t1 = new Date(today);
    t1.setHours(7, 58, 12, 0);
    const t2 = new Date(today);
    t2.setHours(15, 2, 45, 0);

    const t3 = new Date(today);
    t3.setHours(13, 0, 0, 0);
    const t4 = new Date(today);
    t4.setHours(17, 0, 0, 0);

    return [
      {
        id: "sess_morning_completed",
        shiftId: "case_approved_today",
        employeeId: "u1",
        shiftName: "Ca Sáng (08:00 - 15:00)",
        storeName: "HMK Nguyễn Trãi",
        branchId: "br-nt",
        timeStr: "08:00 - 15:00",
        hours: 7,
        date: new Date(today),
        checkInTime: t1,
        checkOutTime: t2,
        closeSource: "EMPLOYEE_PUNCH",
        payableResolutionState: "RESOLVED",
        payableProvenance: "MOCK_SEEDED_HISTORICAL",
        finalPayableMinutes: 420,
        payableIsAuthoritative: false,
        status: "completed",
        statusBadge: "Đã hoàn tất",
      },
      {
        id: "sess_adhoc_pending",
        shiftId: "adhoc_today_demo",
        employeeId: "u1",
        shiftName: "Ca Đột xuất (Tăng ca QC)",
        storeName: "HMK Nguyễn Trãi",
        branchId: "br-nt",
        timeStr: "13:00 - 17:00",
        hours: 4,
        date: new Date(today),
        checkInTime: t3,
        checkOutTime: t4,
        closeSource: "EMPLOYEE_PUNCH",
        payableResolutionState: "PENDING_REGULARIZATION",
        finalPayableMinutes: null,
        payableIsAuthoritative: false,
        status: "pending_qc",
        statusBadge: "Chờ QC duyệt",
        isAdhoc: true,
        note: "Tăng viện đột xuất cuối tuần - Chờ QC hậu kiểm",
      },
    ];
  });

  const syncTicketToMockRegistry = (ticket: AttendanceTicket) => {
    if (!attendanceEvidenceApi.isMockMode) return;
    attendanceEvidenceApi.upsertMockTicket({
      ticketId: ticket.id,
      ticketType: ticket.type,
      employeeId: ticket.employeeId,
      status: ticket.status,
      isPeriodLocked: Boolean(ticket.isPeriodLocked),
      shiftId: ticket.relatedShift?.id,
      actionType: ticket.actionType,
      violationType: ticket.violationType,
      rawAttendanceFacts: ticket.rawAttendanceFacts,
      explanationItem: ticket.explanationItem ?? null,
      ticketItems: ticket.ticketItems ?? null,
      travelEligibility: ticket.travelEligibility ?? null,
      decisionReadback: ticket.decisionReadback ?? null,
      resolutionPath: ticket.resolutionPath ?? null,
    });
  };

  useEffect(() => {
    if (!attendanceEvidenceApi.isMockMode) return;
    attendanceTickets.forEach((t) => syncTicketToMockRegistry(t));
  }, [attendanceTickets]);

  useEffect(() => {
    if (!attendanceEvidenceApi.isMockMode) return;
    const empId = user?.id || "u1";
    attendanceSessions.forEach((s) => {
      if (isValidCommittedAttendanceStatus(s.status)) {
        attendanceEvidenceApi.seedCommittedAttendanceSession(s, empId, "HISTORICAL_COMMITTED");
      }
    });
  }, [attendanceSessions, user?.id]);

  const getActiveAttendance = (_employeeId?: string): ShiftAttendanceSession | null => {
    return (
      attendanceSessions.find(
        (s) =>
          !s.checkOutTime &&
          !s.systemClosedAt &&
          (s.status === "working" ||
            s.status === "pending_qc" ||
            s.status === "IN_PROGRESS")
      ) || null
    );
  };

  const activeAttendance = useMemo(() => {
    return getActiveAttendance();
  }, [attendanceSessions]);

  const recordCheckIn = (
    shift: Shift,
    isAdhoc?: boolean,
    options?: { isApprovedTransition?: boolean }
  ): CheckInResult => {
    const active = getActiveAttendance();

    // CASE 2: Same shift reopen / resume -> Idempotent! (B08 & V5-B05: NO new punch, NO new committed session, NO auto-cancel, NO Travel modal)
    if (active && active.shiftId === shift.id) {
      if (attendanceEvidenceApi.isMockMode) {
        attendanceEvidenceApi.registerCommittedAttendancePunch({
          outcome: "SAME_SHIFT_RESUMED",
          session: active,
          employeeId: user?.id || "u1",
        });
      }
      return {
        success: true,
        status: 200,
        commitOutcome: "SAME_SHIFT_RESUMED",
        resumed: true,
        session: active,
        message: "Tiếp tục ca làm việc hiện tại",
      };
    }

    // CASE 3: Another shift is already IN_PROGRESS and NOT an approved transition (B02/B04/B08: ZERO side effects)
    if (active && active.shiftId !== shift.id && !options?.isApprovedTransition) {
      return {
        success: false,
        status: 409,
        commitOutcome: "CHECK_IN_CONFLICT",
        errorCode: "ACTIVE_ATTENDANCE_EXISTS",
        message: `Bạn đang chấm công ${active.shiftName} (${active.timeStr}) tại ${active.storeName}. Vui lòng hoàn tất ca hiện tại trước khi vào ca khác.`,
        activeContext: {
          activeAttendanceId: active.id,
          activeShiftId: active.shiftId,
          activeShiftName: active.shiftName,
          activeBranch: active.storeName,
          actualCheckInTime: active.checkInTime,
        },
      };
    }

    // CASE 1: No active attendance (or approved transition where previous is closed) -> NEW_PUNCH_COMMITTED
    const isAdhocShift = Boolean(
      isAdhoc ||
      shift.isAdhoc ||
      shift.id.startsWith("adhoc_") ||
      shift.shiftName.toLowerCase().includes("đột xuất")
    );

    const newSession: ShiftAttendanceSession = {
      id: `sess_${shift.id}_${Date.now()}`,
      shiftId: shift.id,
      employeeId: user?.id || "u1",
      shiftName: shift.shiftName,
      storeName: shift.storeName,
      branchId: shift.branchId,
      dispatchGroupId: shift.dispatchGroupId,
      timeStr: shift.timeStr,
      hours: shift.hours,
      date: new Date(),
      checkInTime: new Date(),
      status: isAdhocShift ? "pending_qc" : "working",
      statusBadge: isAdhocShift ? "Chờ QC duyệt" : "Đang làm việc",
      isAdhoc: isAdhocShift,
      isSupportShift: Boolean(shift.isSupportShift),
      isReturnShift: Boolean(shift.isReturnShift),
      note: isAdhocShift ? "Chấm công đột xuất - Chờ QC duyệt" : undefined,
    };

    setAttendanceSessions((prev) => {
      const existingIdx = prev.findIndex((s) => s.shiftId === shift.id);
      if (existingIdx >= 0) {
        const next = [...prev];
        next[existingIdx] = newSession;
        return next;
      }
      return [newSession, ...prev];
    });

    // B02/B08: Auto-cancel active PENDING missing_check_in ONLY on NEW_PUNCH_COMMITTED
    const cancelledIds: string[] = [];
    setAttendanceTickets((prev) =>
      prev.map((t) => {
        if (
          t.type === "missing_check_in" &&
          t.status === "PENDING" &&
          (t.relatedShift?.id === shift.id || !t.relatedShift)
        ) {
          cancelledIds.push(t.id);
          return {
            ...t,
            status: "CANCELLED",
            systemReason: "Hệ thống tự động hủy do nhân viên đã Check-in thành công sau đó",
          };
        }
        return t;
      })
    );

    // V5-B05: Register committed punch strictly on NEW_PUNCH_COMMITTED before returning
    if (attendanceEvidenceApi.isMockMode) {
      attendanceEvidenceApi.registerCommittedAttendancePunch({
        outcome: "NEW_PUNCH_COMMITTED",
        session: newSession,
        employeeId: user?.id || "u1",
      });
    }

    return {
      success: true,
      status: 200,
      commitOutcome: "NEW_PUNCH_COMMITTED",
      resumed: false,
      session: newSession,
      autoCancelledTicketIds: cancelledIds,
      message: "Check-in thành công",
    };
  };

  const recordCheckOut = (shiftId: string, note?: string) => {
    setAttendanceSessions((prev) => {
      const existingIdx = prev.findIndex((s) => s.shiftId === shiftId);
      if (existingIdx >= 0) {
        const next = [...prev];
        const current = next[existingIdx];
        // B07 & OB-10: Employee punch records Raw Actual Check-Out ONLY.
        // Payable hours remain PENDING_REGULARIZATION (null) until authoritative Backend/Manager resolution!
        next[existingIdx] = {
          ...current,
          checkOutTime: new Date(),
          closeSource: "EMPLOYEE_PUNCH",
          payableResolutionState: "PENDING_REGULARIZATION",
          finalPayableMinutes: null,
          payableIsAuthoritative: false,
          status: "completed",
          statusBadge: "Đã hoàn tất",
          note: note || current.note,
        };
        return next;
      }
      return prev;
    });
  };

  // B11 / OB-10 / G02 Case B: Auto-checkout threshold closes session operationally
  // WITHOUT fabricating Raw Actual Out and WITHOUT converting payable hours to Final Zero or unapproved sess.hours.
  const simulateAutoCheckout = (shiftId?: string) => {
    const active = getActiveAttendance();
    const targetSession = shiftId
      ? attendanceSessions.find((s) => s.shiftId === shiftId && !s.checkOutTime && !s.systemClosedAt) || active
      : active;
    if (!targetSession) return;

    const now = new Date();
    setAttendanceSessions((prev) =>
      prev.map((s) =>
        s.id === targetSession.id
          ? {
              ...s,
              checkOutTime: undefined,
              systemClosedAt: now,
              closeSource: "AUTO_CHECKOUT_THRESHOLD",
              payableResolutionState: "PENDING_REGULARIZATION",
              finalPayableMinutes: null,
              payableIsAuthoritative: false,
              status: "completed",
              statusBadge: "Tự đóng ca (Chờ xử lý)",
              note: "Hệ thống tự đóng ca do quá ngưỡng — Chờ xử lý công",
            }
          : s
      )
    );

    // Preserve Missing Checkout workflow (G02 Case B): ensure PENDING missing_checkout ticket exists
    const empId = user?.id || "u1";
    const alreadyExists = attendanceTickets.some(
      (t) =>
        (t.type === "missing_checkout" || t.type === "forgot_out") &&
        t.status === "PENDING" &&
        t.relatedShift?.id === targetSession.shiftId
    );
    if (!alreadyExists) {
      const checkInHHmm = targetSession.checkInTime
        ? format(
            targetSession.checkInTime instanceof Date
              ? targetSession.checkInTime
              : new Date(targetSession.checkInTime),
            "HH:mm"
          )
        : null;
      const missingOutTicket: AttendanceTicket = {
        id: `TK-MOUT-${Date.now().toString().slice(-4)}`,
        employeeId: empId,
        type: "missing_checkout",
        date: targetSession.date instanceof Date ? targetSession.date : new Date(),
        reason: "Hệ thống tự đóng ca do quá ngưỡng — chưa ghi nhận Check-out thực tế.",
        useAnnualLeaveIntent: false,
        relatedShift: (() => {
          const matchedShift = availableShifts.find((s) => s.id === targetSession.shiftId);
          return {
            id: targetSession.shiftId,
            shiftName: targetSession.shiftName,
            timeStr: targetSession.timeStr,
            storeName: targetSession.storeName,
            hours: targetSession.hours,
            isSupportShift: targetSession.isSupportShift,
            isReturnShift: targetSession.isReturnShift,
            isAdhoc: Boolean(targetSession.isAdhoc || matchedShift?.isAdhoc),
            instanceCode: matchedShift?.instanceCode ?? null,
            instanceName: matchedShift?.instanceName ?? null,
            globalShiftId: matchedShift?.globalShiftId ?? null,
            hasGlobalShiftRelationship: matchedShift?.hasGlobalShiftRelationship,
            identitySnapshot: matchedShift ? createHistoricalIdentitySnapshot(matchedShift) : null,
          };
        })(),
        rawAttendanceFacts: {
          rawActualInTime: checkInHHmm,
          rawActualOutTime: null,
          rawInStatus: checkInHHmm ? "RECORDED" : "MISSING",
          rawOutStatus: "MISSING",
          systemClosedAt: format(now, "HH:mm"),
          closeSource: "AUTO_CHECKOUT_THRESHOLD",
        },
        submittedAt: now,
        status: "PENDING",
        systemReason: "Hệ thống tự đóng ca do quá ngưỡng. Vui lòng gửi giải trình hoặc bằng chứng ngoại lệ để Quản lý xét công.",
        permissions: {
          canUploadEvidence: true,
          canSubmitExplanation: true,
          canSubmitTravelClaim: false,
          canRouteToBackdatedLeave: false,
          canCancelTicket: false,
        },
      };
      syncTicketToMockRegistry(missingOutTicket);
      setAttendanceTickets((prev) => [missingOutTicket, ...prev]);
    }
  };

  // G02 Case C: Operational closure of Ad-hoc A when scheduled Standard Shift B reaches start time.
  // NO Missing Checkout created, NO FORGOT_CHECKOUT penalty, NO auto Check-in Standard Shift B!
  const closeAdhocOnStandardShiftOverlap = (
    adhocShiftId: string,
    standardShiftId: string
  ): { success: boolean; closedSession?: ShiftAttendanceSession; message: string } => {
    const target = attendanceSessions.find(
      (s) => s.shiftId === adhocShiftId && !s.checkOutTime && !s.systemClosedAt
    );
    if (!target) {
      return {
        success: false,
        message: "Không tìm thấy ca đột xuất đang hoạt động để đóng theo lịch giao ca.",
      };
    }

    const now = new Date();
    const closedSession: ShiftAttendanceSession = {
      ...target,
      checkOutTime: undefined,
      systemClosedAt: now,
      closeSource: "STANDARD_SHIFT_OVERLAP",
      overlapClosedByShiftId: standardShiftId,
      payableResolutionState: "PENDING_REGULARIZATION",
      finalPayableMinutes: null,
      payableIsAuthoritative: false,
      status: "completed",
      statusBadge: "Đã đóng vận hành (Đến giờ ca lịch)",
      note: target.note || "Hệ thống đóng vận hành ca đột xuất khi tới giờ bắt đầu ca theo lịch (không phạt quên check-out)",
    };

    setAttendanceSessions((prev) =>
      prev.map((s) => (s.id === target.id ? closedSession : s))
    );

    // G02 Case C: Explicitly NO Missing Checkout ticket and NO auto Check-in of Standard Shift B.
    return {
      success: true,
      closedSession,
      message: "Ca đột xuất đã đóng vận hành khi đến giờ ca theo lịch. Vui lòng chủ động Check-in ca tiếp theo.",
    };
  };

  const executeAdhocToStandardTransition = (
    standardShift: Shift,
    preValidateSecurity: () => boolean
  ): { success: boolean; message: string; errorCode?: string } => {
    const active = getActiveAttendance();
    if (!active) {
      return { success: false, message: "Không tìm thấy ca đột xuất đang hoạt động." };
    }

    // 1. Pre-validate security of target standard shift
    const isSecurityPassed = preValidateSecurity();
    if (!isSecurityPassed) {
      return {
        success: false,
        errorCode: "SECURITY_VALIDATION_FAILED",
        message: "Không thể chuyển ca do điều kiện bảo mật của ca mới chưa hợp lệ (GPS/Wi-Fi). Ca đột xuất được giữ nguyên.",
      };
    }

    // 2. G02 Case D: Close Ad-hoc A with AUTHORIZED_SHIFT_TRANSITION provenance
    // B07: Do NOT promote local hours as RESOLVED payable minutes; keep PENDING_REGULARIZATION until backend resolves.
    const now = new Date();
    setAttendanceSessions((prev) => {
      return prev.map((s) => {
        if (s.id === active.id || s.shiftId === active.shiftId) {
          return {
            ...s,
            checkOutTime: undefined,
            systemClosedAt: now,
            closeSource: "AUTHORIZED_SHIFT_TRANSITION",
            payableResolutionState: "PENDING_REGULARIZATION",
            finalPayableMinutes: null,
            payableIsAuthoritative: false,
            status: "completed",
            statusBadge: "Đã hoàn tất (Chuyển ca)",
          };
        }
        return s;
      });
    });

    // 3. Start Standard Shift B as sole IN_PROGRESS
    const newSession: ShiftAttendanceSession = {
      id: `sess_${standardShift.id}_${Date.now()}`,
      shiftId: standardShift.id,
      employeeId: user?.id || "u1",
      shiftName: standardShift.shiftName,
      storeName: standardShift.storeName,
      branchId: standardShift.branchId,
      dispatchGroupId: standardShift.dispatchGroupId,
      timeStr: standardShift.timeStr,
      hours: standardShift.hours,
      date: new Date(),
      checkInTime: now,
      status: "working",
      statusBadge: "Đang làm việc",
      isSupportShift: Boolean(standardShift.isSupportShift),
      isReturnShift: Boolean(standardShift.isReturnShift),
    };

    setAttendanceSessions((prev) => [newSession, ...prev]);

    return {
      success: true,
      message: `Đã kết thúc ca đột xuất và chuyển sang ${standardShift.shiftName} (${standardShift.timeStr}) thành công!`,
    };
  };

  // OB-10 (QA-OB10-04): Apply authoritative Backend/Manager payable resolution without mutating Raw Actual Out
  const applyBackendPayableResolution = (
    shiftId: string,
    resolution: {
      finalPayableMinutes: number;
      payableResolutionState?: PayableResolutionState;
      note?: string;
    }
  ) => {
    setAttendanceSessions((prev) =>
      prev.map((s) =>
        s.shiftId === shiftId
          ? {
              ...s,
              payableResolutionState: resolution.payableResolutionState ?? "RESOLVED",
              finalPayableMinutes: resolution.finalPayableMinutes,
              payableIsAuthoritative: true,
              statusBadge: "Đã chốt công",
              note: resolution.note || s.note,
            }
          : s
      )
    );
  };

  const registeredHours = availableShifts
    .filter((s) => s.status === "pending" || s.status === "approved")
    .reduce((acc, curr) => acc + curr.hours, 0);

  const login = (_email: string, _pass: string) => {
    setTimeout(() => setUser(mockUser), 500);
  };

  // Selective logout cleanup of offline drafts (NEVER calls localStorage.clear() / sessionStorage.clear())
  const logout = () => {
    if (user?.id) {
      void offlineDraftStore.cleanupEmployeeDraftsOnLogout(user.id);
    }
    setUser(null);
  };

  const toggleAnnualLeaveEligibility = () => {
    setUser(prev => prev ? { ...prev, annualLeaveEligible: !prev.annualLeaveEligible } : null);
  };

  // --- Leave Request Methods ---
  const submitLeaveRequest = (req: Partial<LeaveRequest>, affectedShiftsCount: number = 0) => {
    const newReq: LeaveRequest = {
      id: `LR-${Date.now().toString().slice(-4)}`,
      employeeId: user?.id || "u1",
      type: req.type || "ANNUAL_LEAVE",
      fromDate: req.fromDate || new Date(),
      toDate: req.toDate || new Date(),
      reason: req.reason || "",
      status: "PENDING",
      submittedAt: new Date(),
      branch: req.branch || user?.department || "HMK Nguyễn Trãi",
      affectedShifts: affectedShiftsCount,
      affectedShiftMinutes: req.affectedShiftMinutes || 0,
      requestedLeaveDays: req.requestedLeaveDays !== undefined ? req.requestedLeaveDays : 0,
      officialDebitedDays: req.officialDebitedDays || 0,
      affectedShiftsList: req.affectedShiftsList || [],
      period: req.period || "Cả ngày",
      attachment: req.attachment,
    };

    // If Annual Leave, create active reservation and deduct available balance
    if (newReq.type === "ANNUAL_LEAVE") {
      const daysToReserve = newReq.requestedLeaveDays || 0;
      const resId = `RES-${Date.now().toString().slice(-4)}`;
      newReq.reservationId = resId;
      newReq.reservedDays = daysToReserve;
      newReq.balanceBefore = leaveBalance.currentBalance;
      newReq.availableBalanceAfterReservation = leaveBalance.available - daysToReserve;

      const newReservation: LeaveReservation = {
        id: resId,
        leaveRequestId: newReq.id,
        reservedDays: daysToReserve,
        status: "ACTIVE",
        createdAt: new Date(),
      };

      setLeaveReservations(prev => [newReservation, ...prev]);
      setLeaveBalance(prev => {
        const newReserved = prev.reserved + daysToReserve;
        return {
          ...prev,
          reserved: newReserved,
          available: prev.currentBalance - newReserved,
        };
      });
    }

    setLeaveRequests((prev) => [newReq, ...prev]);
  };

  const cancelPendingLeaveRequest = (id: string) => {
    const req = leaveRequests.find((r) => r.id === id);
    if (!req) return;

    if (req.requestMode === "BACKDATED_MISSING_BOTH") {
      console.warn("Đơn nghỉ phép đột xuất từ Missing Both không hỗ trợ tự hủy trong phiên bản MVP.");
      return;
    }

    if (req.status !== "PENDING" && (req.status as string) !== "Chờ duyệt") {
      console.warn("Chỉ đơn ở trạng thái PENDING mới có thể tự hủy bởi nhân viên.");
      return;
    }

    setLeaveRequests((prev) =>
      prev.map((r) =>
        r.id === id
          ? { ...r, status: "CANCELLED", cancelledAt: new Date(), cancellationSource: "EMPLOYEE_CANCEL_PENDING" }
          : r
      )
    );

    // Release reservation for ANNUAL_LEAVE
    if (req.type === "ANNUAL_LEAVE" || (req.type as string) === "Phép năm") {
      setLeaveReservations((prev) =>
        prev.map((res) =>
          (res.id === req.reservationId || res.leaveRequestId === id) && res.status === "ACTIVE"
            ? { ...res, status: "RELEASED" }
            : res
        )
      );

      const releasedDays = req.reservedDays !== undefined ? req.reservedDays : (req.requestedLeaveDays || 0);
      setLeaveBalance((prev) => {
        const newReserved = Math.max(0, prev.reserved - releasedDays);
        return {
          ...prev,
          reserved: newReserved,
          available: prev.currentBalance - newReserved,
        };
      });
    }
  };

  const cancelLeaveRequest = (id: string, isApproved?: boolean) => {
    const req = leaveRequests.find((r) => r.id === id);
    if (!req) return;

    // RULE: PENDING leave can be cancelled directly by employee (PENDING -> CANCELLED).
    // APPROVED leave CANNOT be directly cancelled here without a separate LeaveCancelRequest (handled in Web Admin flow).
    if (req.status === "APPROVED" || (req.status as string) === "Đã duyệt") {
      console.warn("Đơn phép đã duyệt không thể tự hủy trực tiếp. Phải gửi Yêu cầu hủy nghỉ phép.");
      return;
    }

    if (req.status === "PENDING" || (req.status as string) === "Chờ duyệt") {
      cancelPendingLeaveRequest(id);
    }
  };

  const getCancelRequestForLeave = (leaveRequestId: string) => {
    return leaveCancelRequests.find((cr) => cr.leaveRequestId === leaveRequestId && cr.status !== "AUTO_REJECTED");
  };

  const submitLeaveCancelRequest = (leaveRequestId: string, reason: string): { success: boolean; message: string } => {
    const origReq = leaveRequests.find((r) => r.id === leaveRequestId);
    if (!origReq) {
      return { success: false, message: "Không tìm thấy đơn nghỉ phép gốc." };
    }

    if (origReq.status !== "APPROVED" && (origReq.status as string) !== "Đã duyệt") {
      return {
        success: false,
        message: "Chỉ cho phép tạo yêu cầu hủy khi đơn nghỉ phép ban đầu ở trạng thái ĐÃ DUYỆT.",
      };
    }

    // Duplicate protection
    const existingPending = leaveCancelRequests.find(
      (cr) => cr.leaveRequestId === leaveRequestId && cr.status === "PENDING"
    );
    if (existingPending) {
      return { success: false, message: "Yêu cầu hủy đang chờ xử lý." };
    }

    const newCancelReq: LeaveCancelRequest = {
      id: `LCR-${Date.now().toString().slice(-4)}`,
      leaveRequestId,
      employeeId: user?.id || "u1",
      reason,
      submittedAt: new Date(),
      status: "PENDING",
    };

    setLeaveCancelRequests((prev) => [newCancelReq, ...prev]);

    return {
      success: true,
      message: "Đã gửi yêu cầu hủy nghỉ phép. Yêu cầu đang chờ quản lý xử lý.",
    };
  };

  /**
   * DEV/MOCK ONLY: Background server synchronization helper.
   * NOT used in Employee Mobile UI as Mobile is strictly Employee-only.
   */
  const processLeaveCancelRequest = (cancelRequestId: string, action: "APPROVE" | "REJECT", note?: string) => {
    const cancelReq = leaveCancelRequests.find((cr) => cr.id === cancelRequestId);
    if (!cancelReq) return;

    if (action === "APPROVE") {
      setLeaveCancelRequests((prev) =>
        prev.map((cr) =>
          cr.id === cancelRequestId
            ? { ...cr, status: "APPROVED", approvedAt: new Date() }
            : cr
        )
      );

      const origReq = leaveRequests.find((r) => r.id === cancelReq.leaveRequestId);
      if (origReq) {
        setLeaveRequests((prev) =>
          prev.map((r) =>
            r.id === cancelReq.leaveRequestId
              ? { ...r, status: "CANCELLED", cancelledAt: new Date(), cancellationSource: "APPROVED_CANCEL_REQUEST" }
              : r
          )
        );

        if (origReq.type === "ANNUAL_LEAVE" || (origReq.type as string) === "Phép năm") {
          const daysToRestore = origReq.requestedLeaveDays || origReq.reservedDays || 1.0;
          setLeaveBalance((prev) => ({
            ...prev,
            currentBalance: prev.currentBalance + daysToRestore,
            available: prev.currentBalance + daysToRestore - prev.reserved,
          }));
        }
      }
    } else {
      setLeaveCancelRequests((prev) =>
        prev.map((cr) =>
          cr.id === cancelRequestId
            ? { ...cr, status: "REJECTED", rejectedAt: new Date(), rejectionReason: note }
            : cr
        )
      );
    }
  };

  const hasLeaveConflict = (date: Date) => {
    const targetDate = new Date(date);
    targetDate.setHours(0, 0, 0, 0);

    return leaveRequests.some((req) => {
      const from = new Date(req.fromDate);
      from.setHours(0, 0, 0, 0);
      const to = new Date(req.toDate);
      to.setHours(0, 0, 0, 0);

      const isActiveStatus =
        req.status === "PENDING" ||
        req.status === "APPROVED" ||
        (req.status as string) === "Chờ duyệt" ||
        (req.status as string) === "Đã duyệt";

      return (
        isActiveStatus &&
        targetDate.getTime() >= from.getTime() &&
        targetDate.getTime() <= to.getTime()
      );
    });
  };

  const getLeaveRequestsByDateRange = (start: Date, end: Date) => {
    const startTime = start.getTime();
    const endTime = end.getTime();
    
    return leaveRequests.filter((req) => {
       const reqFrom = req.fromDate.getTime();
       const reqTo = req.toDate.getTime();
       return reqFrom <= endTime && reqTo >= startTime;
    });
  };
  // -----------------------------

  const handleShiftAction = (
    shiftId: string,
    action: "register" | "cancel",
    requestedSkillTagId?: string,
  ): boolean => {
    if (action === "register") {
      const targetShift = availableShifts.find((s) => s.id === shiftId);
      if (targetShift) {
        // Eligibility check 1: Multi-Branch Working Eligibility (CR-12SEP-01)
        // Check if shift is SupportShift OR storeName in employee's active working branches
        const userActiveWorkingBranches = user?.workingBranches
          ? user.workingBranches.filter((b) => b.status === "ACTIVE").map((b) => b.branchName)
          : user?.authorizedBranches || [];
        
        const isBranchEligible = targetShift.isSupportShift || userActiveWorkingBranches.includes(targetShift.storeName);
        if (!isBranchEligible) {
          console.warn(`Lỗi: Chi nhánh ${targetShift.storeName} không nằm trong danh sách chi nhánh làm việc hiệu lực của bạn!`);
          return false;
        }

        // Eligibility check 2: Multi-Skill Tag Eligibility (CR-12SEP-02)
        const userActiveSkills = user?.skillTags
          ? user.skillTags.filter((st) => st.status === "ACTIVE").map((st) => st.skillTagName)
          : user?.skills || [];

        const chosenSkill = requestedSkillTagId || targetShift.skillTag;
        const isSkillEligible = userActiveSkills.includes(chosenSkill);
        if (!isSkillEligible) {
          console.warn(`Lỗi: Kỹ năng ${chosenSkill} không nằm trong danh sách kỹ năng hiệu lực của bạn!`);
          return false;
        }

        // Check if there is a leave conflict
        if (hasLeaveConflict(targetShift.date)) {
          console.warn("Lỗi: Trùng lịch nghỉ phép.");
          return false;
        }

        // Check overlap
        const targetDateStr = targetShift.date ? new Date(targetShift.date).toDateString() : "";
        const myActiveShifts = availableShifts.filter(
          (s) =>
            (s.status === "approved" || s.status === "pending") &&
            s.date &&
            new Date(s.date).toDateString() === targetDateStr,
        );

        const parseTime = (t: string) => parseInt(t.replace(":", ""), 10);
        const [tS1, tE1] = targetShift.timeStr.split(" - ").map(parseTime);

        const hasOverlap = myActiveShifts.some((s) => {
          if (!s.timeStr.includes(" - ")) return false;
          const [sS2, sE2] = s.timeStr.split(" - ").map(parseTime);
          return tS1 < sE2 && sS2 < tE1;
        });

        if (hasOverlap) {
          console.warn("Lỗi: Ca đăng ký bị trùng lặp thời gian với ca hiện tại của bạn!");
          return false;
        }
      }
    }

    setAvailableShifts((prev) =>
      prev.map((shift) => {
        if (shift.id === shiftId) {
          if (action === "cancel") {
            return {
              ...shift,
              status: shift.currentStaff >= shift.maxStaff ? "full" : "open",
              requestedSkillTagId: undefined,
              statusUpdatedAt: new Date(),
            };
          }
          if (action === "register") {
            const finalSkill = requestedSkillTagId || shift.requestedSkillTagId || shift.skillTag;
            return {
              ...shift,
              status: "pending",
              requestedSkillTagId: finalSkill,
              assignedSkillTagId: finalSkill,
              createdBy: shift.createdBy || "Nguyễn Trần Đăng Quang (Bạn)",
              createdAt: shift.createdAt || new Date(),
              statusUpdatedAt: new Date(),
            };
          }
        }
        return shift;
      }),
    );
    return true;
  };

  const getShiftRegistrationCancelRequest = (registrationId: string) => {
    return shiftRegistrationCancelRequests.find(
      (cr) => cr.registrationId === registrationId && cr.status === "PENDING"
    );
  };

  const getShiftRegistrationCancelRequestHistory = (registrationId: string) => {
    return shiftRegistrationCancelRequests.filter(
      (cr) => cr.registrationId === registrationId
    );
  };

  const submitShiftRegistrationCancelRequest = (
    shiftId: string,
    reason: string
  ): { success: boolean; message: string; request?: ShiftRegistrationCancelRequest } => {
    const shift = availableShifts.find((s) => s.id === shiftId);
    if (!shift) {
      return { success: false, message: "Không tìm thấy thông tin ca làm việc." };
    }

    if (shift.rosterStatus !== "PENDING_APPROVAL") {
      return {
        success: false,
        message: "Chỉ được tạo yêu cầu hủy khi ca làm việc đang trong giai đoạn Chờ duyệt đội hình (PENDING_APPROVAL).",
      };
    }

    if (shift.status !== "pending") {
      return {
        success: false,
        message: "Chỉ áp dụng cho đăng ký ca đang ở trạng thái Chờ duyệt (pending).",
      };
    }

    // REQUIREMENT 9: Do NOT create a production Cancellation Request using fallback REG-${shift.id.slice(-6)}
    if (!shift.registrationId) {
      return {
        success: false,
        message: "Không xác định được mã đăng ký ca.",
      };
    }
    const registrationId = shift.registrationId;
    const currentEmployeeId = user?.id || "u1";

    if (!reason || !reason.trim()) {
      return {
        success: false,
        message: "Lý do yêu cầu hủy đăng ký là bắt buộc.",
      };
    }

    // Duplicate check: One registrationId may have at most ONE Cancellation Request with status PENDING
    const existingPending = shiftRegistrationCancelRequests.find(
      (cr) => cr.registrationId === registrationId && cr.status === "PENDING"
    );

    if (existingPending) {
      return {
        success: false,
        message: "Yêu cầu hủy đang chờ xử lý. Bạn không thể tạo thêm yêu cầu trùng lặp.",
      };
    }

    // REQUIREMENT 15: requestedSkillTagId must contain stable skill ID (e.g. "sk-tuvan")
    if (!shift.requestedSkillTagId) {
      return {
        success: false,
        message: "Không xác định được mã kỹ năng (requestedSkillTagId) của ca đăng ký.",
      };
    }

    const targetSkillTagId = shift.requestedSkillTagId;
    const matchingSlot = shift.slots?.find((slot) => slot.skillTagId === targetSkillTagId);
    if (!matchingSlot) {
      return {
        success: false,
        message: "Không tìm thấy vị trí/kỹ năng tương ứng trong ca làm việc.",
      };
    }

    const newRequest: ShiftRegistrationCancelRequest = {
      id: generateShiftCancelRequestId(),
      registrationId,
      shiftId: shift.id,
      employeeId: currentEmployeeId,
      requestedSkillTagId: targetSkillTagId,
      reason: reason.trim(),
      submittedAt: new Date(),
      status: "PENDING",
    };

    setShiftRegistrationCancelRequests((prev) => [newRequest, ...prev]);

    return {
      success: true,
      message: "Đã gửi yêu cầu hủy đăng ký. Yêu cầu đang chờ Quản lý xử lý.",
      request: newRequest,
    };
  };

  const withdrawShiftRegistrationCancelRequest = (
    requestId: string
  ): { success: boolean; message: string } => {
    const currentEmployeeId = user?.id || "u1";
    const request = shiftRegistrationCancelRequests.find((cr) => cr.id === requestId);

    if (!request) {
      return { success: false, message: "Không tìm thấy yêu cầu hủy đăng ký ca." };
    }

    if (request.employeeId !== currentEmployeeId) {
      return { success: false, message: "Bạn không có quyền thu hồi yêu cầu này." };
    }

    if (request.status === "APPROVED" || request.status === "REJECTED") {
      return { success: false, message: "Yêu cầu đã được Quản lý xử lý và không thể thu hồi." };
    }

    if (request.status === "WITHDRAWN") {
      return { success: false, message: "Yêu cầu này đã được thu hồi trước đó." };
    }

    if (request.status === "AUTO_REJECTED") {
      return { success: false, message: "Yêu cầu không còn hiệu lực và không thể thu hồi." };
    }

    if (request.status !== "PENDING") {
      return { success: false, message: "Yêu cầu không ở trạng thái Chờ xử lý để có thể thu hồi." };
    }

    // Update request status to WITHDRAWN
    setShiftRegistrationCancelRequests((prev) =>
      prev.map((cr) =>
        cr.id === requestId
          ? {
              ...cr,
              status: "WITHDRAWN" as ShiftRegistrationCancelRequestStatus,
              withdrawnAt: new Date(),
              withdrawnBy: currentEmployeeId,
            }
          : cr
      )
    );

    // CRITICAL: DO NOT change shift.status, rosterStatus, slots, currentStaff, quota!
    return {
      success: true,
      message: "Đã thu hồi yêu cầu hủy đăng ký ca.",
    };
  };

  const processShiftRegistrationCancelRequest = (
    requestId: string,
    action: "APPROVE" | "REJECT",
    note?: string
  ): { success: boolean; message: string } => {
    const cancelReq = shiftRegistrationCancelRequests.find((cr) => cr.id === requestId);
    if (!cancelReq) {
      return { success: false, message: "Không tìm thấy yêu cầu hủy đăng ký ca." };
    }

    if (cancelReq.status !== "PENDING") {
      if (cancelReq.status === "WITHDRAWN") {
        return { success: false, message: "Yêu cầu đã được Nhân viên thu hồi và không còn có thể xử lý." };
      }
      if (cancelReq.status === "APPROVED") {
        return { success: false, message: "Yêu cầu hủy đã được Quản lý duyệt trước đó." };
      }
      if (cancelReq.status === "REJECTED") {
        return { success: false, message: "Yêu cầu hủy đã bị Quản lý từ chối trước đó." };
      }
      if (cancelReq.status === "AUTO_REJECTED") {
        return { success: false, message: "Yêu cầu không còn hiệu lực vì đăng ký ca đã được xử lý hoặc ca đã được chốt." };
      }
      return { success: false, message: "Yêu cầu đã được xử lý trước đó." };
    }

    const shift = availableShifts.find((s) => s.id === cancelReq.shiftId);
    if (!shift) {
      return { success: false, message: "Không tìm thấy ca làm việc liên quan." };
    }

    // Race condition checks
    if (shift.rosterStatus === "PUBLISHED") {
      setShiftRegistrationCancelRequests((prev) =>
        prev.map((cr) =>
          cr.id === requestId
            ? {
                ...cr,
                status: "AUTO_REJECTED",
                decidedAt: new Date(),
                systemReason: "Yêu cầu không còn hiệu lực vì ca đã được chốt.",
              }
            : cr
        )
      );
      return {
        success: false,
        message: "Yêu cầu không còn hiệu lực vì ca đã được chốt (PUBLISHED).",
      };
    }

    if (shift.status === "approved" || shift.status === "assigned") {
      setShiftRegistrationCancelRequests((prev) =>
        prev.map((cr) =>
          cr.id === requestId
            ? {
                ...cr,
                status: "AUTO_REJECTED",
                decidedAt: new Date(),
                systemReason: "Yêu cầu không còn hiệu lực vì đăng ký ca đã được xử lý.",
              }
            : cr
        )
      );
      return {
        success: false,
        message: "Yêu cầu không còn hiệu lực vì đăng ký ca đã được duyệt trước đó.",
      };
    }

    if (shift.status === "rejected") {
      setShiftRegistrationCancelRequests((prev) =>
        prev.map((cr) =>
          cr.id === requestId
            ? {
                ...cr,
                status: "AUTO_REJECTED",
                decidedAt: new Date(),
                systemReason: "Đăng ký ca đã không còn hiệu lực.",
              }
            : cr
        )
      );
      return {
        success: false,
        message: "Đăng ký ca đã không còn hiệu lực (Đã bị từ chối trước đó).",
      };
    }

    if (action === "APPROVE") {
      // 1. Request status becomes APPROVED
      setShiftRegistrationCancelRequests((prev) =>
        prev.map((cr) =>
          cr.id === requestId
            ? {
                ...cr,
                status: "APPROVED",
                decidedAt: new Date(),
                decidedBy: "Nguyễn Minh Anh (CHT)",
                managerNote: note || "Quản lý đã duyệt yêu cầu hủy đăng ký.",
              }
            : cr
        )
      );

      // 2. Shift registration status becomes 'rejected'
      // 3. Release slot quota IF registrationCountsTowardQuota !== false AND exact requested Skill slot exists
      setAvailableShifts((prev) =>
        prev.map((s) => {
          if (s.id === cancelReq.shiftId) {
            const countsTowardQuota = s.registrationCountsTowardQuota !== false;
            let updatedSlots = s.slots;
            let updatedCurrentStaff = s.currentStaff;

            if (countsTowardQuota && s.slots && s.slots.length > 0) {
              const targetSkillId = cancelReq.requestedSkillTagId;
              const exactSlotIndex = s.slots.findIndex(
                (slot) => slot.skillTagId === targetSkillId
              );

              if (exactSlotIndex !== -1) {
                updatedSlots = s.slots.map((slot, idx) => {
                  if (idx === exactSlotIndex) {
                    return {
                      ...slot,
                      current: Math.max(0, slot.current - 1),
                    };
                  }
                  return slot;
                });
                updatedCurrentStaff = Math.max(0, (s.currentStaff || 1) - 1);
              }
            }

            return {
              ...s,
              status: "rejected" as ShiftStatus,
              currentStaff: updatedCurrentStaff,
              slots: updatedSlots,
              statusUpdatedAt: new Date(),
              cancelReason: "Yêu cầu hủy đăng ký được duyệt",
            };
          }
          return s;
        })
      );

      return {
        success: true,
        message: "Yêu cầu hủy đăng ký đã được duyệt. Đăng ký ca đã bị hủy và suất kỹ năng đã được hoàn trả.",
      };
    } else {
      // REJECT: Request status becomes REJECTED, Registration remains pending, NO slot change
      setShiftRegistrationCancelRequests((prev) =>
        prev.map((cr) =>
          cr.id === requestId
            ? {
                ...cr,
                status: "REJECTED",
                decidedAt: new Date(),
                decidedBy: "Nguyễn Minh Anh (CHT)",
                managerNote: note || "Cửa hàng không đủ nhân sự thay thế trong ca này.",
              }
            : cr
        )
      );

      return {
        success: true,
        message: "Yêu cầu hủy đã bị từ chối. Đăng ký ca vẫn được giữ nguyên.",
      };
    }
  };

  const simulateRegistrationApproval = (shiftId: string): { success: boolean; message: string } => {
    const shift = availableShifts.find((s) => s.id === shiftId);
    if (!shift) return { success: false, message: "Không tìm thấy ca." };

    if (shift.status === "rejected") {
      return { success: false, message: "Đăng ký đã bị từ chối/hủy, không thể duyệt." };
    }

    setAvailableShifts((prev) =>
      prev.map((s) =>
        s.id === shiftId
          ? {
              ...s,
              status: "approved" as ShiftStatus,
              assignedSkillTagId: s.requestedSkillTagId || s.skillTag,
              statusUpdatedAt: new Date(),
            }
          : s
      )
    );

    // Any pending cancel request becomes AUTO_REJECTED
    const regId = shift.registrationId;
    if (regId) {
      setShiftRegistrationCancelRequests((prev) =>
        prev.map((cr) =>
          cr.registrationId === regId && cr.status === "PENDING"
            ? {
                ...cr,
                status: "AUTO_REJECTED",
                decidedAt: new Date(),
                systemReason: "Yêu cầu không còn hiệu lực vì đăng ký ca đã được xử lý.",
              }
            : cr
        )
      );
    }

    return { success: true, message: "Đã duyệt đăng ký ca thành công!" };
  };

  const simulateShiftPublish = (shiftId: string): { success: boolean; message: string } => {
    const shift = availableShifts.find((s) => s.id === shiftId);
    if (!shift) return { success: false, message: "Không tìm thấy ca." };

    setAvailableShifts((prev) =>
      prev.map((s) =>
        s.id === shiftId
          ? {
              ...s,
              rosterStatus: "PUBLISHED" as ShiftRosterStatus,
              statusUpdatedAt: new Date(),
            }
          : s
      )
    );

    const regId = shift.registrationId;
    if (regId) {
      setShiftRegistrationCancelRequests((prev) =>
        prev.map((cr) =>
          cr.registrationId === regId && cr.status === "PENDING"
            ? {
                ...cr,
                status: "AUTO_REJECTED",
                decidedAt: new Date(),
                systemReason: "Yêu cầu không còn hiệu lực vì ca đã được chốt.",
              }
            : cr
        )
      );
    }

    return { success: true, message: "Đã chốt đội hình ca (PUBLISHED)!" };
  };

  const [shiftCancelQaDiagnostic, setShiftCancelQaDiagnostic] = useState<ShiftCancelQaDiagnostic | null>(null);

  const resetShiftCancelQa = () => {
    const canonicalShifts = getCrDemoShifts();
    setAvailableShifts((prev) => {
      const crMap = new Map(canonicalShifts.map((s) => [s.id, s]));
      const updated = prev.map((s) => (crMap.has(s.id) ? crMap.get(s.id)! : s));
      for (const crShift of canonicalShifts) {
        if (!updated.some((s) => s.id === crShift.id)) {
          updated.push(crShift);
        }
      }
      return updated;
    });

    const canonicalRequests = getCanonicalCrCancellationRequests();
    setShiftRegistrationCancelRequests((prev) => {
      const canonicalIds = new Set(canonicalRequests.map((r) => r.id));
      const nonCrOld = prev.filter(
        (r) => !canonicalIds.has(r.id) && !CR_DEMO_SHIFT_IDS.includes(r.shiftId)
      );
      return [...canonicalRequests, ...nonCrOld];
    });

    setIsShiftCancelQaFocusMode(true);
    setShiftCancelQaDiagnostic(null);
  };

  const applyShiftCancelQaScenario = (
    scenarioId: ShiftCancelQaScenarioId
  ): ShiftCancelQaDiagnostic => {
    const {
      shifts: nextCrShifts,
      cancellationRequests: nextCrRequests,
      diagnostic,
    } = buildShiftCancelQaScenarioState(scenarioId);

    // ONE canonical merge/set for Shift QA data
    setAvailableShifts((prev) => {
      const crMap = new Map(nextCrShifts.map((s) => [s.id, s]));
      const updated = prev.map((s) => (crMap.has(s.id) ? crMap.get(s.id)! : s));
      for (const crShift of nextCrShifts) {
        if (!updated.some((s) => s.id === crShift.id)) {
          updated.push(crShift);
        }
      }
      return updated;
    });

    // ONE canonical merge/set for Cancellation Request QA data
    setShiftRegistrationCancelRequests((prev) => {
      const nextIds = new Set(nextCrRequests.map((r) => r.id));
      const nonCrOld = prev.filter(
        (r) => !nextIds.has(r.id) && !CR_DEMO_SHIFT_IDS.includes(r.shiftId)
      );
      return [...nextCrRequests, ...nonCrOld];
    });

    // ONE diagnostic update
    setShiftCancelQaDiagnostic(diagnostic);
    return diagnostic;
  };

  const acknowledgeDispatch = (shiftId: string) => {
    setAvailableShifts((prev) =>
      prev.map((shift) => {
        if (shift.id === shiftId) {
          return { ...shift, requireHandshake: false };
        }
        return shift;
      }),
    );
  };

  const addAdhocShift = (storeName: string, skill: string, reason: string) => {
    const shiftStart = new Date();
    // Default maximum duration logic or similar
    const shiftEnd = new Date(shiftStart.getTime() + 8 * 60 * 60 * 1000); // 8 hours max

    const adhocSeq = Date.now().toString().slice(-6);
    const newShift: Shift = {
      id: `adhoc_${Date.now()}`,
      instanceCode: `CA-ADHOC-${adhocSeq}`,
      instanceName: null,
      globalShiftId: null,
      hasGlobalShiftRelationship: false,
      date: shiftStart,
      statusUpdatedAt: new Date(),
      shiftName: "Ca Đột Xuất",
      timeStr: `${shiftStart.getHours().toString().padStart(2, "0")}:${shiftStart.getMinutes().toString().padStart(2, "0")} - ${shiftEnd.getHours().toString().padStart(2, "0")}:${shiftEnd.getMinutes().toString().padStart(2, "0")}`,
      hours: 8,
      currentStaff: 1,
      maxStaff: 1,
      status: "approved", // adhoc is basically self-approved for check-in
      storeName: storeName,
      skillTag: skill,
      isAdhoc: true,
      adhocReason: reason,
    };

    console.info("Bạn đang tạo 1 ca đột xuất. Record này sẽ được gán cờ Flagged_Exception chờ Quản lý duyệt.");

    setAvailableShifts((prev) => [...prev, newShift]);
    return newShift;
  };

  const submitAttendanceTicket = (
    ticket: Omit<AttendanceTicket, "id" | "employeeId" | "submittedAt" | "status">
  ): AttendanceTicket => {
    const newTicket: AttendanceTicket = {
      ...ticket,
      id: `TK-ATT-${Date.now().toString().slice(-4)}`,
      employeeId: user?.id || "u1",
      submittedAt: new Date(),
      status: "PENDING",
    };

    syncTicketToMockRegistry(newTicket);
    setAttendanceTickets((prev) => [newTicket, ...prev]);
    return newTicket;
  };

  const cancelPendingAttendanceTicket = (id: string) => {
    setAttendanceTickets((prev) =>
      prev.map((t) =>
        t.id === id && t.status === "PENDING"
          ? { ...t, status: "CANCELLED", outcomeType: null }
          : t
      )
    );
  };

  const submitSecurityTicket = (data: {
    shift: Shift;
    action: AttendanceActionType;
    violationType: SecurityViolationType;
    reason: string;
  }): AttendanceTicket => {
    const empId = user?.id || "u1";
    // B06: Active-only duplicate detection (t.status === "PENDING" ONLY; never match terminal APPROVED/REJECTED/CANCELLED)
    const existing = attendanceTickets.find(
      (t) =>
        t.type === "security_violation" &&
        t.employeeId === empId &&
        t.relatedShift?.id === data.shift.id &&
        t.actionType === data.action &&
        t.violationType === data.violationType &&
        t.status === "PENDING"
    );

    if (existing) {
      // B06/D03: Never overwrite an immutable submitted explanation
      if (existing.explanationItem?.isImmutable || existing.explanationItem?.submissionState === "SUBMITTED") {
        return existing;
      }
      setAttendanceTickets((prev) =>
        prev.map((t) => (t.id === existing.id ? { ...t, reason: data.reason } : t))
      );
      return { ...existing, reason: data.reason };
    }

    const shiftDisplayName = data.shift.isReturnShift
      ? `Ca quay lại — ${data.shift.storeName}`
      : data.shift.isSupportShift
      ? `Ca Hỗ Trợ — ${data.shift.storeName}`
      : data.shift.shiftName;

    const newTicket: AttendanceTicket = {
      id: `TK-SEC-${Date.now().toString().slice(-4)}`,
      employeeId: empId,
      type: "security_violation",
      date: new Date(),
      reason: data.reason,
      useAnnualLeaveIntent: false,
      relatedShift: {
        id: data.shift.id,
        shiftName: shiftDisplayName,
        timeStr: data.shift.timeStr,
        storeName: data.shift.storeName,
        hours: data.shift.hours,
        isReturnShift: data.shift.isReturnShift,
        isSupportShift: data.shift.isSupportShift,
        isAdhoc: data.shift.isAdhoc,
        instanceCode: data.shift.instanceCode,
        instanceName: data.shift.instanceName,
        globalShiftId: data.shift.globalShiftId,
        hasGlobalShiftRelationship: data.shift.hasGlobalShiftRelationship,
        identitySnapshot: createHistoricalIdentitySnapshot(data.shift),
      },
      submittedAt: new Date(),
      status: "PENDING",
      violationType: data.violationType,
      actionType: data.action,
      permissions: {
        canUploadEvidence: true,
        canSubmitExplanation: true,
        canSubmitTravelClaim: false,
        canRouteToBackdatedLeave: false,
        canCancelTicket: false,
      },
    };

    setAttendanceTickets((prev) => [newTicket, ...prev]);
    return newTicket;
  };

  // B06 & B10 Stage 1: Ensure authoritative Security Violation ticket BEFORE evidence upload
  const ensureSecurityTicket = async (data: {
    shift: Shift;
    action: AttendanceActionType;
    violationType: SecurityViolationType;
    idempotencyKey?: string;
  }): Promise<{
    ticket: AttendanceTicket | null;
    isExisting: boolean;
    isSubmitted: boolean;
    isOfflineProvisional?: boolean;
    message?: string;
  }> => {
    const empId = user?.id || "u1";

    // B06: Strictly PENDING active-only duplicate lookup
    const existing = attendanceTickets.find(
      (t) =>
        t.type === "security_violation" &&
        t.employeeId === empId &&
        t.relatedShift?.id === data.shift.id &&
        t.actionType === data.action &&
        t.violationType === data.violationType &&
        t.status === "PENDING"
    );

    if (existing) {
      return {
        ticket: existing,
        isExisting: true,
        isSubmitted: existing.explanationItem?.submissionState === "SUBMITTED",
      };
    }

    const shiftDisplayName = data.shift.isReturnShift
      ? `Ca quay lại — ${data.shift.storeName}`
      : data.shift.isSupportShift
      ? `Ca Hỗ Trợ — ${data.shift.storeName}`
      : data.shift.shiftName;

    const todayStr = format(new Date(), "yyyy-MM-dd");
    const apiRes = await attendanceEvidenceApi.ensureSecurityTicket({
      idempotencyKey:
        data.idempotencyKey ||
        `ensure-sec-${empId}-${data.shift.id}-${data.action}-${data.violationType}-${todayStr}`,
      employeeId: empId,
      shiftId: data.shift.id,
      shiftName: shiftDisplayName,
      shiftTimeStr: data.shift.timeStr,
      storeName: data.shift.storeName,
      hours: data.shift.hours,
      actionType: data.action,
      violationType: data.violationType,
      workDate: todayStr,
    });

    if (isApiError(apiRes)) {
      // B10 Offline: Do NOT invent a fake ticketId! Let UI open in PROVISIONAL_UNBOUND mode.
      return {
        ticket: null,
        isExisting: false,
        isSubmitted: false,
        isOfflineProvisional: Boolean(apiRes.isNetworkError),
        message:
          apiRes.message ||
          "Mất kết nối mạng. Bạn có thể soạn nháp giải trình ngoại tuyến và gửi lại khi có mạng.",
      };
    }

    const matchingSess = attendanceSessions.find((s) => s.shiftId === data.shift.id);
    const rawIn = matchingSess?.checkInTime
      ? format(
          matchingSess.checkInTime instanceof Date
            ? matchingSess.checkInTime
            : new Date(matchingSess.checkInTime),
          "HH:mm"
        )
      : null;
    const rawOut =
      matchingSess?.closeSource === "EMPLOYEE_PUNCH" && matchingSess.checkOutTime
        ? format(
            matchingSess.checkOutTime instanceof Date
              ? matchingSess.checkOutTime
              : new Date(matchingSess.checkOutTime),
            "HH:mm"
          )
        : null;

    const newTicket: AttendanceTicket = {
      id: apiRes.data.ticketId,
      employeeId: empId,
      type: "security_violation",
      date: new Date(),
      reason: `Lỗi xác thực ${data.violationType} khi ${data.action === "CHECK_IN" ? "Check-in" : "Check-out"}`,
      useAnnualLeaveIntent: false,
      relatedShift: {
        id: data.shift.id,
        shiftName: shiftDisplayName,
        timeStr: data.shift.timeStr,
        storeName: data.shift.storeName,
        hours: data.shift.hours,
        isReturnShift: data.shift.isReturnShift,
        isSupportShift: data.shift.isSupportShift,
        isAdhoc: data.shift.isAdhoc,
        instanceCode: data.shift.instanceCode,
        instanceName: data.shift.instanceName,
        globalShiftId: data.shift.globalShiftId,
        hasGlobalShiftRelationship: data.shift.hasGlobalShiftRelationship,
        identitySnapshot: createHistoricalIdentitySnapshot(data.shift),
      },
      rawAttendanceFacts: {
        rawActualInTime: rawIn,
        rawActualOutTime: rawOut,
        rawInStatus: rawIn ? "RECORDED" : "MISSING",
        rawOutStatus: rawOut ? "RECORDED" : "MISSING",
        systemClosedAt: matchingSess?.systemClosedAt
          ? format(
              matchingSess.systemClosedAt instanceof Date
                ? matchingSess.systemClosedAt
                : new Date(matchingSess.systemClosedAt),
              "HH:mm"
            )
          : null,
        closeSource: matchingSess?.closeSource ?? null,
      },
      submittedAt: new Date(),
      status: "PENDING",
      violationType: data.violationType,
      actionType: data.action,
      explanationItem: apiRes.data.explanationItem,
      permissions: apiRes.data.permissions,
    };

    setAttendanceTickets((prev) => {
      if (prev.some((t) => t.id === newTicket.id)) return prev;
      return [newTicket, ...prev];
    });

    return {
      ticket: newTicket,
      isExisting: !apiRes.data.isNewlyCreated,
      isSubmitted: apiRes.data.hasSubmittedExplanation,
    };
  };

  // T02 Unified Evidence-Based Explanation Submission (D01, D03, D04, B03, B07, B10, C01, OB-08, HH-780 Q03 + R1.1 F02/F03/F04/F05 + R1.2 F08/F09)
  const submitTicketExplanation = async (params: {
    ticketId: string;
    itemId?: string;
    itemType?: TicketItemViolationType;
    submissionMode: SubmissionMode;
    exceptionCategory?: ExceptionCategory;
    reasonText: string;
    attachments: EvidenceAttachment[];
    idempotencyKey?: string;
    confirmAttendanceCorrectionBranch?: boolean;
  }): Promise<{
    success: boolean;
    ticket?: AttendanceTicket;
    committedItemId?: string;
    draftCleanupStatus?: "CLEANED" | "SKIPPED" | "FAILED";
    draftCleanupError?: string;
    draftCleanupNotice?: string;
    savedOffline?: boolean;
    errorCode?: string;
    message: string;
  }> => {
    const empId = user?.id || "u1";
    const normalizedItemId = params.itemId?.trim() || undefined;
    const lockKey = `${params.ticketId}::${normalizedItemId || "single"}`;

    // F04: Guard against duplicate rapid submit on the exact same ticket/item target
    if (inFlightSubmitTargetsRef.current.has(lockKey)) {
      return {
        success: false,
        errorCode: "IN_FLIGHT_SUBMIT",
        message: "Yêu cầu đang được xử lý. Vui lòng đợi hoàn tất trước khi gửi lại.",
      };
    }

    // Read latest ref (never stale closure)
    const latestTicket = attendanceTicketsRef.current.find(
      (t) => t.id === params.ticketId
    );
    if (!latestTicket) {
      return {
        success: false,
        errorCode: "TICKET_NOT_FOUND",
        message: `Không tìm thấy phiếu: ${params.ticketId}`,
      };
    }
    if (latestTicket.isPeriodLocked) {
      return {
        success: false,
        errorCode: "PERIOD_LOCKED",
        message: "Kỳ công đã khóa. Không thể gửi giải trình.",
      };
    }
    if (latestTicket.status !== "PENDING") {
      return {
        success: false,
        errorCode: "TICKET_NOT_PENDING",
        message: "Phiếu đã ở trạng thái kết thúc, không thể nộp bổ sung.",
      };
    }
    if (latestTicket.resolutionPath === "BACKDATED_LEAVE") {
      return {
        success: false,
        errorCode: "RESOLUTION_BRANCH_CONFLICT",
        message: "Phiếu đã chuyển sang Nghỉ đột xuất, không thể nộp giải trình công.",
      };
    }

    // F03 + R11-F08: Unified TicketItem cardinality & strict identity guard
    const cardinality = resolveTicketCardinalityModel(latestTicket.ticketItems);
    if (cardinality.kind === "ITEMIZED_EMPTY_INVALID") {
      return {
        success: false,
        errorCode: "EMPTY_TICKET_ITEMS",
        message: "Phiếu chưa có mục giải trình hợp lệ từ hệ thống (EMPTY_TICKET_ITEMS).",
      };
    }

    const isItemizedTicket = cardinality.isItemized;
    let targetItem: AttendanceTicketItem | null = null;

    if (normalizedItemId) {
      if (isItemizedTicket) {
        targetItem =
          cardinality.items.find((it) => it.itemId === normalizedItemId) || null;
        if (!targetItem) {
          return {
            success: false,
            errorCode: "ITEM_NOT_FOUND",
            message: `Không tìm thấy mục giải trình ${normalizedItemId} trong phiếu ${params.ticketId}.`,
          };
        }
        if (
          targetItem.isImmutable ||
          targetItem.submissionState === "SUBMITTED"
        ) {
          return {
            success: false,
            errorCode: "ITEM_ALREADY_SUBMITTED",
            message: "Mục giải trình này đã được gửi và khóa chỉnh sửa.",
          };
        }
      } else if (latestTicket.explanationItem?.itemId !== normalizedItemId) {
        return {
          success: false,
          errorCode: "ITEM_NOT_FOUND",
          message: `Không tìm thấy mục giải trình ${normalizedItemId} trong phiếu ${params.ticketId}.`,
        };
      }
    } else if (isItemizedTicket) {
      return {
        success: false,
        errorCode: "ITEM_ID_REQUIRED",
        message: "Phiếu có danh sách mục giải trình yêu cầu chỉ định rõ mục cần gửi.",
      };
    } else if (
      latestTicket.explanationItem?.isImmutable ||
      latestTicket.explanationItem?.submissionState === "SUBMITTED"
    ) {
      return {
        success: false,
        errorCode: "ALREADY_SUBMITTED",
        message: "Giải trình đã được nộp và khóa bất biến, không thể chỉnh sửa.",
      };
    }

    const expectedAttachmentItemId = targetItem ? targetItem.itemId : null;
    const validation = validateExplanationSubmission({
      ticketType: latestTicket.type,
      ticketId: latestTicket.id,
      ticketItemId: expectedAttachmentItemId,
      employeeId: empId,
      submissionMode: params.submissionMode,
      exceptionCategory: params.exceptionCategory,
      reason: params.reasonText,
      attachments: params.attachments,
      isImmutable: targetItem
        ? Boolean(targetItem.isImmutable)
        : Boolean(latestTicket.explanationItem?.isImmutable),
      isPeriodLocked: Boolean(latestTicket.isPeriodLocked),
      branchCommitmentConfirmed: params.confirmAttendanceCorrectionBranch,
    });
    if (!validation.valid) {
      return {
        success: false,
        errorCode: validation.errorCode || "VALIDATION_FAILED",
        message: validation.errorMessage || "Dữ liệu giải trình chưa hợp lệ.",
      };
    }

    inFlightSubmitTargetsRef.current.add(lockKey);
    try {
      // STAGE 1: Authoritative Server Commit
      const idempKey =
        params.idempotencyKey ||
        `exp-${empId}-${latestTicket.id}${normalizedItemId ? `-${normalizedItemId}` : ""}-${Date.now()}`;
      const apiRes = await attendanceEvidenceApi.submitExplanation({
        idempotencyKey: idempKey,
        ticketId: latestTicket.id,
        itemId: normalizedItemId,
        ticketType: latestTicket.type,
        employeeId: empId,
        submissionMode: params.submissionMode,
        exceptionCategory:
          params.submissionMode === "EVIDENCE_EXCEPTION"
            ? params.exceptionCategory
            : undefined,
        reason: params.reasonText.trim(),
        attachments: params.attachments,
        resolutionBranchCommitment:
          latestTicket.type === "missing_both" &&
          params.submissionMode === "EVIDENCE_EXCEPTION" &&
          params.confirmAttendanceCorrectionBranch
            ? "ATTENDANCE_EXCEPTION_CONFIRMED"
            : null,
      });

      if (isApiError(apiRes)) {
        return {
          success: false,
          savedOffline: Boolean(apiRes.isNetworkError),
          errorCode: apiRes.errorCode,
          message: apiRes.message || "Không thể gửi giải trình đến máy chủ.",
        };
      }

      // Authoritative post-commit server detail readback
      const detailRes = await attendanceEvidenceApi.getTicketDetail(
        latestTicket.id,
        empId
      );
      const authoritativeServerItems = detailRes.ok
        ? detailRes.data.ticketItems ?? null
        : null;

      const now = new Date();
      const isEvidenceException = params.submissionMode === "EVIDENCE_EXCEPTION";
      const nextResolutionIntent: EmployeeResolutionIntent = isEvidenceException
        ? "EXPLANATION_EVIDENCE_EXCEPTION"
        : "EXPLANATION_REASON_ONLY";
      const trimmedReason = params.reasonText.trim();
      const resolvedPermissions = detailRes.ok
        ? detailRes.data.permissions
        : apiRes.data.permissions;

      const committedItem: AttendanceTicketItem = {
        ...(targetItem || {}),
        itemId: targetItem ? targetItem.itemId : apiRes.data.itemId,
        itemType: targetItem?.itemType || params.itemType,
        ticketId: latestTicket.id,
        idempotencyKey: idempKey,
        submissionMode: params.submissionMode,
        submissionState: "SUBMITTED",
        exceptionCategory:
          params.submissionMode === "EVIDENCE_EXCEPTION"
            ? params.exceptionCategory
            : undefined,
        reason: trimmedReason,
        attachments: apiRes.data.submittedSnapshot.attachments,
        isImmutable: true,
        submittedAt: apiRes.data.submittedAt,
        submittedSnapshot: apiRes.data.submittedSnapshot,
        branchCommitmentConfirmedAt:
          latestTicket.type === "missing_both" && isEvidenceException
            ? now.toISOString()
            : null,
      };

      // Pure deterministic ticket reconciliation helper (zero side effects, StrictMode-safe)
      const reconcileTicketPure = (
        currentTicket: AttendanceTicket
      ): { mergedTicket: AttendanceTicket; allSubmitted: boolean } => {
        const isMissingBoth = currentTicket.type === "missing_both";
        // OB-08 & B03: Only missing_both + EVIDENCE_EXCEPTION commits ATTENDANCE_CORRECTION
        const nextResolutionPath =
          isMissingBoth && isEvidenceException
            ? "ATTENDANCE_CORRECTION"
            : currentTicket.resolutionPath ?? null;

        const reconciledItems = reconcileTicketItemsMonotonically(
          currentTicket.ticketItems,
          targetItem ? committedItem : null,
          authoritativeServerItems
        );

        const reconciledCardinality = resolveTicketCardinalityModel(reconciledItems);
        const allSubmitted = reconciledCardinality.isItemized
          ? reconciledCardinality.items.length > 0 &&
            reconciledCardinality.items.every(
              (it) => it.isImmutable || it.submissionState === "SUBMITTED"
            )
          : true;

        // Monotonically preserve explanationItem if already locked
        const nextExplanationItem = reconciledCardinality.isItemized
          ? allSubmitted
            ? currentTicket.explanationItem?.isImmutable
              ? currentTicket.explanationItem
              : committedItem
            : currentTicket.explanationItem
          : currentTicket.explanationItem?.isImmutable
          ? currentTicket.explanationItem
          : committedItem;

        const mergedTicket: AttendanceTicket = {
          ...currentTicket,
          // Never overwrite actualTime or raw punches (OB-02 / B01)
          reason: trimmedReason,
          employeeExplanation: trimmedReason,
          isExplained: Boolean(currentTicket.isExplained) || allSubmitted,
          resolutionIntent: nextResolutionIntent,
          resolutionPath: nextResolutionPath,
          branchCommitmentConfirmedAt:
            isMissingBoth && isEvidenceException
              ? now
              : currentTicket.branchCommitmentConfirmedAt,
          ticketItems: reconciledItems,
          explanationItem: nextExplanationItem,
          permissions: resolvedPermissions,
          systemReason: allSubmitted
            ? isEvidenceException
              ? "Đã gửi yêu cầu xét công ngoại lệ kèm bằng chứng — Chờ Quản lý duyệt"
              : "Đã gửi giải trình thông thường — Chờ Quản lý xem xét"
            : "Đã gửi một phần giải trình — Còn mục chưa gửi",
        };
        return { mergedTicket, allSubmitted };
      };

      // STAGE 2: Deterministic post-commit derivation OUTSIDE React state updater (R11-F09)
      const latestSnapshotTicket =
        attendanceTicketsRef.current.find((t) => t.id === params.ticketId) ??
        latestTicket;
      const {
        mergedTicket: authoritativeTicket,
        allSubmitted: authoritativeAllSubmitted,
      } = reconcileTicketPure(latestSnapshotTicket);

      // Keep ref monotonically aligned outside React state updater for concurrent callers
      attendanceTicketsRef.current = attendanceTicketsRef.current.map((t) =>
        t.id === params.ticketId ? reconcileTicketPure(t).mergedTicket : t
      );

      // STAGE 3: 100% Pure React State Reconciliation (ZERO side effects / outer mutations!)
      setAttendanceTickets((prev) =>
        prev.map((currentTicket) =>
          currentTicket.id === params.ticketId
            ? reconcileTicketPure(currentTicket).mergedTicket
            : currentTicket
        )
      );

      // STAGE 4: Decoupled, Serialized Authoritative Draft Cleanup (R11-F09 + R12-F02 + R12-F03 + R12-G01)
      const boundKey = buildBoundDraftKey(empId, latestTicket.id);
      const authoritativeSubmittedItemIds = (authoritativeTicket.ticketItems || [])
        .filter((it) => it.isImmutable || it.submissionState === "SUBMITTED")
        .map((it) => it.itemId);
      const committedAttachmentBlobKeys = params.attachments
        .map((a) => a.localBlobKey)
        .filter((k): k is string => Boolean(k));

      const cleanupRes = await offlineDraftStore.cleanupCommittedTicketDraft({
        draftKey: boundKey,
        employeeId: empId,
        ticketId: latestTicket.id,
        committedItemId: targetItem ? committedItem.itemId : null,
        allAuthoritativeSubmittedItemIds: authoritativeSubmittedItemIds,
        allTicketItemsSubmitted: authoritativeAllSubmitted,
        committedAttachmentBlobKeys,
      });

      draftCleanupStatusByTicketRef.current.set(latestTicket.id, cleanupRes.status);

      return {
        success: true,
        ticket: authoritativeTicket,
        committedItemId: committedItem.itemId,
        draftCleanupStatus: cleanupRes.status,
        draftCleanupError: cleanupRes.errorMessage,
        draftCleanupNotice:
          cleanupRes.status === "FAILED"
            ? EMPLOYEE_COPY.CLEANUP_DEFERRED_RECONCILIATION_NOTICE
            : undefined,
        message: isEvidenceException
          ? "Đã gửi yêu cầu xét công ngoại lệ kèm bằng chứng thành công!"
          : "Đã gửi giải trình thông thường thành công!",
      };
    } finally {
      inFlightSubmitTargetsRef.current.delete(lockKey);
    }
  };

  /**
   * R12-F03: Client-side reconciliation helper to retry/reconcile local draft cleanup
   * against authoritative submitted Ticket/Item state on Ticket reopen.
   */
  const reconcileTicketDraftCleanup = async (
    ticketId: string
  ): Promise<DraftCleanupResult> => {
    const empId = user?.id || "u1";
    const boundKey = buildBoundDraftKey(empId, ticketId);
    const ticket = attendanceTicketsRef.current.find((t) => t.id === ticketId);
    if (!ticket) {
      return {
        status: "SKIPPED",
        lifecycleState: "LOCAL_CLEANUP_COMPLETED",
        draftKey: boundKey,
        cleanedDraft: false,
        cleanedBlobKeys: [],
        remainingItemIds: [],
      };
    }

    const cardinality = resolveTicketCardinalityModel(ticket.ticketItems);
    const submittedItemIds = cardinality.isItemized
      ? cardinality.items
          .filter((it) => it.isImmutable || it.submissionState === "SUBMITTED")
          .map((it) => it.itemId)
      : [];
    const allSubmitted = cardinality.isItemized
      ? cardinality.items.length > 0 &&
        submittedItemIds.length === cardinality.items.length
      : Boolean(
          ticket.isExplained ||
            ticket.explanationItem?.isImmutable ||
            ticket.explanationItem?.submissionState === "SUBMITTED"
        );

    const res = await offlineDraftStore.reconcileDraftAgainstAuthoritativeTicket({
      draftKey: boundKey,
      employeeId: empId,
      ticketId,
      authoritativeSubmittedItemIds: submittedItemIds,
      allTicketItemsSubmitted: allSubmitted,
    });
    draftCleanupStatusByTicketRef.current.set(ticketId, res.status);
    return res;
  };

  const getTicketDraftCleanupStatus = (
    ticketId: string
  ): "CLEANED" | "SKIPPED" | "FAILED" | null => {
    return draftCleanupStatusByTicketRef.current.get(ticketId) ?? null;
  };

  // Full 12-step offline draft revalidation & retry pipeline (B06/B07/B10 + R1.1 F01/F02/F04)
  const retryOfflineDraft = async (draftKey: string): Promise<{
    success: boolean;
    partialSuccess?: boolean;
    ticketId?: string;
    message: string;
  }> => {
    const empId = user?.id || "u1";
    const res = await runOfflineDraftRevalidationAndRetry({
      draftKey,
      authenticatedEmployeeId: empId,
      adapter: attendanceEvidenceApi,
    });

    if (
      (res.status === "SUBMITTED" ||
        res.status === "SYNCED_ALREADY_SUBMITTED" ||
        res.status === "PARTIALLY_SUBMITTED") &&
      res.ticketId
    ) {
      const snap =
        res.submittedResponse && "submittedSnapshot" in res.submittedResponse
          ? res.submittedResponse.submittedSnapshot
          : res.authoritativeDetail?.explanationItem?.submittedSnapshot;

      const isTravelRetry =
        Boolean(snap?.travelSnapshot) ||
        Boolean(res.submittedResponse && "costCenterBranchId" in res.submittedResponse) ||
        Boolean(res.authoritativeDetail?.travelEligibility);

      if (isTravelRetry) {
        const travelSnap = snap?.travelSnapshot;
        const elig = res.authoritativeDetail?.travelEligibility;
        const destMeta = elig?.destinationShift ||
          (elig?.destinationShiftId
            ? availableShifts.find((s) => s.id === elig.destinationShiftId)
            : undefined);
        const isOutbound =
          (travelSnap?.segmentDirection || elig?.segmentDirection) === "A_TO_B";
        const destBranchName =
          travelSnap?.destinationBranchName ||
          elig?.destinationBranchName ||
          destMeta?.storeName ||
          "Chưa xác định chi nhánh";

        setAttendanceTickets((prev) => {
          const existing = prev.find((t) => t.id === res.ticketId);
          const nextTravelElig: TravelEligibilityModel | undefined = elig
            ? { ...elig, eligibilityState: "SUBMITTED_PENDING_MANAGER" }
            : existing?.travelEligibility
            ? { ...existing.travelEligibility, eligibilityState: "SUBMITTED_PENDING_MANAGER" }
            : undefined;

          const travelClaim: TravelComponentClaim | undefined =
            travelSnap && nextTravelElig
              ? {
                  travelSegmentId: nextTravelElig.segmentId,
                  dispatchGroupId: nextTravelElig.dispatchGroupId,
                  segmentDirection: nextTravelElig.segmentDirection,
                  sourceBranchId: nextTravelElig.sourceBranchId,
                  sourceBranchName: nextTravelElig.sourceBranchName,
                  destinationBranchId: nextTravelElig.destinationBranchId,
                  destinationBranchName: nextTravelElig.destinationBranchName,
                  costCenterBranchId: nextTravelElig.costCenterBranchId,
                  costCenterBranchName: nextTravelElig.costCenterBranchName,
                  eligibilityState: "SUBMITTED_PENDING_MANAGER",
                  sourceBoundary: nextTravelElig.sourceBoundary,
                  destinationBoundary: nextTravelElig.destinationBoundary,
                  windowAuthority: travelSnap.windowAuthority,
                  derivedActualAbsenceMinutes: nextTravelElig.derivedActualAbsenceMinutes,
                  authorizedTravelWindowMinutes: nextTravelElig.authorizedTravelWindowMinutes,
                  claimedTravelMinutes: travelSnap.claimedTravelMinutes,
                  hasIncident: travelSnap.hasIncident,
                  incidentCategory: travelSnap.incidentCategory,
                  claimedExceptionMinutes: travelSnap.claimedExceptionMinutes,
                  incidentReason: travelSnap.incidentReason,
                  incidentAttachments: snap?.attachments || [],
                  evaluationRevision: nextTravelElig.evaluationRevision,
                }
              : existing?.travelClaim;

          const updatedTicket: AttendanceTicket = {
            ...(existing || {
              id: res.ticketId!,
              employeeId: empId,
              type: "travel_return" as const,
              deviationCode: isOutbound ? ("TRAVEL_DISPATCH_OUTBOUND" as const) : undefined,
              date: new Date(),
              reason:
                snap?.reason ||
                `Khai báo di chuyển → ${destBranchName}`,
              useAnnualLeaveIntent: false,
              submittedAt: new Date(),
              status: "PENDING" as const,
            }),
            relatedShift:
              existing?.relatedShift ||
              (destMeta
                ? {
                    id: destMeta.id,
                    shiftName: destMeta.shiftName,
                    timeStr: destMeta.timeStr,
                    storeName: destMeta.storeName,
                    hours: destMeta.hours,
                    isSupportShift: isOutbound,
                    isReturnShift: !isOutbound,
                  }
                : {
                    id: elig?.destinationShiftId || elig?.segmentId || res.ticketId!,
                    shiftName: isOutbound
                      ? `Ca Hỗ Trợ — ${destBranchName}`
                      : `Ca quay lại — ${destBranchName}`,
                    timeStr: "Chưa có dữ liệu ca đến",
                    storeName: destBranchName,
                    hours: 0,
                    isSupportShift: isOutbound,
                    isReturnShift: !isOutbound,
                  }),
            travelEligibility: nextTravelElig,
            travelClaim,
            isExplained: true,
            explanationItem: snap
              ? {
                  itemId:
                    res.submittedResponse && "itemId" in res.submittedResponse
                      ? res.submittedResponse.itemId
                      : `TRV-SYNC-${Date.now().toString().slice(-4)}`,
                  ticketId: res.ticketId!,
                  idempotencyKey: draftKey,
                  submissionMode: snap.submissionMode,
                  submissionState: "SUBMITTED",
                  reason: snap.reason,
                  attachments: snap.attachments,
                  isImmutable: true,
                  submittedAt: snap.submittedAt,
                  submittedSnapshot: snap,
                }
              : existing?.explanationItem,
            permissions: res.authoritativeDetail?.permissions || {
              canUploadEvidence: false,
              canSubmitExplanation: false,
              canSubmitTravelClaim: false,
              canRouteToBackdatedLeave: false,
              canCancelTicket: false,
            },
          };

          return existing
            ? prev.map((t) => (t.id === res.ticketId ? updatedTicket : t))
            : [updatedTicket, ...prev];
        });
      } else {
        const reconcileRetryTicketPure = (t: AttendanceTicket): AttendanceTicket => {
          if (t.id !== res.ticketId) return t;
          const isMissingBoth = t.type === "missing_both";
          const mode = snap?.submissionMode || "REASON_ONLY";
          const isEvidenceException = mode === "EVIDENCE_EXCEPTION";
          const reconciledItems = reconcileTicketItemsMonotonically(
            t.ticketItems,
            null,
            res.authoritativeDetail?.ticketItems ?? null
          );
          const reconciledCardinality = resolveTicketCardinalityModel(reconciledItems);
          const allItemsSubmitted = reconciledCardinality.isItemized
            ? reconciledCardinality.items.length > 0 &&
              reconciledCardinality.items.every(
                (it) => it.isImmutable || it.submissionState === "SUBMITTED"
              )
            : res.status !== "PARTIALLY_SUBMITTED";

          return {
            ...t,
            reason: snap?.reason || t.reason,
            employeeExplanation: snap?.reason || t.employeeExplanation,
            isExplained: Boolean(t.isExplained) || allItemsSubmitted,
            ticketItems: reconciledItems,
            explanationItem:
              res.authoritativeDetail?.explanationItem ||
              (allItemsSubmitted && snap
                ? {
                    itemId:
                      res.submittedResponse && "itemId" in res.submittedResponse
                        ? res.submittedResponse.itemId
                        : `TI-SYNC-${Date.now().toString().slice(-4)}`,
                    ticketId: t.id,
                    idempotencyKey: draftKey,
                    submissionMode: mode,
                    submissionState: "SUBMITTED",
                    exceptionCategory: snap.exceptionCategory,
                    reason: snap.reason,
                    attachments: snap.attachments,
                    isImmutable: true,
                    submittedAt: snap.submittedAt,
                    submittedSnapshot: snap,
                  }
                : t.explanationItem),
            resolutionIntent: isEvidenceException
              ? "EXPLANATION_EVIDENCE_EXCEPTION"
              : "EXPLANATION_REASON_ONLY",
            resolutionPath:
              isMissingBoth && isEvidenceException
                ? "ATTENDANCE_CORRECTION"
                : t.resolutionPath ?? null,
            permissions: res.authoritativeDetail?.permissions || {
              canUploadEvidence: !allItemsSubmitted,
              canSubmitExplanation: !allItemsSubmitted,
              canSubmitTravelClaim: false,
              canRouteToBackdatedLeave: isMissingBoth ? !isEvidenceException : false,
              canCancelTicket: false,
            },
          };
        };

        // Keep ref updated outside pure React state updater (R11-F09)
        attendanceTicketsRef.current = attendanceTicketsRef.current.map(
          reconcileRetryTicketPure
        );
        setAttendanceTickets((prev) => prev.map(reconcileRetryTicketPure));
      }
    }

    return {
      success: res.status === "SUBMITTED" || res.status === "SYNCED_ALREADY_SUBMITTED",
      partialSuccess: res.status === "PARTIALLY_SUBMITTED",
      ticketId: res.ticketId,
      message: res.message,
    };
  };

  // B04: Ensure authoritative Travel Ticket via Adapter BEFORE uploading/submitting (no client Date.now() fabrication)
  const ensureTravelTicket = async (params: {
    eligibility: TravelEligibilityModel;
    idempotencyKey?: string;
  }): Promise<{
    ticketId: string | null;
    isExisting: boolean;
    isSubmitted: boolean;
    isOfflineProvisional?: boolean;
    message?: string;
  }> => {
    const empId = user?.id || "u1";
    const apiRes = await attendanceEvidenceApi.ensureTravelTicket({
      idempotencyKey:
        params.idempotencyKey ||
        `ensure-trv-${empId}-${params.eligibility.segmentId}`,
      employeeId: empId,
      travelSegmentId: params.eligibility.segmentId,
      dispatchGroupId: params.eligibility.dispatchGroupId,
      segmentDirection: params.eligibility.segmentDirection,
      sourceBranchId: params.eligibility.sourceBranchId,
      sourceBranchName: params.eligibility.sourceBranchName,
      destinationBranchId: params.eligibility.destinationBranchId,
      destinationBranchName: params.eligibility.destinationBranchName,
      eligibilitySnapshot: params.eligibility,
    });

    if (isApiError(apiRes)) {
      return {
        ticketId: null,
        isExisting: false,
        isSubmitted: false,
        isOfflineProvisional: Boolean(apiRes.isNetworkError),
        message: apiRes.message,
      };
    }

    return {
      ticketId: apiRes.data.ticketId,
      isExisting: !apiRes.data.isNewlyCreated,
      isSubmitted: apiRes.data.hasSubmittedTravelClaim,
    };
  };

  // T06 Travel Normal + Incident 2-Component Submission (D08, D09, B04, B08, B09, G01)
  const submitTravelComponentsClaim = async (params: {
    eligibility: TravelEligibilityModel;
    normalTravelMinutes: number;
    hasIncident: boolean;
    incidentCategory?: TravelIncidentCategory;
    incidentMinutes?: number;
    incidentReason?: string;
    incidentEvidence: EvidenceAttachment[];
    idempotencyKey?: string;
    existingTicketId?: string | null;
  }): Promise<{
    success: boolean;
    ticket?: AttendanceTicket;
    result?: SubmitTravelClaimResponse;
    savedOffline?: boolean;
    message: string;
  }> => {
    const empId = user?.id || "u1";
    let ticketId = params.existingTicketId ?? null;

    if (!ticketId) {
      const ensured = await ensureTravelTicket({
        eligibility: params.eligibility,
        idempotencyKey: params.idempotencyKey
          ? `ensure-${params.idempotencyKey}`
          : undefined,
      });
      if (!ensured.ticketId) {
        return {
          success: false,
          savedOffline: ensured.isOfflineProvisional,
          message:
            ensured.message ||
            "Không thể khởi tạo phiếu di chuyển trên hệ thống.",
        };
      }
      ticketId = ensured.ticketId;
    }

    const validation = validateTravelClaim({
      eligibility: params.eligibility,
      ticketId,
      employeeId: empId,
      claimedTravelMinutes: params.normalTravelMinutes,
      hasIncident: params.hasIncident,
      incidentCategory: params.incidentCategory,
      claimedExceptionMinutes: params.hasIncident ? params.incidentMinutes || 0 : 0,
      incidentReason: params.incidentReason,
      incidentAttachments: params.incidentEvidence,
    });
    if (!validation.valid) {
      return { success: false, message: validation.errorMessage || "Dữ liệu di chuyển chưa hợp lệ." };
    }

    const idempKey = params.idempotencyKey || `trv-${empId}-${params.eligibility.segmentId}-${Date.now()}`;
    const apiRes = await attendanceEvidenceApi.submitTravelClaim({
      idempotencyKey: idempKey,
      ticketId,
      employeeId: empId,
      travelSegmentId: params.eligibility.segmentId,
      dispatchGroupId: params.eligibility.dispatchGroupId,
      segmentDirection: params.eligibility.segmentDirection,
      claimedTravelMinutes: params.normalTravelMinutes,
      hasIncident: params.hasIncident,
      incidentCategory: params.hasIncident ? params.incidentCategory : undefined,
      claimedExceptionMinutes: params.hasIncident ? params.incidentMinutes || 0 : 0,
      incidentReason: params.hasIncident ? (params.incidentReason || "").trim() : undefined,
      incidentAttachments: params.hasIncident ? params.incidentEvidence : [],
    });

    if (isApiError(apiRes)) {
      return {
        success: false,
        savedOffline: Boolean(apiRes.isNetworkError),
        message: apiRes.message || "Không thể gửi khai báo thời gian di chuyển.",
      };
    }

    const totalClaimed =
      params.normalTravelMinutes + (params.hasIncident ? params.incidentMinutes || 0 : 0);
    const { effectiveWindowMinutes } = resolveEffectiveTravelWindow(params.eligibility);
    const effectiveWin = effectiveWindowMinutes ?? apiRes.data.effectiveWindowMinutes;
    const isOutbound = params.eligibility.segmentDirection === "A_TO_B";
    const legLabel = isOutbound
      ? `Di chuyển hỗ trợ: ${params.eligibility.sourceBranchName} → ${params.eligibility.destinationBranchName}`
      : `Di chuyển quay lại: ${params.eligibility.sourceBranchName} → ${params.eligibility.destinationBranchName}`;

    const travelClaimObj: TravelComponentClaim = {
      travelSegmentId: params.eligibility.segmentId,
      dispatchGroupId: params.eligibility.dispatchGroupId,
      segmentDirection: params.eligibility.segmentDirection,
      sourceBranchId: params.eligibility.sourceBranchId,
      sourceBranchName: params.eligibility.sourceBranchName,
      destinationBranchId: params.eligibility.destinationBranchId,
      destinationBranchName: params.eligibility.destinationBranchName,
      costCenterBranchId: params.eligibility.destinationBranchId,
      costCenterBranchName: params.eligibility.destinationBranchName,
      eligibilityState: "SUBMITTED_PENDING_MANAGER",
      sourceBoundary: params.eligibility.sourceBoundary,
      destinationBoundary: params.eligibility.destinationBoundary,
      windowAuthority: params.eligibility.windowAuthority,
      derivedActualAbsenceMinutes: params.eligibility.derivedActualAbsenceMinutes,
      authorizedTravelWindowMinutes: params.eligibility.authorizedTravelWindowMinutes,
      claimedTravelMinutes: params.normalTravelMinutes,
      hasIncident: params.hasIncident,
      incidentCategory: params.hasIncident ? params.incidentCategory : undefined,
      claimedExceptionMinutes: params.hasIncident ? params.incidentMinutes || 0 : 0,
      incidentReason: params.hasIncident ? (params.incidentReason || "").trim() : undefined,
      incidentAttachments: params.hasIncident ? params.incidentEvidence : [],
      evaluationRevision: params.eligibility.evaluationRevision,
    };

    const srcHHmm =
      params.eligibility.sourceBoundary.rawActualTime ||
      params.eligibility.sourceBoundary.regularizedTime ||
      undefined;
    const dstHHmm =
      params.eligibility.destinationBoundary.rawActualTime ||
      params.eligibility.destinationBoundary.regularizedTime ||
      undefined;

    // B09: Derive destination shift display strictly from authoritative destination shift entity (never hardcode "18:00" or 3h!)
    const destShift =
      params.eligibility.destinationShift ||
      (params.eligibility.destinationShiftId
        ? availableShifts.find((s) => s.id === params.eligibility.destinationShiftId)
        : undefined);

    const newTicket: AttendanceTicket = {
      id: apiRes.data.ticketId,
      employeeId: empId,
      type: "travel_return",
      deviationCode: isOutbound ? "TRAVEL_DISPATCH_OUTBOUND" : undefined,
      date: new Date(),
      reason: `${legLabel} — Thường: ${params.normalTravelMinutes}p${
        params.hasIncident ? `, Sự cố: ${params.incidentMinutes || 0}p` : ""
      } / Khung: ${effectiveWin}p (Cost Center: ${params.eligibility.destinationBranchName})`,
      useAnnualLeaveIntent: false,
      relatedShift: destShift
        ? {
            id: destShift.id,
            shiftName: destShift.shiftName,
            timeStr: destShift.timeStr,
            storeName: destShift.storeName,
            hours: destShift.hours,
            isSupportShift: isOutbound,
            isReturnShift: !isOutbound,
            isAdhoc: (destShift as any).isAdhoc,
            instanceCode: (destShift as any).instanceCode,
            instanceName: (destShift as any).instanceName,
            globalShiftId: (destShift as any).globalShiftId,
            hasGlobalShiftRelationship: (destShift as any).hasGlobalShiftRelationship,
            identitySnapshot: createHistoricalIdentitySnapshot(destShift as any),
          }
        : {
            id: params.eligibility.destinationShiftId || params.eligibility.segmentId,
            shiftName: isOutbound
              ? `Ca Hỗ Trợ — ${params.eligibility.destinationBranchName}`
              : `Ca quay lại — ${params.eligibility.destinationBranchName}`,
            timeStr: "Chưa có dữ liệu ca đến",
            storeName: params.eligibility.destinationBranchName,
            hours: 0,
            isSupportShift: isOutbound,
            isReturnShift: !isOutbound,
          },
      submittedAt: new Date(),
      status: "PENDING",
      claimMinutes: totalClaimed,
      actualAbsenceMinutes: effectiveWin,
      checkoutBTime: srcHHmm,
      checkinATime: dstHHmm,
      travelEligibility: {
        ...params.eligibility,
        eligibilityState: "SUBMITTED_PENDING_MANAGER",
      },
      travelClaim: travelClaimObj,
      isExplained: true,
      explanationItem: {
        itemId: apiRes.data.itemId,
        ticketId: apiRes.data.ticketId,
        idempotencyKey: idempKey,
        submissionMode: params.hasIncident ? "EVIDENCE_EXCEPTION" : "REASON_ONLY",
        submissionState: "SUBMITTED",
        reason: params.hasIncident ? (params.incidentReason || legLabel).trim() : legLabel,
        attachments: params.hasIncident ? params.incidentEvidence : [],
        isImmutable: true,
        submittedAt: apiRes.data.submittedAt,
        submittedSnapshot: apiRes.data.submittedSnapshot,
      },
      permissions: {
        canUploadEvidence: false,
        canSubmitExplanation: false,
        canSubmitTravelClaim: false,
        canRouteToBackdatedLeave: false,
        canCancelTicket: false,
      },
    };

    setAttendanceTickets((prev) => {
      const exists = prev.some((t) => t.id === newTicket.id);
      if (exists) {
        return prev.map((t) => (t.id === newTicket.id ? newTicket : t));
      }
      return [newTicket, ...prev];
    });

    return {
      success: true,
      ticket: newTicket,
      result: apiRes.data,
      message: "Đã gửi khai báo thời gian di chuyển thành công!",
    };
  };

  // G01: Revalidate Travel Eligibility from Backend (NOT_ELIGIBLE is evaluation-scoped, never permanent)
  const revalidateTravelEligibility = async (params: {
    ticketId?: string;
    segmentId: string;
  }): Promise<TravelEligibilityModel | null> => {
    const empId = user?.id || "u1";
    const apiRes = await attendanceEvidenceApi.getTravelEligibility(params.segmentId, empId);
    if (!apiRes.ok) {
      return null;
    }

    if (params.ticketId) {
      setAttendanceTickets((prev) =>
        prev.map((t) =>
          t.id === params.ticketId ? { ...t, travelEligibility: apiRes.data } : t
        )
      );
    }

    return apiRes.data;
  };

  const submitMissingCheckInExplanation = (ticketId: string, reason: string) => {
    setAttendanceTickets((prev) =>
      prev.map((t) => {
        if (t.id !== ticketId) return t;
        // D03: Never overwrite an immutable submitted explanation
        if (t.explanationItem?.isImmutable || t.explanationItem?.submissionState === "SUBMITTED") {
          return t;
        }
        const nowIso = new Date().toISOString();
        return {
          ...t,
          reason: reason,
          employeeExplanation: reason,
          isExplained: true,
          resolutionIntent: "EXPLANATION_REASON_ONLY",
          explanationItem: {
            itemId: `TI-${Date.now().toString().slice(-4)}`,
            ticketId: t.id,
            idempotencyKey: `legacy-min-${t.id}`,
            submissionMode: "REASON_ONLY",
            submissionState: "SUBMITTED",
            reason: reason.trim(),
            attachments: [],
            isImmutable: true,
            submittedAt: nowIso,
            submittedSnapshot: {
              submissionMode: "REASON_ONLY",
              reason: reason.trim(),
              attachments: [],
              submittedAt: nowIso,
            },
          },
          systemReason: "Đã giải trình bởi nhân viên — Chờ kết thúc ca",
        };
      })
    );
  };

  const autoCancelMissingCheckInOnSuccess = (shiftId?: string): AttendanceTicket | undefined => {
    let cancelledTicket: AttendanceTicket | undefined;
    setAttendanceTickets((prev) =>
      prev.map((t) => {
        if (
          t.type === "missing_check_in" &&
          t.status === "PENDING" &&
          (!shiftId || t.relatedShift?.id === shiftId || !t.relatedShift)
        ) {
          cancelledTicket = {
            ...t,
            status: "CANCELLED",
            systemReason: "Hệ thống tự động hủy do nhân viên đã Check-in thành công sau đó",
          };
          return cancelledTicket;
        }
        return t;
      })
    );
    return cancelledTicket;
  };

  const acceptSandwichHandshake = (shiftId: string) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const stamp = Date.now();
    const dispatchGroupId = `DSP-SANDWICH-${stamp.toString().slice(-6)}`;
    const origShiftId = `shift_sandwich_orig_${stamp}`;
    const supportShiftId = `shift_sandwich_support_${stamp}`;
    const returnShiftId = `shift_sandwich_return_${stamp}`;

    setAvailableShifts((prev) => {
      const filtered = prev.filter((s) => s.id !== shiftId && s.id !== "case_approved_today");

      const origShift: Shift = {
        id: origShiftId,
        date: today,
        shiftName: "Ca Gốc (Store A)",
        timeStr: "08:00 - 11:00",
        hours: 3,
        currentStaff: 4,
        maxStaff: 5,
        status: "approved",
        storeName: "HMK Nguyễn Trãi (Store A)",
        branchId: "br-nt",
        skillTag: "Tư vấn",
        dispatchGroupId: dispatchGroupId,
      };

      const supportShift: Shift = {
        id: supportShiftId,
        date: today,
        shiftName: "Ca Hỗ Trợ (Store B)",
        timeStr: "11:00 - 15:00",
        hours: 4,
        currentStaff: 5,
        maxStaff: 5,
        status: "approved",
        storeName: "HMK Cầu Giấy (Store B)",
        branchId: "br-cg",
        skillTag: "Tư vấn",
        isBuddyStore: true,
        isSupportShift: true,
        dispatchGroupId: dispatchGroupId,
        linkedSourceShiftId: origShiftId,
      };

      const returnShift: Shift = {
        id: returnShiftId,
        date: today,
        shiftName: "Ca quay lại — HMK Nguyễn Trãi (Store A)",
        timeStr: "15:00 - 18:00",
        hours: 3,
        currentStaff: 4,
        maxStaff: 5,
        status: "approved",
        storeName: "HMK Nguyễn Trãi (Store A)",
        branchId: "br-nt",
        skillTag: "Tư vấn",
        isReturnShift: true,
        dispatchGroupId: dispatchGroupId,
        linkedSourceShiftId: supportShiftId,
      };

      return [origShift, supportShift, returnShift, ...filtered];
    });
  };

  const rejectSandwichHandshake = (shiftId: string, reason?: string) => {
    setAvailableShifts((prev) =>
      prev.map((s) => {
        if (s.id === shiftId) {
          return {
            ...s,
            requireHandshake: false,
            status: "rejected",
            cancelReason: reason || "Nhân viên từ chối điều động kẹp ca",
          };
        }
        return s;
      })
    );
  };

  const transitionShiftToMissingBoth = (shiftId?: string): AttendanceTicket => {
    const today = new Date();
    const targetShiftId = shiftId || "case_approved_today";
    const targetShift = availableShifts.find((s) => s.id === targetShiftId);

    // 1. Find existing missing check in for this exact shift to carry explanation forward
    const existingMissingIn = attendanceTickets.find(
      (t) =>
        t.type === "missing_check_in" &&
        t.status === "PENDING" &&
        t.relatedShift?.id === targetShiftId
    );

    const priorExplanation =
      existingMissingIn?.employeeExplanation ||
      (existingMissingIn?.isExplained ? existingMissingIn?.reason : undefined);

    // Cancel ONLY the active missing check-in belonging to this exact shift
    setAttendanceTickets((prev) =>
      prev.map((t) => {
        if (
          t.type === "missing_check_in" &&
          t.status === "PENDING" &&
          t.relatedShift?.id === targetShiftId
        ) {
          return {
            ...t,
            status: "CANCELLED",
            systemReason: "Chuyển thành Missing Both do ca đã kết thúc",
          };
        }
        return t;
      })
    );

    const shiftDisplayName = targetShift?.isReturnShift
      ? `Ca quay lại — ${targetShift.storeName}`
      : targetShift?.isSupportShift
      ? `Ca Hỗ Trợ — ${targetShift.storeName}`
      : targetShift?.shiftName || "Ca Sáng";

    // 2. Create missing both ticket preserving explanation
    const missingBothTicket: AttendanceTicket = {
      id: `TK-MB-${Date.now().toString().slice(-4)}`,
      employeeId: user?.id || "u1",
      type: "missing_both",
      date: today,
      reason: priorExplanation
        ? `Giải trình của nhân viên: "${priorExplanation}". Ca đã kết thúc không có Check-in/Check-out hợp lệ.`
        : "Ca đã kết thúc nhưng không có ghi nhận Check-in và Check-out hợp lệ.",
      employeeExplanation: priorExplanation,
      useAnnualLeaveIntent: false,
      relatedShift: {
        id: targetShiftId,
        shiftName: shiftDisplayName,
        timeStr: targetShift?.timeStr || "08:00 - 15:00",
        storeName: targetShift?.storeName || "HMK Nguyễn Trãi",
        hours: targetShift?.hours || 7,
        isReturnShift: targetShift?.isReturnShift,
        isSupportShift: targetShift?.isSupportShift,
        isAdhoc: targetShift?.isAdhoc,
        instanceCode: targetShift?.instanceCode,
        instanceName: targetShift?.instanceName,
        globalShiftId: targetShift?.globalShiftId,
        hasGlobalShiftRelationship: targetShift?.hasGlobalShiftRelationship,
        identitySnapshot: targetShift ? createHistoricalIdentitySnapshot(targetShift) : null,
      },
      submittedAt: today,
      status: "PENDING",
      systemReason: "Hệ thống tự động ghi nhận vắng mặt cả ca (Missing Both) sau giờ đóng ca",
    };

    syncTicketToMockRegistry(missingBothTicket);
    setAttendanceTickets((prev) => [missingBothTicket, ...prev]);
    return missingBothTicket;
  };

  const createBackdatedLeaveFromMissingBoth = (
    ticketId: string,
    leaveTypeOrData: LeaveRequestType | { leaveType: LeaveRequestType; reason: string },
    maybeReason?: string,
    _attachment?: any
  ): { success: boolean; message: string; leaveRequest?: LeaveRequest } => {
    const targetTicket = attendanceTickets.find((t) => t.id === ticketId);
    if (!targetTicket) {
      return { success: false, message: `Không tìm thấy ticket: ${ticketId}` };
    }

    if (targetTicket.isPeriodLocked) {
      return { success: false, message: "Kỳ công đã khóa. Không thể xử lý yêu cầu này." };
    }

    if (targetTicket.status !== "PENDING") {
      return { success: false, message: "Phiếu đã đóng, không thể tạo yêu cầu nghỉ đột xuất." };
    }

    // OB-08: Blocked if committed to ATTENDANCE_CORRECTION, already regularized, or Backend explicitly disallows
    if (
      targetTicket.resolutionPath === "ATTENDANCE_CORRECTION" ||
      targetTicket.decisionReadback?.regularizationState === "REGULARIZED"
    ) {
      return { success: false, message: "Phiếu này đã được cam kết xử lý theo hướng Xét công ngoại lệ." };
    }

    if (targetTicket.permissions?.canRouteToBackdatedLeave === false) {
      return { success: false, message: "Hệ thống hiện không cho phép chuyển phiếu này sang Nghỉ đột xuất." };
    }

    const leaveType = typeof leaveTypeOrData === "object" && leaveTypeOrData !== null
      ? leaveTypeOrData.leaveType
      : (leaveTypeOrData as LeaveRequestType);
    
    const reason = typeof leaveTypeOrData === "object" && leaveTypeOrData !== null
      ? leaveTypeOrData.reason
      : (maybeReason || "");

    if (!leaveType) {
      return { success: false, message: "Vui lòng chọn loại nghỉ phép." };
    }

    if (!reason.trim()) {
      return { success: false, message: "Vui lòng nhập lý do nghỉ phép đột xuất." };
    }

    const shiftDuration = (targetTicket.relatedShift?.hours || 7) * 60; // 420 mins
    const { finalDays } = calculateLeaveDaysFromMinutes(shiftDuration, leavePolicy); // 1.0 day for 420 mins

    const newReqId = `LR-BD-${Date.now().toString().slice(-4)}`;
    const newReq: LeaveRequest = {
      id: newReqId,
      employeeId: user?.id || "u1",
      type: leaveType,
      fromDate: targetTicket.date,
      toDate: targetTicket.date,
      reason: reason.trim(),
      status: "PENDING",
      submittedAt: new Date(),
      branch: targetTicket.relatedShift?.storeName || user?.department || "HMK Nguyễn Trãi",
      affectedShifts: 1,
      affectedShiftMinutes: shiftDuration,
      requestedLeaveDays: finalDays,
      officialDebitedDays: 0,
      period: "Cả ngày",
      requestMode: "BACKDATED_MISSING_BOTH",
      sourceType: "MISSING_BOTH",
      sourceTicketId: targetTicket.id,
      affectedShiftIds: targetTicket.relatedShift?.id ? [targetTicket.relatedShift.id] : [],
      affectedShiftsList: [
        {
          shiftId: targetTicket.relatedShift?.id,
          date: targetTicket.date instanceof Date ? targetTicket.date.toISOString().split("T")[0] : String(targetTicket.date),
          shiftName: targetTicket.relatedShift?.shiftName || "Ca Sáng",
          timeStr: targetTicket.relatedShift?.timeStr || "08:00 - 15:00",
          storeName: targetTicket.relatedShift?.storeName || "HMK Nguyễn Trãi",
          hours: targetTicket.relatedShift?.hours || 7,
          scheduledDurationMinutes: shiftDuration,
          instanceCode: targetTicket.relatedShift?.instanceCode,
          instanceName: targetTicket.relatedShift?.instanceName,
          globalShiftId: targetTicket.relatedShift?.globalShiftId,
          hasGlobalShiftRelationship: targetTicket.relatedShift?.hasGlobalShiftRelationship,
          identitySnapshot: targetTicket.relatedShift?.identitySnapshot ?? null,
        },
      ],
      // CRITICAL: NO RESERVATION FOR BACKDATED LEAVE
      reservedDays: 0,
      reservationId: undefined,
      balanceBefore: leaveBalance.currentBalance,
      availableBalanceAfterReservation: leaveBalance.available,
    };

    // Add to leave requests WITHOUT creating active reservation or deducting balance
    setLeaveRequests((prev) => [newReq, ...prev]);

    // Update source ticket while PRESERVING any prior immutable REASON_ONLY explanationItem (OB-08)
    setAttendanceTickets((prev) =>
      prev.map((t) =>
        t.id === ticketId
          ? {
              ...t,
              resolutionPath: "BACKDATED_LEAVE",
              resolutionIntent: "BACKDATED_LEAVE",
              linkedLeaveRequestId: newReqId,
              leaveRoutingAt: new Date(),
              permissions: {
                canUploadEvidence: false,
                canSubmitExplanation: false,
                canSubmitTravelClaim: false,
                canRouteToBackdatedLeave: false,
                canCancelTicket: false,
              },
            }
          : t
      )
    );

    return {
      success: true,
      message: "Đã gửi yêu cầu nghỉ đột xuất thành công!",
      leaveRequest: newReq,
    };
  };

  // Legacy wrapper kept for API compat; OB-02/B01: NEVER fabricates "08:00 - 15:00" and NEVER mutates actualTime
  const commitAttendanceCorrection = (
    ticketId: string,
    inTimeOrData?: string | { actualInTime?: string; actualOutTime?: string; reason?: string },
    _maybeOutTime?: string,
    maybeReason?: string,
    _attachment?: any
  ): { success: boolean; message: string; ticket?: AttendanceTicket } => {
    const targetTicket = attendanceTickets.find((t) => t.id === ticketId);
    if (!targetTicket) {
      return { success: false, message: `Không tìm thấy ticket: ${ticketId}` };
    }

    if (targetTicket.isPeriodLocked) {
      return { success: false, message: "Kỳ công đã khóa. Không thể xử lý yêu cầu này." };
    }

    if (targetTicket.resolutionPath === "BACKDATED_LEAVE") {
      return { success: false, message: "Phiếu này đã được chuyển sang yêu cầu Nghỉ đột xuất." };
    }

    if (targetTicket.explanationItem?.isImmutable) {
      return { success: false, message: "Giải trình đã được nộp và khóa bất biến." };
    }

    const reason =
      typeof inTimeOrData === "object" && inTimeOrData !== null
        ? inTimeOrData.reason || ""
        : maybeReason || "";

    const updatedTicket: AttendanceTicket = {
      ...targetTicket,
      resolutionPath: "ATTENDANCE_CORRECTION",
      resolutionIntent: "EXPLANATION_EVIDENCE_EXCEPTION",
      reason: reason.trim() || targetTicket.reason,
      employeeExplanation: reason.trim() || targetTicket.employeeExplanation,
      isExplained: true,
      // OB-02/B01: Preserve original raw actualTime untouched (no "08:00 - 15:00" fallback)
      actualTime: targetTicket.actualTime,
    };

    setAttendanceTickets((prev) =>
      prev.map((t) => (t.id === ticketId ? updatedTicket : t))
    );

    return {
      success: true,
      message: "Đã gửi giải trình bổ sung công thành công!",
      ticket: updatedTicket,
    };
  };

  const togglePeriodLockForTicket = (ticketId: string) => {
    setAttendanceTickets((prev) =>
      prev.map((t) =>
        t.id === ticketId
          ? {
              ...t,
              isPeriodLocked: !t.isPeriodLocked,
            }
          : t
      )
    );
  };

  const markBriefingAsRead = (id: string) => {
    setBriefings((prev) =>
      prev.map((b) => (b.id === id ? { ...b, isRead: true } : b))
    );
  };

  const acknowledgeBriefing = (id: string) => {
    setBriefings((prev) =>
      prev.map((b) =>
        b.id === id
          ? { ...b, isRead: true, isAcknowledged: true, acknowledgedAt: new Date() }
          : b
      )
    );
  };

  return (
    <AppContext.Provider
      value={{
        user,
        login,
        logout,
        hasCheckedIn,
        setHasCheckedIn,
        hasAcknowledgedBriefing,
        setHasAcknowledgedBriefing,
        availableShifts,
        registeredHours,
        maxHoursPerWeek,
        handleShiftAction,
        acknowledgeDispatch,
        addAdhocShift,
        shiftRegistrationCancelRequests,
        submitShiftRegistrationCancelRequest,
        withdrawShiftRegistrationCancelRequest,
        getShiftRegistrationCancelRequest,
        getShiftRegistrationCancelRequestHistory,
        processShiftRegistrationCancelRequest,
        simulateRegistrationApproval,
        simulateShiftPublish,
        applyShiftCancelQaScenario,
        resetShiftCancelQa,
        shiftCancelQaDiagnostic,
        setShiftRegistrationCancelRequests,
        isShiftCancelQaFocusMode,
        setIsShiftCancelQaFocusMode,
        leaveRequests,
        leaveCancelRequests,
        leavePolicy,
        leaveBalance,
        leaveReservations,
        submitLeaveRequest,
        cancelLeaveRequest,
        cancelPendingLeaveRequest,
        submitLeaveCancelRequest,
        getCancelRequestForLeave,
        processLeaveCancelRequest,
        hasLeaveConflict,
        getLeaveRequestsByDateRange,
        getLeaveStatusLabel,
        getLeaveTypeLabel,
        calculateLeaveDaysFromMinutes,
        toggleAnnualLeaveEligibility,
        briefings,
        markBriefingAsRead,
        acknowledgeBriefing,
        attendanceSessions,
        setAttendanceSessions,
        getActiveAttendance,
        activeAttendance,
        recordCheckIn,
        recordCheckOut,
        simulateAutoCheckout,
        closeAdhocOnStandardShiftOverlap,
        executeAdhocToStandardTransition,
        applyBackendPayableResolution,
        setAvailableShifts,
        attendanceTickets,
        submitAttendanceTicket,
        cancelPendingAttendanceTicket,
        submitSecurityTicket,
        ensureSecurityTicket,
        submitTicketExplanation,
        reconcileTicketDraftCleanup,
        getTicketDraftCleanupStatus,
        retryOfflineDraft,
        ensureTravelTicket,
        submitTravelComponentsClaim,
        revalidateTravelEligibility,
        submitMissingCheckInExplanation,
        autoCancelMissingCheckInOnSuccess,
        acceptSandwichHandshake,
        rejectSandwichHandshake,
        transitionShiftToMissingBoth,
        createBackdatedLeaveFromMissingBoth,
        commitAttendanceCorrection,
        togglePeriodLockForTicket,
        setBriefings,
        setAttendanceTickets,
        setLeaveRequests,
        qaNotificationScenario,
        setQaNotificationScenario,
        qaDiagnosticResult,
        setQaDiagnosticResult,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (context === undefined)
    throw new Error("useApp must be used within AppProvider");
  return context;
}
