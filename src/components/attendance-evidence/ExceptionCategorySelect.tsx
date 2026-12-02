import React from "react";
import { cn } from "@/lib/utils";
import {
  EXCEPTION_CATEGORY_OPTIONS,
  TRAVEL_INCIDENT_CATEGORY_OPTIONS,
  type ExceptionCategory,
  type TravelIncidentCategory,
} from "@/types/attendanceEvidence";

interface ExceptionCategorySelectProps {
  variant: "ATTENDANCE" | "TRAVEL_INCIDENT";
  value?: ExceptionCategory | TravelIncidentCategory;
  onChange: (value: any) => void;
  disabled?: boolean;
  error?: string;
}

export default function ExceptionCategorySelect({
  variant,
  value,
  onChange,
  disabled = false,
  error,
}: ExceptionCategorySelectProps) {
  const options =
    variant === "ATTENDANCE"
      ? EXCEPTION_CATEGORY_OPTIONS
      : TRAVEL_INCIDENT_CATEGORY_OPTIONS;

  return (
    <div className="space-y-1.5">
      <label className="block text-xs font-bold text-slate-800 uppercase tracking-wide">
        {variant === "ATTENDANCE" ? "Danh mục ngoại lệ" : "Danh mục sự cố di chuyển"}{" "}
        <span className="text-red-500">*</span>
      </label>

      <div className="space-y-1.5">
        {options.map((opt) => {
          const selected = value === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              disabled={disabled}
              onClick={() => onChange(opt.value)}
              className={cn(
                "w-full p-2.5 rounded-xl border text-left transition-all flex items-start gap-2.5",
                selected
                  ? "bg-[#F0F6FA] border-[#558BAD] ring-1 ring-[#558BAD]"
                  : "bg-white border-slate-200 hover:border-slate-300",
                disabled && "opacity-60 cursor-not-allowed"
              )}
            >
              <div
                className={cn(
                  "w-4 h-4 rounded-full border-2 mt-0.5 shrink-0 flex items-center justify-center",
                  selected ? "border-[#558BAD]" : "border-slate-300"
                )}
              >
                {selected && <div className="w-2 h-2 rounded-full bg-[#558BAD]" />}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 leading-snug">{opt.label}</p>
                <p className="text-[11px] text-slate-500 leading-snug mt-0.5">
                  {opt.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {error && <p className="text-[11px] text-red-600 font-semibold">{error}</p>}
    </div>
  );
}
