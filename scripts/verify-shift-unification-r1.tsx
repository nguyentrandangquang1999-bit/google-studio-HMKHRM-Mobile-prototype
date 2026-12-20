/**
 * HMK HRM Mobile App — Shift Card & Detail Sheet Unification (R1.0)
 * Executable React 19 + HappyDOM Acceptance & Regression Verification Suite
 *
 * Verifies:
 * - AC-01 .. AC-16 (All 4 Mobile screens + single shared UnifiedShiftDetailSheet)
 * - TC01 .. TC20 (Card taps, inactive read-only, button stopPropagation isolation,
 *   Registration actions, Attendance CTAs, Ticket read-only detail, Swap 2-shift refs,
 *   Optional name permutations TC09-TC12, Long code wrapping TC13, Ad-hoc "Không áp dụng" TC14,
 *   Same Global Shift distinct instances TC15, Ticket unsaved input preservation TC16,
 *   320px/375px/430px layout discipline TC17, 11:30 - 13:00 = "1 giờ 30 phút" TC18,
 *   Ticket duration separation TC19, Missing required field "Chưa có dữ liệu" TC20)
 *
 * Run: npx tsx scripts/verify-shift-unification-r1.tsx
 */

import "./setup-happy-dom";
import { happyWindow } from "./setup-happy-dom";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { MotionGlobalConfig } from "motion/react";

MotionGlobalConfig.skipAnimations = true;
(happyWindow.HTMLElement.prototype as any).animate = undefined;
(happyWindow.Element.prototype as any).animate = undefined;
import { AppProvider } from "../src/context/AppContext";
import Schedule from "../src/screens/Schedule";
import Attendance from "../src/screens/Attendance";
import Requests from "../src/screens/Requests";
import { UnifiedShiftDetailSheet } from "../src/components/shift-display/UnifiedShiftDetailSheet";
import { UnifiedShiftCard } from "../src/components/shift-display/UnifiedShiftCard";
import { CompactShiftReferenceCard } from "../src/components/shift-display/CompactShiftReferenceCard";
import {
  resolveShiftDisplayModel,
  SHIFT_IDENTITY_LABELS,
} from "../src/lib/shiftDisplayAdapter";

interface TestResult {
  id: string;
  title: string;
  status: "PASS" | "FAIL";
  detail: string;
}

const results: TestResult[] = [];

async function runTest(
  id: string,
  title: string,
  fn: () => Promise<string> | string
) {
  try {
    const detail = await fn();
    results.push({ id, title, status: "PASS", detail });
  } catch (err: any) {
    results.push({
      id,
      title,
      status: "FAIL",
      detail: err?.stack || err?.message || String(err),
    });
  }
}

async function flush(turns = 4) {
  for (let i = 0; i < turns; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });
  }
}

function mountWithApp(ui: React.ReactElement, initialEntries = ["/"]) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  return {
    container,
    root,
    async render() {
      await act(async () => {
        root.render(
          <MemoryRouter initialEntries={initialEntries}>
            <AppProvider>{ui}</AppProvider>
          </MemoryRouter>
        );
      });
      await flush();
    },
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function clickElement(el: Element) {
  el.dispatchEvent(
    new happyWindow.MouseEvent("click", {
      bubbles: true,
      cancelable: true,
    }) as unknown as Event
  );
}

function setTextareaValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    happyWindow.HTMLTextAreaElement.prototype,
    "value"
  )?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(
    new happyWindow.Event("input", { bubbles: true }) as unknown as Event
  );
  el.dispatchEvent(
    new happyWindow.Event("change", { bubbles: true }) as unknown as Event
  );
}

