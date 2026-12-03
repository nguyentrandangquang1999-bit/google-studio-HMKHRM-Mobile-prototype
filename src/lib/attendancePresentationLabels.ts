import type {
  AttachmentUploadState,
  ExceptionCategory,
  ManagerDecisionCode,
  OfflineDraftStatus,
  SubmissionMode,
  TicketItemViolationType,
  TravelEligibilityState,
} from "@/types/attendanceEvidence";

export interface StatusChipMeta {
  label: string;
  badgeClass: string;
}

export const EMPLOYEE_COPY = {
  COST_CENTER_LABEL: "Chi nhánh ghi nhận chi phí",
  CONTROLLED_CORRECTION_LABEL: "Điều chỉnh quyết định đã duyệt",
  MISSING_LOCAL_BLOB_MESSAGE:
    "Tệp đính kèm không còn trên thiết bị. Vui lòng chọn lại tệp.",
  SCHEDULED_TIME_LABEL: "Khung giờ theo lịch",
  ACTUAL_TIME_LABEL: "Giờ chấm công thực tế",
  ACTUAL_TIME_READONLY_LABEL: "Giờ chấm công thực tế (chỉ đọc)",
  REGULARIZED_TIME_LABEL: "Giờ đã được bổ sung duyệt",
  SYSTEM_CLOSED_NOTE: "Hệ thống tự đóng ca — không phải giờ ra ca thực tế",
  NORMAL_TRAVEL_LABEL: "Di chuyển thông thường",
  INCIDENT_EXCEPTION_LABEL: "Ngoại lệ sự cố",
  UNCLAIMED_TRAVEL_LABEL: "Phần chưa khai báo",
  CLAIM_OR_ZERO_NOTE:
    "Mỗi thành phần thời gian di chuyển sẽ được Quản lý duyệt theo đúng số phút bạn đề nghị hoặc từ chối thành 0 phút.",
  IRREVERSIBLE_SUBMIT_WARNING:
    "Vui lòng kiểm tra lại thông tin trước khi gửi. Sau khi gửi thành công, bạn không thể chỉnh sửa nội dung giải trình hoặc bằng chứng đã nộp.",
  LATE_OUT_OT_POLICY_NOTE:
    "Tăng ca sau ca được hệ thống tính từ phần thời gian ra ca trễ vượt ngưỡng quy định và Quản lý chỉ duyệt toàn bộ hoặc từ chối toàn bộ.",
  BACKEND_DERIVED_MINUTES_NOTE:
    "Số phút công hợp lệ và thời gian phê duyệt do hệ thống tự tính dựa trên dữ liệu chấm công và quyết định của Quản lý.",
  DRAFT_DURABLE_SAVED_NOTICE:
    "Đã lưu bản nháp trên thiết bị. Nội dung này chưa được gửi lên hệ thống.",
  DRAFT_MEMORY_ONLY_NOTICE:
    "Bản nháp chỉ được lưu tạm và có thể bị mất nếu bạn đóng ứng dụng.",
  DRAFT_SAVE_FAILED_MESSAGE:
    "Không thể lưu bản nháp. Vui lòng thử lại hoặc sao chép nội dung trước khi rời màn hình.",
  BLOB_MEMORY_ONLY_NOTICE:
    "Tệp bằng chứng trong bản nháp chỉ được lưu tạm và có thể bị mất nếu bạn đóng ứng dụng.",
  BLOB_SAVE_FAILED_MESSAGE:
    "Không thể lưu bản nháp. Vui lòng thử lại hoặc chọn lại tệp bằng chứng trước khi rời màn hình.",
  CLEANUP_DEFERRED_RECONCILIATION_NOTICE:
    "Nội dung giải trình đã được gửi thành công lên hệ thống. Dữ liệu nháp tạm trên thiết bị sẽ được tự động dọn dẹp ở lần đồng bộ tiếp theo.",
} as const;

export function getEmployeeTicketDisplayTitle(type: string): string {
  switch (type) {
    case "missing_both":
    case "MISSING_BOTH":
      return "Thiếu dữ liệu chấm công cả ca";
    case "missing_check_in":
    case "forgot_in":
    case "MISSING_IN":
      return "Thiếu giờ vào ca";
    case "missing_checkout":
    case "forgot_out":
    case "MISSING_OUT":
      return "Thiếu giờ ra ca";
    case "late_in":
    case "LATE_IN":
      return "Giải trình đi muộn";
    case "early_out":
    case "EARLY_OUT":
      return "Giải trình về sớm";
    case "late_out":
    case "LATE_OUT":
      return "Giải trình ra ca trễ";
    case "time_violation":
    case "TIME_VIOLATION":
      return "Giải trình vi phạm giờ công";
    case "security_violation":
    case "SECURITY_VIOLATION":
      return "Phiếu giải trình bảo mật chấm công";
    case "travel_return":
    case "TRAVEL_TIME":
      return "Khai báo thời gian di chuyển";
    case "adhoc_attendance":
    case "ADHOC_ATTENDANCE":
      return "Đăng ký ca bổ sung";
    case "EMBEDDED_MISSING_OUT":
      return "Thiếu giờ ra ca (trong ca bổ sung)";
    default:
      return "Phiếu giải trình chấm công";
  }
}

