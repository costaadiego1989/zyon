import { test, expect, vi } from "vitest";
import { financeEndpoints } from "./finance.js";
for (const day of ["01", "02"])
  test(
    "FIN-01 FIN-03 FIN-07 selected interval " +
      day +
      " preserves unavailable and zero amounts",
    async () => {
      const f = vi.fn(async () =>
        Response.json({
          cash: { received_brl: 0, pending_brl: null },
          comparison: { change_percent: null },
        })
      );
      const api = financeEndpoints("https://example.test", f);
      const from = "2026-11-" + day;
      const result = await api.getFinanceSummary({ from, to: "2026-11-15" });
      expect(f).toHaveBeenCalledWith(
        expect.stringContaining("from=" + from + "&to=2026-11-15"),
        expect.anything()
      );
      expect(result.cash?.received_brl).toBe(0);
      expect(result.cash?.pending_brl).toBeNull();
      expect(result.comparison?.change_percent).toBeNull();
    }
  );
