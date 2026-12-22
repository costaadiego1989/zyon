import type { IdleChannel, ResolvedIdlePolicy } from "@zyon/shared-types";
import { dashboardFetch, dashboardJson, readDashboardJson } from "../http/client.js";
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

export type CheckoutEditorSettings = CheckoutSettings & {
  etag?: string;
  idle?: Record<IdleChannel, ResolvedIdlePolicy> & { agent: { tone?: string; persona?: string } };
};

export function checkoutSettingsEndpoints(base: string, f: typeof fetch) {
  async function editorRequest(init: Parameters<typeof dashboardFetch>[2]): Promise<CheckoutEditorSettings> {
    const path = "/checkout-settings";
    const response = await dashboardFetch(base, path, init, f);
    const settings = await readDashboardJson<CheckoutEditorSettings>(response, path);
    return { ...settings, etag: response.headers.get("etag")?.replace(/^W\//i, "") };
  }

  return {
    getCheckoutConversion(merchantId: string, filters: ConversionFilters): Promise<ConversionReport> {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
      return dashboardJson(base, `/merchants/${encodeURIComponent(merchantId)}/analytics/checkout-conversion?${query}`, { method: "GET", cache: "no-store" }, f);
    },
    previewConversion(request: import("@zyon/shared-types").ConversionPreviewRequest): Promise<import("@zyon/shared-types").ConversionPreviewResult> {
      return dashboardJson(base, "/checkout-settings/conversion-preview", {method:"POST",jsonBody:request}, f);
    },
    getCheckoutSettings(): Promise<CheckoutEditorSettings> {
      return editorRequest({ method: "GET", cache: "no-store" });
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

    async patchCheckoutSettings(patch: CheckoutSettingsPatch, etag?: string): Promise<CheckoutEditorSettings> {
      // An idle edit belongs to the snapshot shown in the editor. Never
      // substitute a newer snapshot or a wildcard after a failed read.
      if (patch.idlePolicy || etag !== undefined) {
        const revision = etag?.replace(/^W\//i, "");
        if (!revision || !/^"[^"\r\n]+"$/.test(revision)) throw new Error("checkout_settings_revision_required");
        return editorRequest({ method: "PUT", headers: { "If-Match": revision }, jsonBody: patch });
      }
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
        // Some intermediaries surface an otherwise identical validator with a
        // weak prefix. This endpoint issues strong ETags, so normalize it
        // before using it with If-Match.
        if (etag) ifMatchValue = etag.replace(/^W\//i, "");
      } catch (err) {
        // Best-effort ETag lookup; PUT will still run with "If-Match: *".
        reportError({ source: "checkout-settings.patch.etag", error: err, severity: "warning" });
      }
      return editorRequest({
        method: "PUT",
        headers: { "If-Match": ifMatchValue },
        jsonBody: patch,
      });
    },
  };
}
