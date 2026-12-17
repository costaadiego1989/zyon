// @vitest-environment jsdom
import { act } from "react";
import { vi } from "vitest";
import { ui } from "./meta-ads-agent/test-helpers.js";
import { CouponsPage } from "./coupons/CouponsPage.js";
const api = { listCoupons: vi.fn() };
vi.mock("../hooks/useApi.js", () => ({ useApi: () => api }));
import { couponState } from "./coupons/coupon-dates.js";
import { formatCouponDate } from "./coupons/CouponsPage.js";
import { it, expect } from "vitest";
import { couponDay, couponInstant } from "./coupons/coupon-dates.js";
it("ZQA07 includes evening and rolls over year in São Paulo", () => {
  expect(couponDay(new Date("2027-01-01T02:59:59.999Z"))).toBe("2026-12-31");
  expect(couponInstant("2026-12-31")).toBe("2026-12-31T03:00:00.000Z");
  expect(couponInstant("2026-12-31", true)).toBe("2027-01-01T02:59:59.999Z");
  expect(couponInstant("2027-01-01T10:00:00Z", true)).toBe("2027-01-01T10:00:00Z");
});

it("ZQA08 separates scheduled, active, paused and expired at the exact boundary", () => {
  const c = { isActive: true, startsAt: couponInstant("2027-01-01"), expiresAt: couponInstant("2027-01-01", true) };
  const start = Date.parse(c.startsAt), end = Date.parse(c.expiresAt);
  expect(couponState(c, start - 1)).toBe("scheduled");
  expect(couponState(c, start)).toBe("active");
  expect(couponState({ ...c, isActive: false }, start)).toBe("paused");
  expect(couponState(c, end)).toBe("active");
  expect(couponState(c, end + 1)).toBe("expired");
  expect(formatCouponDate(c.expiresAt)).toBe("01/01/2027");
});

it("ZQA08 refreshes active totals and filters without a page reload at midnight", async () => {
  vi.useFakeTimers();
  const end = couponInstant("2027-01-01", true);
  vi.setSystemTime(new Date(end));
  const row = { isActive: true, usedCount: 0, discountType: "percent", discountValue: 10 };
  api.listCoupons.mockResolvedValue([
    { ...row, id: "1", code: "HOJE", expiresAt: end },
    { ...row, id: "2", code: "SEMPRE" },
    { ...row, id: "3", code: "PAUSA", isActive: false },
    { ...row, id: "4", code: "FUTURO", startsAt: couponInstant("2027-01-03") },
  ]);
  const view = ui();
  const count = () => view.container.querySelectorAll(".coupon-totals .stat-card__value")[1].textContent;
  const names = () => Array.from(view.container.querySelectorAll(".coupon-row__identity h2"), h => h.textContent);
  try {
    await view.render(<CouponsPage apiBaseUrl="" me={null} />);
    await view.click("Ativos");
    expect(names()).toEqual(["HOJE", "SEMPRE"]);
    expect(count()).toBe("2");
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(names()).toEqual(["SEMPRE"]);
    expect(count()).toBe("1");
    for (const [label, code] of [["Agendados", "FUTURO"], ["Pausados", "PAUSA"], ["Expirados", "HOJE"]]) {
      await view.click(label);
      expect(names()).toEqual([code]);
    }
  } finally { await view.close(); vi.useRealTimers(); }
});
