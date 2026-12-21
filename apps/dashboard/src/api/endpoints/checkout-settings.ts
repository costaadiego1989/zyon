import { DashboardHttpError } from "../http/error.js";
import { dashboardFetch, dashboardJson } from "../http/client.js";
import { reportError } from "../../lib/observability/error-reporter.js";
import type { CheckoutSettings, CheckoutSettingsPatch } from "../types.js";

import type { ConversionChannel, ConversionStrategy, ConversionFeature } from "@zyon/shared-types";

export type ConversionFilters = {
  from: string;
  to: string;
  channel?: ConversionChannel;
  strategy?: ConversionStrategy;
  feature?: ConversionFeature;
};
export type ConversionReport = {
  sessions: number;
  converted: number;
  orders: number;
  exposed: number;
  accepted: number;
  declined: number;
  paidCents: number;
  attributedCents: number;
  discountCents: number;
  abandonment: Record<string, number>;
  acceptanceRate: number | null;
  conversionRate: number | null;
  averageCents: number | null;
  margin: { beforeCents: number; afterCents: number; impactCents: number } | null;
};

export function checkoutSettingsEndpoints(base: string, f: typeof fetch) {
  return {
    getCheckoutConversion(merchantId: string, filters: ConversionFilters): Promise<ConversionReport> {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
      return dashboardJson(base, `/merchants/${encodeURIComponent(merchantId)}/analytics/checkout-conversion?${query}`, { method: "GET", cache: "no-store" }, f);
    },
    previewConversion(request: import("@zyon/shared-types").ConversionPreviewRequest): Promise<import("@zyon/shared-types").ConversionPreviewResult> {
      return dashboardJson(base, "/checkout-settings/conversion-preview", {method:"POST",jsonBody:request}, f);
    },
    getCheckoutSettings(): Promise<CheckoutSettings> {
      return dashboardJson(base, "/checkout-settings", { method: "GET", cache: "no-store" }, f);
    },

    async appendCheckoutRule(rule: CheckoutSettings["advancedRules"][number]): Promise<CheckoutSettings> {
      // The rules and the validator must refer to the same settings revision.
      const response = await dashboardFetch(base, "/checkout-settings", { method: "GET", cache: "no-store" }, f);
      const etag = response.headers.get("etag")?.replace(/^W\//i, "");
      if (!response.ok || !etag) throw new Error("checkout_settings_revision_required");
      const current: CheckoutSettings = await response.json();
      if (current.advancedRules.some(item => item.id === rule.id)) return current;
      return dashboardJson(base, "/checkout-settings", {
        method: "PUT", headers: { "If-Match": etag },
        jsonBody: { advancedRules: [...current.advancedRules, rule] },
      }, f);
    },

    async patchCheckoutSettings(patch: CheckoutSettingsPatch, baseline?: CheckoutSettings): Promise<CheckoutSettings> {
      let ifMatchValue = "*";
      try {
        // This read is the concurrency baseline for the following PUT. It must
        // never be satisfied from a browser cache, otherwise a stale ETag
        // produces a 412 even when the merchant is the only editor.
        const getRes = await dashboardFetch(
          base,
          "/checkout-settings",
          { method: "GET", cache: "no-store" },
          f,
        );
        const etag = getRes.headers.get("etag");
        if (baseline) {
          if (!getRes.ok || !etag) throw new Error("checkout_settings_revision_required");
          const current: CheckoutSettings = await getRes.json();
          if (baseline.merchantId !== current.merchantId || baseline.updatedAt !== current.updatedAt) {
            throw new DashboardHttpError(412, "checkout_settings_changed");
          }
        }
        // Some intermediaries surface an otherwise identical validator with a
        // weak prefix. This endpoint issues strong ETags, so normalize it
        // before using it with If-Match.
        if (etag) ifMatchValue = etag.replace(/^W\//i, "");
      } catch (err) {
        if (baseline) throw err;
        // Best-effort ETag lookup; PUT will still run with "If-Match: *".
        reportError({ source: "checkout-settings.patch.etag", error: err, severity: "warning" });
      }
      return dashboardJson(base, "/checkout-settings", {
        method: "PUT",
        headers: { "If-Match": ifMatchValue },
        jsonBody: patch,
      }, f);
    },
  };
}
