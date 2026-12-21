import { dashboardJson } from "../http/client.js";
import type { ActiveJourneyFilters, ActiveJourneys, JourneyFunnelFilters, SalesJourneyFunnel } from "@zyon/shared-types";
export type { ActiveJourneyFilters, ActiveJourneys, JourneyFunnelFilters, SalesJourneyFunnel } from "@zyon/shared-types";

export interface FunnelData {
  steps: Array<{ name: string; label: string; count: number; percentage: number }>;
  transitions: Array<{ from: string; to: string; rate: number; dropOff: number; avgTimeSeconds: number }>;
  bottleneck: { step: string; dropOff: number; suggestion: string } | null;
  period: { from: string; to: string };
  totalSessions: number;
  overallConversion: number;
  breakdowns?: Record<string, any>;
  previous?: { steps: any[]; overallConversion: number; totalSessions: number };
}

export interface FunnelSessionsResponse {
  sessions: Array<{
    sessionId: string;
    buyerPhone?: string;
    buyerEmail?: string;
    buyerName?: string;
    buyerHint?: string;
    stage: string;
    lastActivityAt: string;
    abandonmentScore: number;
  }>;
  total: number;
  status?: "active" | "all";
}

export function funnelEndpoints(base: string, f: typeof fetch) {
  async function journeyRead<T>(
    merchantId: string, suffix: string, params: JourneyFunnelFilters & ActiveJourneyFilters, signal?: AbortSignal,
  ): Promise<T> {
    const query = new URLSearchParams();
    const { channel, campaignId, adId, period, from, to, breakdown, compare, page, pageSize } = params;
    const filters = suffix ? { page, pageSize } : { period, from, to, breakdown, compare };
    for (const [key, value] of Object.entries({ channel, campaignId, adId, ...filters })) {
      if (value !== undefined) query.set(key, String(value));
    }
    const path = "/checkout/funnel/" + encodeURIComponent(merchantId) + "/journeys" + suffix;
    signal?.throwIfAborted();
    try {
      const response = await dashboardJson<T>(base, path + (query.size ? "?" + query : ""), { method: "GET", signal }, f);
      signal?.throwIfAborted();
      return response;
    } catch (error) {
      // dashboardFetch maps network errors to HTTP status zero. Preserve explicit cancellation.
      signal?.throwIfAborted();
      throw error;
    }
  }

  return {
    getSalesJourneyFunnel(merchantId: string, params: JourneyFunnelFilters = {}, signal?: AbortSignal) {
      return journeyRead<SalesJourneyFunnel>(merchantId, "", params, signal);
    },

    listActiveJourneys(merchantId: string, params: ActiveJourneyFilters = {}, signal?: AbortSignal) {
      return journeyRead<ActiveJourneys>(merchantId, "/sessions", params, signal);
    },

    async getCheckoutFunnel(
      merchantId: string,
      params: {
        period?: "today" | "7d" | "30d" | "90d";
        breakdown?: "none" | "device" | "buyer_type" | "payment_method";
        compare?: boolean;
        from?: string;
        to?: string;
      }
    ): Promise<FunnelData> {
      const query = new URLSearchParams();
      if (params.period) query.set("period", params.period);
      if (params.breakdown) query.set("breakdown", params.breakdown);
      if (params.compare) query.set("compare", "true");
      if (params.from && params.to) { query.set("from", params.from); query.set("to", params.to); }
      const url = query.toString()
        ? `/checkout/funnel/${encodeURIComponent(merchantId)}?${query}`
        : `/checkout/funnel/${encodeURIComponent(merchantId)}`;
      return dashboardJson<FunnelData>(base, url, { method: "GET" }, f);
    },

    async getStorefrontFunnel(
      merchantId: string,
      params: {
        period?: "today" | "7d" | "30d" | "90d";
        breakdown?: "none" | "device" | "buyer_type" | "payment_method";
        compare?: boolean;
        from?: string;
        to?: string;
      }
    ): Promise<FunnelData> {
      const query = new URLSearchParams();
      if (params.period) query.set("period", params.period);
      if (params.breakdown) query.set("breakdown", params.breakdown);
      if (params.compare) query.set("compare", "true");
      if (params.from && params.to) { query.set("from", params.from); query.set("to", params.to); }
      const url = query.toString()
        ? `/storefront/funnel/${encodeURIComponent(merchantId)}?${query}`
        : `/storefront/funnel/${encodeURIComponent(merchantId)}`;
      return dashboardJson<FunnelData>(base, url, { method: "GET" }, f);
    },

    async getCheckoutFunnelSessions(merchantId: string): Promise<FunnelSessionsResponse> {
      return dashboardJson<FunnelSessionsResponse>(
        base,
        `/checkout/funnel/${encodeURIComponent(merchantId)}/sessions`,
        { method: "GET" },
        f
      );
    },

    async getStorefrontFunnelSessions(merchantId: string): Promise<FunnelSessionsResponse> {
      return dashboardJson<FunnelSessionsResponse>(
        base,
        `/storefront/funnel/${encodeURIComponent(merchantId)}/sessions`,
        { method: "GET" },
        f
      );
    },
  };
}
