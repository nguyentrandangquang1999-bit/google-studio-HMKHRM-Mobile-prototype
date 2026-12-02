/**
 * Static Build Fingerprint for HMK HRM Mobile App
 * Ghi lại checkpoint theo ngày và giờ (dd/MM/yyyy HH:mm)
 */
export const APP_BUILD_ID = "27/11/2026 17:18";
export const APP_BUILD_NOTE = "HMK Mobile Checkpoint";

if (typeof window !== "undefined") {
  console.info("[HMK BUILD]", APP_BUILD_ID, APP_BUILD_NOTE);
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.dataset.buildId = APP_BUILD_ID;
  }
}
