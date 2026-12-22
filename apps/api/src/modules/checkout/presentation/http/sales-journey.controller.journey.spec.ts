import "reflect-metadata";
import { funnelEndpoints } from "../../../../../../dashboard/src/api/endpoints/funnel.js";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { JwtService } from "../../../auth/domain/services/jwt.service.js";
import { AuthCookieService } from "../../../auth/domain/services/auth-cookie.service.js";
import { journeyFunnelDatabase } from "../../__tests__/journey-funnel-database.js";
import { ListActiveJourneysUseCase } from "../../application/use-cases/list-active-journeys.use-case.js";
import { GetSalesJourneyFunnelUseCase } from "../../application/use-cases/get-sales-journey-funnel.use-case.js";
import { SalesJourneyController } from "./sales-journey.controller.js";

const merchantId = "store-a";
const enteredAt = new Date("2026-12-20T16:00:00Z");
const origin = { entryChannel: "whatsapp", entryCampaignId: "campaign", entryAdId: "101" };
const filters = "?channel=whatsapp&campaignId=campaign&adId=101";
const range = "from=2026-12-20&to=2026-12-20";

async function start(t: TestContext) {
  const { prisma, sql } = await journeyFunnelDatabase(t);
  await sql.query(`ALTER TABLE merchants ADD COLUMN business_mode text DEFAULT 'products',
    ADD COLUMN business_mode_selected_at timestamp DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN business_mode_needs_review boolean DEFAULT false`);
  const row = { merchantId, enteredAt, entrySequence: 1n, lastActivityAt: enteredAt, processedAt: enteredAt };
  await prisma.salesJourney.createMany({ data: [
    { ...row, ...origin, id: "one", entryTouchId: "private-click", cartAddedAt: enteredAt },
    { ...row, ...origin, id: "two", entryCampaignId: "other", entryAdId: "202" },
    { ...row, id: "legacy" },
    { ...row, ...origin, merchantId: "store-b", id: "one", entryCampaignId: "foreign", entryAdId: "303" },
  ] });
  await prisma.salesJourneyProgress.create({ data: { merchantId, sequence: 2n, processedAt: enteredAt } });
  const sessions = new Map<string, unknown>();
  const jwt = new JwtService(randomBytes(32).toString("hex"), 3600, {
    createSession(value: { id: string }) { sessions.set(value.id, value); return true; },
    findActiveSession(id: string) { return sessions.get(id); },
  } as never);
  const issue = (role: "owner" | "admin" | "staff" | "seller") =>
    jwt.issue({ userId: role, merchantId, role, email: "fixture@example.test" });
  @Module({
    controllers: [SalesJourneyController],
    providers: [
      ListActiveJourneysUseCase, GetSalesJourneyFunnelUseCase, { provide: PRISMA_CLIENT, useValue: prisma },
      { provide: JwtService, useValue: jwt }, { provide: AuthCookieService, useValue: new AuthCookieService() },
    ],
  })
  class TestModule {}
  const app = await NestFactory.create(TestModule, { logger: false, abortOnError: false });
  app.setGlobalPrefix("v1");
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const base = "http://127.0.0.1:" + (app.getHttpServer().address() as AddressInfo).port;
  const owner = await issue("owner"), staff = await issue("staff");
  const get = (query: string, token = owner, store = merchantId) => fetch(
    base + "/v1/checkout/funnel/" + store + "/journeys" + query,
    { headers: token ? { authorization: "Bearer " + token } : {} },
  );
  return { get, prisma, sql, issue, base, owner, staff };
}

async function recent(t: TestContext) {
  const fixture = await start(t);
  const lastActivityAt = new Date(Date.now() - 1000);
  await fixture.prisma.salesJourney.updateMany({ where: { merchantId }, data: { lastActivityAt } });
  await fixture.prisma.salesJourney.create({ data: {
    merchantId, ...origin, id: "next", enteredAt: new Date(lastActivityAt.getTime() - 86400000),
    entrySequence: 4n, lastActivityAt: new Date(lastActivityAt.getTime() - 60_000),
    processedAt: lastActivityAt, paymentSelectedAt: lastActivityAt,
  } });
  const sessions = (query: string, token = fixture.owner, store = merchantId) =>
    fixture.get("/sessions" + query, token, store);
  return { ...fixture, sessions, lastActivityAt };
}

