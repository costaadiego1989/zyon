import test from "node:test";
import assert from "node:assert/strict";
import { revenueLiftPrismaFixture } from "./revenue-lift.prisma-fixture.js";
import { GetRevenueLiftUseCase } from "../application/use-cases/get-revenue-lift.use-case.js";
import { RevenueLiftCalculatorService } from "../domain/services/revenue-lift-calculator.service.js";

test("OPT-04 MEM-04 repeated exposure and refunded purchase keep one tag but no incremental claim", async (t) => {
  const url = process.env.DATABASE_URL;
  if (
    !url ||
    new URL(url).hostname !== "127.0.0.1" ||
    new URL(url).pathname !== "/dashboard_optimization"
  )
    throw Error("local_dashboard_optimization_required");
  const f = await revenueLiftPrismaFixture();
  t.after(f.dispose);
  const now = new Date("2026-12-01T14:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: now.getTime() + 86400000 });
  const service = new GetRevenueLiftUseCase(
    f.repo,
    new RevenueLiftCalculatorService()
  );
  await f.session(f.merchantId, "control", "holdout", now);
  await f.session(f.merchantId, "test", "treatment", now);
  await f.order(f.merchantId, "test", 150, now);
  const tag = f.tag(f.merchantId, "test");
  await f.repo.saveTag(tag);
  await f.repo.saveTag(tag);
  const before = await service.execute(f.merchantId, 30);
  assert.equal(before.treatment.revenueCents, 15000);
  assert.equal(before.lift.netLiftCents, null);
  assert.equal(before.dataQuality.status, "insufficient_data");
  for (let i = 0; i < 2; i++) {
    await f.prisma.completedOrder.updateMany({
      where: { merchantId: f.merchantId, sessionId: "test" },
      data: { status: "refunded" },
    });
    await f.repo.saveTag(tag);
  }
  const after = await service.execute(f.merchantId, 30);
  assert.equal(after.treatment.revenueCents, 0);
  assert.equal(after.treatment.orders, 0);
  assert.equal(after.treatment.sessions, 1);
  assert.equal(
    await f.prisma.attributionTag.count({
      where: { merchantId: f.merchantId },
    }),
    1
  );
});