export function getTicketItemTypeLabel(
  itemType?: TicketItemViolationType | string | null
): string {
  switch (itemType) {
    case "LATE_IN":
      return "Đi muộn";
    case "EARLY_OUT":
      return "Về sớm";
    case "LATE_OUT":
      return "Ra ca trễ";
    case "MISSING_IN":
      return "Thiếu giờ vào ca";
    case "MISSING_OUT":
      return "Thiếu giờ ra ca";
    case "MISSING_BOTH":
      return "Thiếu cả giờ vào và giờ ra";
    case "SECURITY_VIOLATION":
      return "Vi phạm bảo mật chấm công";
    case "EMBEDDED_MISSING_OUT":
      return "Thiếu giờ ra ca (ca bổ sung)";
    case "ADHOC_CONTEXT":
      return "Giải trình ca bổ sung";
    default:
      return "Mục giải trình chấm công";
  }
}

export function getSubmissionModeLabel(mode: SubmissionMode): string {
  return mode === "EVIDENCE_EXCEPTION"
    ? "Giải trình kèm bằng chứng"
    : "Chỉ nêu lý do";
}

export function getSubmissionModeShortBadge(mode: SubmissionMode): StatusChipMeta {
  if (mode === "EVIDENCE_EXCEPTION") {
    return {
      label: "Kèm bằng chứng",
      badgeClass: "bg-[#F0F6FA] text-[#446E8A] border-[#558BAD]/30",
    };
  }
  return {
    label: "Chỉ nêu lý do",
    badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
  };
}