test("the dashboard client reads the live Nest contract with real filters, pagination and errors", async t => {
  const { base, owner, staff, prisma } = await recent(t);
  // Keep this second active journey outside both fixed historical periods regardless of the test clock.
  await prisma.salesJourney.update({ where: { merchantId_id: { merchantId, id: "next" } },
    data: { enteredAt: new Date("2026-12-18T12:00:00Z") } });
  const api = (token: string) => funnelEndpoints(base, (input, init) => fetch(input, {
    ...init, headers: { authorization: "Bearer " + token },
  }));
  const selected = { channel: "whatsapp", campaignId: "campaign", adId: "101" } as const;
  const report = await api(owner).getSalesJourneyFunnel(merchantId, {
    ...selected, from: "2026-12-20", to: "2026-12-20", compare: true,
  });
  assert.equal(report.totalJourneys, 1);
  assert.equal(report.windowHours, 168);
  assert.equal(report.filters.adId, "101");
  assert.equal(report.previous?.totalJourneys, 0);
  const active = await api(owner).listActiveJourneys(merchantId, { ...selected, page: 2, pageSize: 1 });
  assert.equal(active.total, 2);
  assert.equal(active.sessions[0].journeyId, "next");
  assert.equal(active.page, 2);
  await assert.rejects(api(staff).listActiveJourneys(merchantId, selected), { status: 403 });
  await assert.rejects(api(owner).getSalesJourneyFunnel("store-b", selected), { status: 403 });
});

test("active route pages within the authorized origin and reports the actual 30 minute window", async t => {
  const { sessions, lastActivityAt } = await recent(t);
  const first = await sessions(filters + "&page=1&pageSize=1");
  assert.equal(first.status, 200);
  const result = await first.json();
  assert.equal(result.total, 2);
  assert.equal(result.page, 1);
  assert.equal(result.pageSize, 1);
  assert.deepEqual(result.filters, { campaignId: "campaign", adId: "101", channel: "whatsapp" });
  assert.equal(result.sessions[0].journeyId, "one");
  assert.equal(result.sessions[0].adId, "101");
  assert.equal(result.sessions[0].lastActivityAt, lastActivityAt.toISOString());
  assert.equal(result.window.minutes, 30);
  assert.equal(Date.parse(result.window.to) - Date.parse(result.window.from), 1800000);
  assert.doesNotMatch(JSON.stringify(result), /private-click/);
  const second = await (await sessions(filters + "&page=2&pageSize=1")).json();
  assert.equal(second.page, 2);
  assert.equal(second.sessions[0].journeyId, "next");
  assert.equal(second.sessions[0].stage, "payment_selected");
});

test("staff can read active journeys without origin identifiers, while invalid sessions and media access fail", async t => {
  const { sessions, staff } = await recent(t);
  const result = await (await sessions("?channel=whatsapp", staff)).json();
  assert.equal(result.total, 3);
  assert.doesNotMatch(JSON.stringify(result), /campaignId|adId|private-click/);
  assert.equal((await sessions(filters, staff)).status, 403);
  assert.equal((await sessions("?campaignId=foreign&adId=303")).status, 400);
  assert.equal((await sessions("", "invalid")).status, 401);
});

test("active route rejects historical ranges and ambiguous pages, checks store before reading, surfaces failures", async t => {
  const { sessions, sql } = await recent(t);
  for (const query of [range, "pageSize=101", "page=0", "page=1e1", "page=2&page=3", "pageSize=0", "adId=101"]) {
    assert.equal((await sessions("?" + query)).status, 400, query);
  }
  const empty = await sessions("?channel=storefront");
  assert.equal(empty.status, 200);
  assert.equal((await empty.json()).total, 0);
  await sql.query("ALTER TABLE sales_journeys RENAME TO unavailable");
  assert.equal((await sessions("", undefined, "store-b")).status, 403);
  assert.equal((await sessions("")).status, 500);
});

