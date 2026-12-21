import { describe, expect, it } from "vitest";
import { createDashboardApi } from "../index.js";

const baseUrl = "http://127.0.0.1:3009/v1";
const filters = { channel: "whatsapp", campaignId: "launch", adId: "101" } as const;

describe("sales journey client", () => {
  it("encodes the exact entry filters, retains partial results and preserves legacy endpoints", async () => {
    const urls: URL[] = [];
    const api = createDashboardApi({ baseUrl, fetchImpl: async (input, init) => {
      urls.push(new URL(String(input)));
      expect(init?.credentials).toBe("include");
      expect(init?.method).toBe("GET");
      return Response.json({ partial: true, totalJourneys: 3, windowHours: 168, processedAt: null });
    } });
    const result = await api.getSalesJourneyFunnel("loja / 1", { ...filters, period: "90d", compare: true,
      from: "2026-12-20T01:02:03+03:00", to: "2026-12-21", breakdown: "device" });
    expect(result).toEqual({ partial: true, totalJourneys: 3, windowHours: 168, processedAt: null });
    expect(urls[0].pathname).toBe("/v1/checkout/funnel/loja%20%2F%201/journeys");
    expect(Object.fromEntries(urls[0].searchParams)).toEqual({ ...filters, compare: "true", period: "90d",
      from: "2026-12-20T01:02:03+03:00", to: "2026-12-21", breakdown: "device" });
    await api.getStorefrontFunnel("shop", { period: "30d" });
    await api.getCheckoutFunnel("shop", { compare: true });
    expect(urls.slice(1).map(url => url.pathname + url.search)).toEqual([
      "/v1/storefront/funnel/shop?period=30d", "/v1/checkout/funnel/shop?compare=true",
    ]);
  });

  it("keeps the new ad response when the earlier request is aborted but resolves late", async () => {
    const previous = new AbortController(), current = new AbortController();
    let finish!: (response: Response) => void;
    const urls: string[] = [];
    const api = createDashboardApi({ baseUrl, fetchImpl: async (input, init) => {
      urls.push(String(input));
      const adId = new URL(String(input)).searchParams.get("adId");
      if (adId === "101") {
        expect(init?.signal).toBe(previous.signal);
        return new Promise<Response>(resolve => { finish = resolve; });
      }
      expect(init?.signal).toBe(current.signal);
      return Response.json({ filters: { adId }, totalJourneys: 4 });
    } });
    const old = api.getSalesJourneyFunnel("shop", filters, previous.signal);
    previous.abort();
    const fresh = await api.getSalesJourneyFunnel("shop", { ...filters, adId: "202" }, current.signal);
    finish(Response.json({ filters: { adId: "101" }, totalJourneys: 9 }));
    await expect(old).rejects.toMatchObject({ name: "AbortError" });
    expect(urls[0]).not.toEqual(urls[1]);
    expect(fresh.filters.adId).toBe("202");
    expect(fresh.totalJourneys).toBe(4);
    expect(current.signal.aborted).toBe(false);
  });

  it("uses the operational page and origin only, without inheriting the historical range", async () => {
    const signal = new AbortController().signal;
    const api = createDashboardApi({ baseUrl, fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe("/v1/checkout/funnel/shop/journeys/sessions");
      expect(Object.fromEntries(url.searchParams)).toEqual({ ...filters, page: "2", pageSize: "10" });
      expect(init?.signal).toBe(signal);
      return Response.json({ window: { minutes: 30 }, sessions: [], page: 2, total: 8 });
    } });
    const options = { ...filters, page: 2, pageSize: 10, from: "2026-11-01", compare: true };
    const result = await api.listActiveJourneys("shop", options, signal);
    expect(result.window.minutes).toBe(30);
    expect(result.total).toBe(8);
  });

  it("propagates access and server errors and distinguishes cancellation from a network failure", async () => {
    const api = createDashboardApi({ baseUrl, fetchImpl: async (input, init) => {
      if (init?.signal) {
        return new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
      }
      return new Response("unavailable", { status: String(input).endsWith("/sessions") ? 503 : 403 });
    } });
    await expect(api.getSalesJourneyFunnel("shop", filters)).rejects.toMatchObject({ status: 403 });
    await expect(api.listActiveJourneys("shop")).rejects.toMatchObject({ status: 503 });
    const abort = new AbortController();
    const pending = api.listActiveJourneys("shop", filters, abort.signal);
    abort.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
