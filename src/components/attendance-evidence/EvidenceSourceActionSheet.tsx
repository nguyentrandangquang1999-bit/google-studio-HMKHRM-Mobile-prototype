import React from "react";
import {
  Camera,
  Image as ImageIcon,
  Video,
  FileText,
  X,
  Info,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type EvidenceSourceOption = "camera" | "gallery" | "video" | "document";

export interface EvidenceSourceCapabilities {
  cameraSupported: boolean;
  videoCaptureSupported: boolean;
  isDesktopFallback: boolean;
}

export function detectEvidenceSourceCapabilities(): EvidenceSourceCapabilities {
  if (typeof navigator === "undefined") {
    return {
      cameraSupported: true,
      videoCaptureSupported: true,
      isDesktopFallback: false,
    };
  }
  const ua = navigator.userAgent || "";
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const hasMedia =
    typeof navigator.mediaDevices !== "undefined" || isMobile;

  return {
    cameraSupported: hasMedia || true,
    videoCaptureSupported: hasMedia || true,
    isDesktopFallback: !isMobile,
  };
}

interface EvidenceSourceActionSheetProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSource: (source: EvidenceSourceOption) => void;
  disabled?: boolean;
  /** Optional explicit override for QA / unsupported hardware simulation */
  disabledSources?: Partial<Record<EvidenceSourceOption, string>>;
}

export const EvidenceSourceActionSheet: React.FC<
  EvidenceSourceActionSheetProps
> = ({ isOpen, onClose, onSelectSource, disabled = false, disabledSources }) => {
  if (!isOpen) return null;

  const caps = detectEvidenceSourceCapabilities();

  const options: {
    id: EvidenceSourceOption;
    label: string;
    subtitle: string;
    icon: React.ReactNode;
    iconBg: string;
    fallbackNote?: string;
    unavailableReason?: string;
  }[] = [
    {
      id: "camera",
      label: "Chụp ảnh",
      subtitle: "Mở camera để chụp trực tiếp minh chứng (JPG, PNG, WEBP)",
      icon: <Camera className="w-5 h-5 text-[#558BAD]" />,
      iconBg: "bg-[#F0F6FA] border-[#558BAD]/20",
      fallbackNote: caps.isDesktopFallback
        ? "Trên trình duyệt máy tính sẽ mở hộp thoại chọn ảnh"
        : undefined,
      unavailableReason: disabledSources?.camera,
    },
    {
      id: "gallery",
      label: "Chọn từ thư viện",
      subtitle: "Chọn ảnh có sẵn trên thiết bị (nhỏ hơn 5 MB)",
      icon: <ImageIcon className="w-5 h-5 text-emerald-600" />,
      iconBg: "bg-emerald-50 border-emerald-200/70",
      unavailableReason: disabledSources?.gallery,
    },
    {
      id: "video",
      label: "Quay video",
      subtitle: "Quay hoặc chọn video ngắn làm minh chứng (MP4, MOV)",
      icon: <Video className="w-5 h-5 text-amber-600" />,
      iconBg: "bg-amber-50 border-amber-200/70",
      fallbackNote: caps.isDesktopFallback
        ? "Trên trình duyệt máy tính sẽ mở hộp thoại chọn video"
        : undefined,
      unavailableReason: disabledSources?.video,
    },
    {
      id: "document",
      label: "Chọn tài liệu",
      subtitle: "Đính kèm tệp PDF, DOC, DOCX từ bộ nhớ thiết bị",
      icon: <FileText className="w-5 h-5 text-indigo-600" />,
      iconBg: "bg-indigo-50 border-indigo-200/70",
      unavailableReason: disabledSources?.document,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Chọn nguồn tải bằng chứng"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white rounded-t-3xl shadow-2xl border-t border-slate-200 pb-6 pt-3 px-4 space-y-3 animate-in slide-in-from-bottom duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 bg-slate-200 rounded-full mx-auto" />

        <div className="flex items-center justify-between pt-1">
          <div>
            <h3 className="text-[15px] font-bold text-slate-900">
              Thêm bằng chứng đính kèm
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Chọn nguồn tải tệp · Dung lượng tối đa nhỏ hơn 5 MB
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center hover:bg-slate-200 transition-colors"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2 pt-1">
          {options.map((opt) => {
            const isDisabled = disabled || Boolean(opt.unavailableReason);
            return (
              <button
                key={opt.id}
                type="button"
                disabled={isDisabled}
                onClick={() => {
                  if (isDisabled) return;
                  onSelectSource(opt.id);
                }}
                className={cn(
                  "w-full flex items-center gap-3 p-3 rounded-2xl border text-left transition-all",
                  isDisabled
                    ? "bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed"
                    : "bg-white border-slate-200 hover:border-[#558BAD] hover:bg-[#F0F6FA]/40 active:scale-[0.99]"
                )}
              >
                <div
                  className={cn(
                    "w-11 h-11 rounded-xl border flex items-center justify-center shrink-0",
                    opt.iconBg
                  )}
                >
                  {opt.icon}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-bold text-slate-900">
                    {opt.label}
                  </div>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                    {opt.unavailableReason || opt.subtitle}
                  </p>
                  {!opt.unavailableReason && opt.fallbackNote && (
                    <p className="text-[10px] text-[#446E8A] mt-0.5 flex items-center gap-1">
                      <Info className="w-3 h-3 shrink-0" />
                      <span>{opt.fallbackNote}</span>
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-3 rounded-xl bg-slate-100 text-slate-700 text-[13px] font-bold hover:bg-slate-200 transition-colors"
        >
          Hủy
        </button>
      </div>
    </div>
  );
};