export function getAttachmentUploadStateMeta(
  state: AttachmentUploadState
): StatusChipMeta {
  switch (state) {
    case "SERVER_VALIDATED":
      return {
        label: "Tệp đã được xác thực",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "ATTACHED_TO_SUBMISSION":
      return {
        label: "Đã đính kèm vào phiếu",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "UPLOADED":
      return {
        label: "Đã tải lên · Đang xác thực",
        badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
      };
    case "UPLOADING":
      return {
        label: "Đang tải lên...",
        badgeClass: "bg-[#F0F6FA] text-[#558BAD] border-[#558BAD]/30",
      };
    case "LOCAL_SELECTED":
      return {
        label: "Lưu nháp trên thiết bị",
        badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
      };
    case "UPLOAD_FAILED":
      return {
        label: "Tải lên thất bại",
        badgeClass: "bg-red-50 text-red-700 border-red-200",
      };
  }
}

export function getOfflineDraftStatusMeta(
  status: OfflineDraftStatus
): StatusChipMeta {
  switch (status) {
    case "WAITING_TO_SEND":
      return {
        label: "Bản nháp đang chờ gửi",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      };
    case "FAILED":
      return {
        label: "Gửi lại thất bại",
        badgeClass: "bg-red-50 text-red-700 border-red-200",
      };
    case "DRAFT":
    default:
      return {
        label: "Bản nháp trên thiết bị",
        badgeClass: "bg-slate-100 text-slate-700 border-slate-200",
      };
  }
}

export function getManagerDecisionPresentation(code: ManagerDecisionCode): {
  label: string;
  description: string;
  badgeClass: string;
} {
  switch (code) {
    case "APPROVE":
      return {
        label: "Đã duyệt",
        description:
          "Quản lý đã phê duyệt nội dung giải trình và cập nhật ghi nhận công.",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "REJECT_DEVIATION_ONLY":
      return {
        label: "Từ chối phần ngoại lệ",
        description:
          "Phần ngoại lệ không được phê duyệt; giờ chấm công thực tế hợp lệ vẫn được giữ nguyên.",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      };
    case "REJECT_FULL_TICKET":
      return {
        label: "Từ chối toàn bộ công ca",
        description:
          "Phiếu bị từ chối toàn bộ phần công đề nghị. Dữ liệu giờ chấm công thực tế hợp lệ vẫn được lưu nhận trong hệ thống.",
        badgeClass: "bg-red-50 text-red-700 border-red-200",
      };
  }
}

export function getTravelEligibilityStateLabel(
  state: TravelEligibilityState
): StatusChipMeta {
  switch (state) {
    case "READY_FOR_TRAVEL_RECONCILIATION":
      return {
        label: "Đủ điều kiện khai báo",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "SUBMITTED_PENDING_MANAGER":
      return {
        label: "Đã gửi · Chờ quản lý duyệt",
        badgeClass: "bg-blue-50 text-blue-700 border-blue-200",
      };
    case "RESOLVED":
      return {
        label: "Đã xử lý",
        badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      };
    case "AWAITING_BOUNDARY_REGULARIZATION":
      return {
        label: "Đang chờ bổ sung mốc chấm công",
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
      };
    case "NOT_ELIGIBLE":
    default:
      return {
        label: "Chưa đủ điều kiện xét",
        badgeClass: "bg-slate-100 text-slate-600 border-slate-200",
      };
  }
}

export function getExceptionCategoryEmployeeLabel(
  category?: ExceptionCategory | null
): string {
  switch (category) {
    case "WIFI_ISSUE":
      return "Sự cố Wi-Fi / Mạng cửa hàng";
    case "POWER_OUTAGE":
      return "Mất điện tại chi nhánh";
    case "DEVICE_ISSUE":
      return "Lỗi thiết bị / Ứng dụng chấm công";
    case "POLICY_ALLOWED_OTHER":
      return "Ngoại lệ khác theo quy định";
    default:
      return "Chưa chọn danh mục";
  }
}

/**
 * Formats user-facing validation or API errors into natural Employee-facing Vietnamese
 * without leaking raw technical codes like SERVER_VALIDATED or WAITING_TO_SEND.
 */
export function formatEmployeeFriendlyMessage(
  rawMessage?: string | null,
  errorCode?: string | null
): string {
  if (errorCode) {
    switch (errorCode) {
      case "ATTACHMENT_NOT_VALIDATED":
        return "Tệp bằng chứng chưa hoàn tất xác thực từ hệ thống. Vui lòng đợi tải lên hoàn tất rồi gửi lại.";
      case "FILE_TOO_LARGE":
        return "Tệp vượt quá dung lượng tối đa cho phép (phải nhỏ hơn 5 MB).";
      case "MIME_MISMATCH":
        return "Định dạng thực tế của tệp không khớp với phần mở rộng. Vui lòng chọn tệp hợp lệ.";
      case "UNSUPPORTED_FILE_TYPE":
        return "Định dạng tệp chưa được hỗ trợ. Vui lòng chọn ảnh (JPG, PNG, WEBP), tài liệu (PDF, DOC, DOCX) hoặc video (MP4, MOV).";
      case "MISSING_LOCAL_BLOB":
        return EMPLOYEE_COPY.MISSING_LOCAL_BLOB_MESSAGE;
      case "AWAITING_BOUNDARY_REGULARIZATION":
        return "Chưa đủ mốc chấm công hợp lệ để tính thời gian di chuyển. Vui lòng chờ bổ sung mốc chấm công được duyệt.";
      case "TRAVEL_NOT_ELIGIBLE":
        return "Khoảng thời gian di chuyển hiện chưa đủ điều kiện khai báo.";
      case "ALREADY_SUBMITTED":
        return "Nội dung giải trình này đã được gửi thành công trước đó và không thể chỉnh sửa lại.";
      case "TICKET_CANCELLED":
        return "Phiếu này đã được hủy tự động do hệ thống đã ghi nhận dữ liệu chấm công hợp lệ.";
      case "TICKET_PERIOD_LOCKED":
        return "Kỳ công đã chốt nên không thể gửi giải trình bổ sung.";
      case "BRANCH_CONFIRMATION_REQUIRED":
        return "Vui lòng xác nhận lựa chọn gửi giải trình ngoại lệ trước khi tiếp tục.";
    }
  }

  if (!rawMessage) {
    return "Không thể hoàn tất thao tác. Vui lòng kiểm tra lại thông tin và thử lại.";
  }

  return rawMessage
    .replace(/SERVER_VALIDATED/g, "được hệ thống xác thực")
    .replace(/WAITING_TO_SEND/g, "bản nháp đang chờ gửi")
    .replace(/MISSING_LOCAL_BLOB/g, "tệp không còn trên thiết bị")
    .replace(/\s*\(SAVE_FAILED\)/g, "")
    .replace(/\s*\(MEMORY_ONLY[^)]*\)/g, "")
    .replace(/\s*\(DURABLE_SAVED\)/g, "")
    .replace(/SAVE_FAILED/g, "lưu bản nháp không thành công")
    .replace(/MEMORY_ONLY/g, "chỉ lưu tạm trong phiên hiện tại")
    .replace(/DURABLE_SAVED/g, "đã lưu trên thiết bị")
    .replace(/LOCAL_CLEANUP_FAILED/g, "chưa dọn dẹp xong dữ liệu nháp tạm")
    .replace(/LOCAL_CLEANUP_COMPLETED/g, "đã dọn dẹp dữ liệu nháp tạm")
    .replace(/MIME mismatch/gi, "định dạng tệp không hợp lệ")
    .replace(/Cost Center/gi, EMPLOYEE_COPY.COST_CENTER_LABEL)
    .replace(/Raw Actual/g, "giờ chấm công thực tế");
}