async function main() {
  // ==========================================================================
  // TC01, TC02, TC03 — SCREEN 01: LỊCH LÀM > LỊCH CÁ NHÂN (Active & Inactive)
  // ==========================================================================
  await runTest(
    "TC01_TC02_TC03",
    "Screen 01 (Lịch cá nhân): Unified cards, Detail Sheet open/close, Inactive read-only, Action button isolation",
    async () => {
      const h = mountWithApp(<Schedule />, ["/schedule"]);
      await h.render();

      const activeCards = Array.from(
        h.container.querySelectorAll(
          '[data-testid="unified-shift-card-personal_schedule"]'
        )
      );
      assert.ok(
        activeCards.length >= 2,
        `Expected >= 2 active UnifiedShiftCards on Lịch cá nhân, found ${activeCards.length}`
      );

      // Verify explicit Mã ca & Mã ca chuẩn labels on every card (AC-01)
      for (const card of activeCards) {
        const text = card.textContent || "";
        assert.ok(text.includes("Mã ca:"), `Missing 'Mã ca:' label in ${text}`);
        assert.ok(
          text.includes("Mã ca chuẩn:"),
          `Missing 'Mã ca chuẩn:' label in ${text}`
        );
      }

      // TC03: Tap quick action "Đội hình" inside card -> must NOT open UnifiedShiftDetailSheet
      const firstCard = activeCards[0];
      const rosterBtn = Array.from(firstCard.querySelectorAll("button")).find(
        (b) => (b.textContent || "").includes("Đội hình")
      );
      assert.ok(rosterBtn, "Expected 'Đội hình' action button on active shift card");
      await act(async () => {
        clickElement(rosterBtn!);
      });
      await flush(2);
      assert.equal(
        h.container.querySelector('[data-testid="unified-shift-detail-sheet"]'),
        null,
        "TC03 violated: Tapping 'Đội hình' must NOT trigger UnifiedShiftDetailSheet"
      );
      assert.ok(
        (h.container.textContent || "").includes("Đội hình cửa hàng"),
        "TC03: Expected 'Đội hình cửa hàng' sheet to open"
      );

      // Tap active card body -> opens UnifiedShiftDetailSheet in PERSONAL_SCHEDULE context (TC01, AC-02)
      await act(async () => {
        clickElement(firstCard);
      });
      await flush(2);
      const sheet = h.container.querySelector(
        '[data-testid="unified-shift-detail-sheet"]'
      );
      assert.ok(sheet, "TC01: Expected UnifiedShiftDetailSheet to open on card tap");
      assert.equal(
        sheet!.getAttribute("data-detail-context"),
        "PERSONAL_SCHEDULE"
      );
      assert.ok(
        (sheet!.textContent || "").includes(SHIFT_IDENTITY_LABELS.SHEET_TITLE)
      );
      assert.ok(
        (sheet!.textContent || "").includes(
          SHIFT_IDENTITY_LABELS.SECTION_IDENTITY_HEADER
        )
      );

      // Close sheet via X button
      const closeBtn = sheet!.querySelector(
        '[data-testid="unified-shift-detail-close-btn"]'
      );
      assert.ok(closeBtn, "Expected X close button in sheet header");
      await act(async () => {
        clickElement(closeBtn!);
      });
      await flush(2);
      assert.equal(
        h.container.querySelector('[data-testid="unified-shift-detail-sheet"]'),
        null,
        "Expected sheet to close cleanly"
      );

      // TC02: Switch to "Không còn hiệu lực" sub-tab -> tap inactive card -> opens read-only Detail Sheet + preserves historical snapshot (AC-11)
      const historySubTabBtn = Array.from(
        h.container.querySelectorAll("button")
      ).find((b) => (b.textContent || "").includes("Không còn hiệu lực"));
      assert.ok(historySubTabBtn, "Expected 'Không còn hiệu lực' sub-tab");
      await act(async () => {
        clickElement(historySubTabBtn!);
      });
      await flush(2);

      const inactiveCards = Array.from(
        h.container.querySelectorAll(
          '[data-testid="unified-shift-card-personal_schedule"]'
        )
      );
      assert.ok(
        inactiveCards.length >= 1,
        "Expected >= 1 historical/cancelled shift card in Không còn hiệu lực"
      );
      // Verify inactive cards have NO action footer
      for (const ic of inactiveCards) {
        assert.equal(
          ic.querySelector('[data-testid="shift-card-action-footer"]'),
          null,
          "TC02: Inactive shift card must have zero active quick action buttons"
        );
      }

      const historicalSnapshotCard =
        inactiveCards.find((c) =>
          (c.textContent || "").includes("CA00000227")
        ) || inactiveCards[0];

      await act(async () => {
        clickElement(historicalSnapshotCard);
      });
      await flush(2);
      const inactiveSheet = h.container.querySelector(
        '[data-testid="unified-shift-detail-sheet"]'
      );
      assert.ok(
        inactiveSheet,
        "TC02: Tapping inactive shift card must open UnifiedShiftDetailSheet"
      );
      const inactiveText = inactiveSheet!.textContent || "";
      assert.ok(
        inactiveText.includes("CA00000227") &&
          inactiveText.includes("GS-1700-0600") &&
          inactiveText.includes("OPS-SUP") &&
          !inactiveText.includes("GS-0800-0700-V1"),
        `AC-11 historical identitySnapshot precedence not preserved: ${inactiveText}`
      );
      const footerButtons = Array.from(
        inactiveSheet!.querySelectorAll('[data-testid="shift-detail-footer"] button')
      );
      assert.equal(
        footerButtons.length,
        1,
        "TC02: Inactive shift detail sheet footer must only expose 'Đóng'"
      );
      assert.equal((footerButtons[0].textContent || "").trim(), "Đóng");

      await h.unmount();
      return `Verified ${activeCards.length} active cards, quick-action stopPropagation, and ${inactiveCards.length} inactive historical snapshot card (CA00000227 / GS-1700-0600).`;
    }
  );

  // ==========================================================================
  // TC04 — SCREEN 02: LỊCH LÀM > ĐĂNG KÝ CA (Registration Detail & Actions)
  // ==========================================================================
  await runTest(
    "TC04",
    "Screen 02 (Đăng ký ca): Unified cards, shared UnifiedShiftDetailSheet, slot selection & registration CTAs preserved",
    async () => {
      const h = mountWithApp(<Schedule />, ["/schedule"]);
      await h.render();

      const registerTabBtn = Array.from(
        h.container.querySelectorAll("button")
      ).find((b) => (b.textContent || "").trim() === "Đăng ký ca");
      assert.ok(registerTabBtn, "Expected 'Đăng ký ca' tab button");
      await act(async () => {
        clickElement(registerTabBtn!);
      });
      await flush(3);

      const regCards = Array.from(
        h.container.querySelectorAll(
          '[data-testid="unified-shift-card-shift_registration"]'
        )
      );
      assert.ok(
        regCards.length >= 4,
        `Expected >= 4 UnifiedShiftCards in Đăng ký ca, found ${regCards.length}`
      );

      // Tap first eligible open card -> opens shared UnifiedShiftDetailSheet in SHIFT_REGISTRATION context
      const openCard =
        regCards.find((c) => (c.textContent || "").includes("Còn trống")) ||
        regCards[0];
      await act(async () => {
        clickElement(openCard);
      });
      await flush(2);

      const regSheet = h.container.querySelector(
        '[data-testid="unified-shift-detail-sheet"]'
      );
      assert.ok(regSheet, "AC-03 / TC04: Expected UnifiedShiftDetailSheet in Đăng ký ca");
      assert.equal(
        regSheet!.getAttribute("data-detail-context"),
        "SHIFT_REGISTRATION"
      );
      const sheetText = regSheet!.textContent || "";
      assert.ok(sheetText.includes("THÔNG TIN CA LÀM VIỆC"));
      assert.ok(sheetText.includes("CHI TIẾT ĐỊNH BIÊN"));
      assert.ok(
        sheetText.includes("Đăng ký ngay") || sheetText.includes("Chọn Kỹ năng"),
        `Expected registration CTA in footer, found: ${sheetText}`
      );

      await h.unmount();
      return `Verified ${regCards.length} registration cards and shared UnifiedShiftDetailSheet (SHIFT_REGISTRATION) with quota/skill radio & registration CTA intact.`;
    }
  );

  // ==========================================================================
  // TC05, TC06, TC18 — SCREEN 03: CHẤM CÔNG > DANH SÁCH CA HÔM NAY
  // ==========================================================================
  await runTest(
    "TC05_TC06_TC18",
    "Screen 03 (Chấm công): Exact 1 giờ 30 phút duration (no rounding), CTA isolation vs Card Detail Sheet",
    async () => {
      const h = mountWithApp(<Attendance />, ["/attendance"]);
      await h.render();

      const attCards = Array.from(
        h.container.querySelectorAll(
          '[data-testid="unified-shift-card-attendance"]'
        )
      );
      assert.ok(
        attCards.length >= 2,
        `Expected >= 2 Today's Shift Cards in Attendance, found ${attCards.length}`
      );

      // TC18 / §8.3: Locate the 11:30 - 13:00 shift (BAQC-LVR54J2-4571111) and verify "1 giờ 30 phút" (NEVER rounded to "2 giờ")
      const middayCard = attCards.find((c) =>
        (c.textContent || "").includes("BAQC-LVR54J2-4571111")
      );
      assert.ok(
        middayCard,
        "Expected 11:30 - 13:00 card BAQC-LVR54J2-4571111 in Today's Shifts"
      );
      const durationEl = middayCard!.querySelector(
        '[data-testid="shift-card-duration"]'
      );
      assert.equal(
        (durationEl?.textContent || "").trim(),
        "1 giờ 30 phút",
        `§8.3 violated: 11:30 - 13:00 must render '1 giờ 30 phút', got '${durationEl?.textContent}'`
      );

      // TC05: Tap card body -> opens shared UnifiedShiftDetailSheet in ATTENDANCE context without starting Check-in
      await act(async () => {
        clickElement(middayCard!);
      });
      await flush(2);
      const attSheet = h.container.querySelector(
        '[data-testid="unified-shift-detail-sheet"]'
      );
      assert.ok(attSheet, "AC-06 / TC05: Expected UnifiedShiftDetailSheet in Attendance");
      assert.equal(attSheet!.getAttribute("data-detail-context"), "ATTENDANCE");
      assert.equal(
        (
          attSheet!.querySelector('[data-testid="shift-detail-duration"]')
            ?.textContent || ""
        ).trim(),
        "1 giờ 30 phút"
      );

      // Close sheet
      const dismissBtn = attSheet!.querySelector(
        '[data-testid="unified-shift-detail-dismiss-btn"]'
      );
      await act(async () => {
        clickElement(dismissBtn!);
      });
      await flush(2);
      assert.equal(
        h.container.querySelector('[data-testid="unified-shift-detail-sheet"]'),
        null
      );

      // TC06: Tap "Vào chấm công ca này" CTA button -> triggers attendance Check-in screen directly WITHOUT opening UnifiedShiftDetailSheet
      const checkInCta = Array.from(middayCard!.querySelectorAll("button")).find(
        (b) => (b.textContent || "").includes("Vào chấm công ca này")
      );
      assert.ok(checkInCta, "Expected 'Vào chấm công ca này' CTA button");
      await act(async () => {
        clickElement(checkInCta!);
      });
      await flush(2);
      assert.equal(
        h.container.querySelector('[data-testid="unified-shift-detail-sheet"]'),
        null,
        "AC-07 / TC06 violated: Tapping Attendance CTA must NOT open UnifiedShiftDetailSheet"
      );

      await h.unmount();
      return "Verified 11:30 - 13:00 = '1 giờ 30 phút' on card & detail sheet, read-only ATTENDANCE detail sheet, and isolated 'Vào chấm công ca này' CTA.";
    }
  );

  // ==========================================================================
  // TC07, TC08, TC16, TC19 — SCREEN 04: YÊU CẦU (Compact Refs, Swap 2-Card, Unsaved Form State)
  // ==========================================================================
  await runTest(
    "TC07_TC08_TC16_TC19",
    "Screen 04 (Yêu cầu): CompactShiftReferenceCard, Swap 2 separate shift cards, Read-only detail sheet, Unsaved form input preservation",
    async () => {
      const h = mountWithApp(<Requests />, ["/requests"]);
      await h.render();

      const compactCards = Array.from(
        h.container.querySelectorAll(
          '[data-testid="compact-shift-reference-card"]'
        )
      );
      assert.ok(
        compactCards.length >= 4,
        `Expected >= 4 CompactShiftReferenceCards on Requests 'Xử lý' tab, found ${compactCards.length}`
      );

      // TC08 & AC-12: Verify Swap invitation RQ-SWAP-02 renders TWO separate CompactShiftReferenceCards ("Ca hiện tại" & "Ca muốn đổi")
      const swapCardContainer = h.container.querySelector(
        "#ticket-card-RQ-SWAP-02"
      );
      assert.ok(swapCardContainer, "Expected Swap card RQ-SWAP-02 in Xử lý tab");
      const swapRefCards = Array.from(
        swapCardContainer!.querySelectorAll(
          '[data-testid="compact-shift-reference-card"]'
        )
      );
      assert.equal(
        swapRefCards.length,
        2,
        `TC08: Expected 2 separate CompactShiftReferenceCards on reciprocal swap RQ-SWAP-02, found ${swapRefCards.length}`
      );
      const roleLabels = swapRefCards.map((c) =>
        (
          c.querySelector('[data-testid="compact-shift-role-label"]')
            ?.textContent || ""
        ).trim()
      );
      assert.deepEqual(roleLabels, ["Ca hiện tại", "Ca muốn đổi"]);

      // Tap first swap shift ("Ca hiện tại" -> CA00000706) and verify read-only sheet opens for CA00000706
      await act(async () => {
        clickElement(swapRefCards[0]);
      });
      await flush(2);
      let sheet = h.container.querySelector(
        '[data-testid="unified-shift-detail-sheet"]'
      );
      assert.ok(sheet, "TC08: Expected UnifiedShiftDetailSheet for Ca hiện tại");
      assert.equal(sheet!.getAttribute("data-detail-context"), "TICKET_REFERENCE");
      assert.ok((sheet!.textContent || "").includes("CA00000706"));

      // TC07 & AC-09: Strictly read-only footer (only "Đóng", no Registration / Check-in / Swap mutation actions)
      const sheetFooterBtns = Array.from(
        sheet!.querySelectorAll('[data-testid="shift-detail-footer"] button')
      );
      assert.equal(sheetFooterBtns.length, 1);
      assert.equal((sheetFooterBtns[0].textContent || "").trim(), "Đóng");
      await act(async () => {
        clickElement(sheetFooterBtns[0]);
      });
      await flush(2);

      // Tap second swap shift ("Ca muốn đổi" -> CA00000705) and verify distinct Shift Instance opens!
      await act(async () => {
        clickElement(swapRefCards[1]);
      });
      await flush(2);
      sheet = h.container.querySelector(
        '[data-testid="unified-shift-detail-sheet"]'
      );
      assert.ok(sheet);
      assert.ok(
        (sheet!.textContent || "").includes("CA00000705") &&
          (sheet!.textContent || "").includes("GS-0000-0800"),
        "TC08: Second swap card must open its own distinct Shift Instance (CA00000705)"
      );
      await act(async () => {
        clickElement(
          sheet!.querySelector('[data-testid="unified-shift-detail-close-btn"]')!
        );
      });
      await flush(2);

      // TC19: Missing-both card keeps Ticket exception duration separate from Shift Reference Card
      const mbCard = h.container.querySelector("#ticket-card-TK-MB-301");
      assert.ok(mbCard, "Expected Missing Both ticket TK-MB-301");
      assert.ok(
        (mbCard!.textContent || "").includes(
          "Thời lượng vắng mặt ghi nhận trên phiếu:"
        ),
        "TC19: Ticket exception duration must remain separate from Shift identity"
      );

      // TC16 & AC-14: Open Attendance Explanation Form modal, type unsaved reason, open Shift Detail Sheet via CompactShiftReferenceCard, close it, verify unsaved reason is 100% preserved!
      const openExplainBtn = Array.from(mbCard!.querySelectorAll("button")).find(
        (b) => (b.textContent || "").includes("Giải trình / Xét công")
      );
      assert.ok(openExplainBtn, "Expected 'Giải trình / Xét công' button on TK-MB-301");
      await act(async () => {
        clickElement(openExplainBtn!);
      });
      await flush(3);

      const textarea = h.container.querySelector("textarea");
      assert.ok(textarea, "Expected explanation reason textarea inside modal");
      const unsavedDraftText =
        "Nhân viên đang nhập dở giải trình kiểm thử bảo toàn trạng thái TC16";
      await act(async () => {
        setTextareaValue(textarea as HTMLTextAreaElement, unsavedDraftText);
      });
      await flush(2);
      assert.equal((textarea as HTMLTextAreaElement).value, unsavedDraftText);

      // Tap CompactShiftReferenceCard inside the open explanation modal
      const modalShiftRef = Array.from(
        h.container.querySelectorAll(
          '[data-testid="compact-shift-reference-card"]'
        )
      ).find((c) =>
        (c.textContent || "").includes("Ca làm việc đang giải trình")
      );
      assert.ok(
        modalShiftRef,
        "Expected CompactShiftReferenceCard inside open Explanation Modal"
      );
      await act(async () => {
        clickElement(modalShiftRef!);
      });
      await flush(2);

      sheet = h.container.querySelector(
        '[data-testid="unified-shift-detail-sheet"]'
      );
      assert.ok(sheet, "Expected UnifiedShiftDetailSheet to layer over Explanation Modal");
      await act(async () => {
        clickElement(
          sheet!.querySelector('[data-testid="unified-shift-detail-dismiss-btn"]')!
        );
      });
      await flush(2);

      const textareaAfterClose = h.container.querySelector(
        "textarea"
      ) as HTMLTextAreaElement | null;
      assert.ok(
        textareaAfterClose,
        "TC16: Explanation Modal must remain open after closing Shift Detail Sheet"
      );
      assert.equal(
        textareaAfterClose!.value,
        unsavedDraftText,
        "TC16 / AC-14: Unsaved textarea input must be preserved 100% after inspecting Shift Detail"
      );

      await h.unmount();
      return "Verified Swap 2-card distinct resolution (CA00000706 vs CA00000705), read-only TICKET_REFERENCE footer, TC19 duration separation, and TC16 unsaved input preservation.";
    }
  );

  // ==========================================================================
  // TC09 – TC15, TC17, TC20 — FIELD ORDER, OPTIONAL HIDING, LONG CODES, AD-HOC, FALLBACKS
  // ==========================================================================
  await runTest(
    "TC09_TO_TC15_TC17_TC20",
    "Canonical 6-Field Order, Optional Name Permutations (TC09-TC12), Long Code Wrapping (TC13/TC17), Ad-hoc Not Applicable (TC14), Same Global Shift Distinct Instances (TC15), Missing Required Fallback (TC20)",
    async () => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);

      const renderSheet = async (shiftObj: any) => {
        await act(async () => {
          root.render(
            <UnifiedShiftDetailSheet
              shift={shiftObj}
              context="PERSONAL_SCHEDULE"
              onClose={() => {}}
            />
          );
        });
        await flush(1);
        return container.querySelector(
          '[data-testid="shift-detail-identity-section"]'
        )!;
      };

      // TC09: Both optional names present + verify strict 1..6 order (AC-04)
      const sec09 = await renderSheet({
        id: "s_tc09",
        instanceCode: "CA00000901",
        instanceName: "Ca sáng tăng cường cuối tuần",
        globalShiftId: "gs_0800_1500",
        timeStr: "08:00 - 15:00",
        date: "2026-12-20",
        storeName: "HMK Nguyễn Trãi",
      });
      const orderedIds09 = Array.from(
        sec09.querySelectorAll("[data-field-order]")
      ).map((el) => el.getAttribute("data-field-order"));
      assert.deepEqual(
        orderedIds09,
        ["1", "2", "3", "4", "5", "6"],
        "AC-04 / TC09: Exact 6-field order must be 1..6"
      );

      // TC10: Only Shift Instance Name present (Global Shift gs_1800_2200_noname has shiftName: null)
      const sec10 = await renderSheet({
        id: "s_tc10",
        instanceCode: "CA00000902",
        instanceName: "Ca tối cao điểm Cầu Giấy",
        globalShiftId: "gs_1800_2200_noname",
        timeStr: "18:00 - 22:00",
        date: "2026-12-20",
        storeName: "HMK Cầu Giấy",
      });
      assert.equal(
        sec10.querySelector('[data-testid="detail-field-global-name"]'),
        null,
        "TC10: Tên ca chuẩn row must be hidden when null"
      );
      assert.ok(
        (
          sec10.querySelector('[data-testid="detail-field-instance-name"]')
            ?.textContent || ""
        ).includes("Ca tối cao điểm Cầu Giấy"),
        "TC10: Tên ca row must render"
      );

      // TC11: Only Global Shift Name present (instanceName absent -> must NOT duplicate Tên ca chuẩn into Tên ca!)
      const sec11 = await renderSheet({
        id: "s_tc11",
        instanceCode: "CA00000903",
        instanceName: null,
        globalShiftId: "gs_0800_1500",
        timeStr: "08:00 - 15:00",
        date: "2026-12-20",
        storeName: "HMK Nguyễn Trãi",
      });
      assert.ok(
        (
          sec11.querySelector('[data-testid="detail-field-global-name"]')
            ?.textContent || ""
        ).includes("Ca chuẩn sáng 7 giờ"),
        "TC11: Tên ca chuẩn must render"
      );
      assert.equal(
        sec11.querySelector('[data-testid="detail-field-instance-name"]'),
        null,
        "AC-05 / TC11: Tên ca must be completely hidden (never copied from Tên ca chuẩn)"
      );

      // TC12: Neither optional name present
      const sec12 = await renderSheet({
        id: "s_tc12",
        instanceCode: "CA00000904",
        instanceName: "   ",
        globalShiftId: "gs_1800_2200_noname",
        timeStr: "18:00 - 22:00",
        date: "2026-12-20",
        storeName: "HMK Q7",
      });
      const orderedIds12 = Array.from(
        sec12.querySelectorAll("[data-field-order]")
      ).map((el) => el.getAttribute("data-field-order"));
      assert.deepEqual(
        orderedIds12,
        ["1", "2", "3", "4"],
        "TC12: Only required fields 1..4 must render when both optional names are absent"
      );

      // TC13 & TC17: Very long Shift Codes -> zero truncation (`truncate` class banned on code values) & full string preserved across 320px/375px/430px containers
      const veryLongInstanceCode = "BAQC-LVR54J2-4571111-EXTENDED-BRANCH-Q72-20261220";
      const sec13 = await renderSheet({
        id: "s_tc13",
        instanceCode: veryLongInstanceCode,
        globalShiftId: "gs_1800_2300_optom",
        timeStr: "18:00 - 23:00",
        date: "2026-12-20",
        storeName: "HMK Q7.2",
      });
      const instDd = sec13.querySelector(
        '[data-testid="detail-field-instance-code"] dd'
      )!;
      assert.equal(instDd.textContent, veryLongInstanceCode);
      assert.ok(
        !instDd.className.includes("truncate"),
        "AC-13 / TC13: Shift code must wrap cleanly and NEVER use irreversible ellipsis truncation"
      );

      for (const vpWidth of [320, 375, 430]) {
        await act(async () => {
          root.render(
            <div style={{ width: `${vpWidth}px` }}>
              <UnifiedShiftCard
                shift={{
                  id: "s_vp",
                  instanceCode: veryLongInstanceCode,
                  globalShiftId: "gs_1800_2300_optom",
                  timeStr: "18:00 - 23:00",
                  storeName: "HMK Q7.2",
                }}
                variant="PERSONAL_SCHEDULE"
                onInspectDetail={() => {}}
              />
              <CompactShiftReferenceCard
                shift={{
                  id: "s_vp_ref",
                  instanceCode: veryLongInstanceCode,
                  globalShiftId: "gs_1800_2300_optom",
                  timeStr: "18:00 - 23:00",
                  storeName: "HMK Q7.2",
                }}
                onInspectDetail={() => {}}
              />
            </div>
          );
        });
        await flush(1);
        const codeEls = Array.from(
          container.querySelectorAll('[data-testid="shift-instance-code-value"]')
        );
        assert.equal(codeEls.length, 2);
        for (const codeEl of codeEls) {
          assert.equal(codeEl.textContent, veryLongInstanceCode);
          assert.ok(!codeEl.className.includes("truncate"));
        }
      }

      // TC14: Ad-hoc shift without Global Shift / Shift Group relationship -> "Không áp dụng"
      const sec14 = await renderSheet({
        id: "adhoc_today_demo",
        instanceCode: "CA-ADHOC-20261220-01",
        isAdhoc: true,
        hasGlobalShiftRelationship: false,
        timeStr: "15:00 - 19:00",
        date: "2026-12-20",
        storeName: "HMK Nguyễn Trãi",
      });
      assert.equal(
        sec14.querySelector('[data-testid="detail-field-global-code"] dd')
          ?.textContent,
        "Không áp dụng"
      );
      assert.equal(
        sec14.querySelector('[data-testid="detail-field-group-name"] dd')
          ?.textContent,
        "Không áp dụng"
      );
      assert.equal(
        sec14.querySelector('[data-testid="detail-field-group-code"] dd')
          ?.textContent,
        "Không áp dụng"
      );

      // TC15: Two Shift Instances sharing the same Global Shift (gs_0800_1500 -> GS-0800-0700) resolve distinct Mã ca & branches
      const m15A = resolveShiftDisplayModel({
        id: "inst_a",
        instanceCode: "CA00000222",
        globalShiftId: "gs_0800_1500",
        storeName: "HMK Nguyễn Trãi",
      });
      const m15B = resolveShiftDisplayModel({
        id: "inst_b",
        instanceCode: "CA00000233",
        globalShiftId: "gs_0800_1500",
        storeName: "HMK Q7",
      });
      assert.equal(m15A.globalShiftCodeDisplay, "GS-0800-0700");
      assert.equal(m15B.globalShiftCodeDisplay, "GS-0800-0700");
      assert.notEqual(m15A.instanceCodeDisplay, m15B.instanceCodeDisplay);
      assert.notEqual(m15A.branchName, m15B.branchName);

      // AC-11: Inactive Global Shift & Inactive Shift Group master preservation
      const mInactive = resolveShiftDisplayModel({
        id: "inst_legacy_inactive",
        instanceCode: "CA00000105",
        globalShiftId: "gs_legacy_inactive_0800_1500",
        storeName: "HMK Nguyễn Trãi",
      });
      assert.equal(mInactive.globalShiftCodeDisplay, "GS-0800-0700-V1");
      assert.equal(mInactive.shiftGroupCodeDisplay, "RETAIL-V1");
      assert.equal(
        mInactive.shiftGroupNameDisplay,
        "Khối bán lẻ tiêu chuẩn (Cũ)"
      );

      // TC20: Missing required data or raw internal technical ID -> "Chưa có dữ liệu" (never "undefined"/"null"/internal key)
      const sec20 = await renderSheet({
        id: "reg_case_99_internal",
        instanceCode: "reg_case_99_internal",
        globalShiftId: null,
        timeStr: null,
        storeName: null,
      });
      const sec20Text = sec20.textContent || "";
      assert.ok(!sec20Text.includes("reg_case_99_internal"));
      assert.ok(!sec20Text.includes("undefined"));
      assert.ok(!sec20Text.includes("null"));
      assert.equal(
        sec20.querySelector('[data-testid="detail-field-instance-code"] dd')
          ?.textContent,
        "Chưa có dữ liệu"
      );
      assert.equal(
        sec20.querySelector('[data-testid="detail-field-global-code"] dd')
          ?.textContent,
        "Chưa có dữ liệu"
      );

      await act(async () => {
        root.unmount();
      });
      container.remove();
      return "Verified 6-field order, TC09-TC12 optional row hiding, TC13/TC17 320px/375px/430px long-code wrapping, TC14 Ad-hoc 'Không áp dụng', TC15 distinct instances under GS-0800-0700, and TC20 'Chưa có dữ liệu' guard.";
    }
  );

  // Print Summary
  console.log("\n============================================================");
  console.log("HMK HRM — SHIFT CARD & DETAIL SHEET UNIFICATION R1.0 REPORT");
  console.log("============================================================");
  let failed = 0;
  for (const r of results) {
    console.log(`[${r.status}] ${r.id}: ${r.title}`);
    console.log(`       -> ${r.detail}`);
    if (r.status === "FAIL") failed++;
  }
  console.log("============================================================");
  console.log(
    `TOTAL: ${results.length} suites | PASSED: ${
      results.length - failed
    } | FAILED: ${failed}`
  );
  console.log("============================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