test("authenticated funnel reports the applied local period, coverage, checkpoint and origin only", async t => {
  const { get, issue } = await start(t);
  const response = await get(filters + "&" + range + "&breakdown=device&compare=true", await issue("admin"));
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.equal(report.totalJourneys, 1);
  assert.equal(report.previous.totalJourneys, 0);
  assert.equal(report.breakdowns.unknown.totalJourneys, 1);
  assert.equal(report.steps[2].count, 1);
  assert.equal(report.processedAt, enteredAt.toISOString());
  assert.equal(report.timeZone, "America/Sao_Paulo");
  assert.equal(report.period.from, "2026-12-20T03:00:00.000Z");
  assert.deepEqual(report.channels, { whatsapp: 1, storefront: 0, unknown: 0 });
  assert.equal(report.filters.adId, "101");
  assert.deepEqual(report.origins.map((o: {adId: string}) => o.adId), ["101", "202"]);
  assert.doesNotMatch(JSON.stringify(report), /private-click|foreign|303/);
});

test("authorized operational role sees stages without media and cannot query a campaign", async t => {
  const { get, staff, issue } = await start(t);
  const response = await get("?" + range, staff);
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.equal(report.steps[0].count, 3);
  assert.equal(report.channels.unknown, 1);
  assert.doesNotMatch(JSON.stringify(report), /origins|campaign|adId|private-click|entryTouch/);
  assert.equal((await get(filters, staff)).status, 403);
  assert.equal((await get("", await issue("seller"))).status, 403);
  assert.equal((await get("", "")).status, 401);
  assert.equal((await get("", "invalid")).status, 401);
});

test("foreign or mismatched filters, repeated keys and invalid dates are rejected before aggregating", async t => {
  const { get } = await start(t);
  assert.equal((await get("", undefined, "store-b")).status, 403);
  for (const query of ["campaignId=foreign", "adId=101", "campaignId=campaign&adId=202", "campaignId=campaign&adId=303",
    "channel=all&channel=whatsapp", "channel=other", "compare=1", "breakdown=invalid", "period=365d",
    "merchantId=store-b", "from=2026-12-21", "from=2026-02-30&to=2026-12-20", "from=2026-12-21&to=2026-12-20"]) {
    assert.equal((await get("?" + query)).status, 400, query);
  }
});

test("earlier checkout evidence remains accessible as historical data, never given a campaign or inferred channel", async t => {
  const { get, prisma, staff } = await start(t);
  const old = new Date("2026-11-10T12:00:00Z");
  await prisma.checkoutSession.create({ data: { merchantId, sessionId: "chk_before", conversationId: "before",
    cart: {}, globalUserId: "historical", createdAt: old, updatedAt: old,
    events: { create: { eventName: "checkout_started", occurredAt: old } } } });
  const history = await get("?from=2026-11-10&to=2026-11-10", staff);
  assert.equal(history.status, 200);
  const report = await history.json();
  assert.equal(report.totalJourneys, 0);
  assert.equal(report.coverage.firstEntryAt, enteredAt.toISOString());
  assert.equal(report.coverage.hasEarlierHistory, true);
  assert.deepEqual(report.coverage.legacyPaths, {
    checkout: "/checkout/funnel/store-a", storefront: "/storefront/funnel/store-a",
  });
  assert.doesNotMatch(JSON.stringify(report), /chk_before|historical|campaign/);
  const later = await get("?" + range, staff);
  assert.equal((await later.json()).coverage.hasEarlierHistory, false);
  assert.equal(await prisma.salesJourney.count({ where: { merchantId } }), 3);
});

test("empty, service-only and failed reads are distinct HTTP responses", async t => {
  const { get, sql } = await start(t);
  const response = await get("?" + range + "&channel=storefront");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).conversionPercent, null);
  await sql.query("UPDATE merchants SET business_mode='services'");
  assert.equal((await get("")).status, 409);
  await sql.query("UPDATE merchants SET business_mode='products'; ALTER TABLE sales_journey_progress RENAME TO unavailable");
  assert.equal((await get("")).status, 500);
});
