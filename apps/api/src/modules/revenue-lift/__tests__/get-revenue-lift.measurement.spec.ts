import test from "node:test";
import assert from "node:assert/strict";
import { GetRevenueLiftUseCase, GetRevenueLiftTrendUseCase } from "../application/use-cases/get-revenue-lift.use-case.js";
import { RevenueLiftCalculatorService } from "../domain/services/revenue-lift-calculator.service.js";

function createRepository(holdoutSessions: number, treatmentSessions: number, holdoutRevenueCents: number) {
  return {
    async aggregateByCohort() {
      return {
        holdout: { sessions: holdoutSessions, orders: holdoutRevenueCents > 0 ? 1 : 0, totalRevenueCents: holdoutRevenueCents, totalAiCostCents: 0 },
        treatment: { sessions: treatmentSessions, orders: 20, totalRevenueCents: 200000, totalAiCostCents: 5000 },
      };
    },
    async getFeatureBreakout() { return []; },
  };
}

test("GetRevenueLiftUseCase withholds lift when either cohort lacks a measured sample", async () => {
  const useCase = new GetRevenueLiftUseCase(
    createRepository(29, 600, 10000) as never,
    new RevenueLiftCalculatorService(),
  );

  const result = await useCase.execute("merchant_a", 30);

  assert.equal(result.dataQuality.status, "insufficient_data");
  assert.deepEqual(result.dataQuality.missingMetrics, ["holdout_session_sample"]);
  assert.equal(result.lift.grossLiftPercent, null);
  assert.equal(result.lift.netLiftCents, null);
});

test("GetRevenueLiftUseCase exposes lift only from the session and approved-order population", async () => {
  const useCase = new GetRevenueLiftUseCase(
    createRepository(30, 600, 10000) as never,
    new RevenueLiftCalculatorService(),
  );

  const result = await useCase.execute("merchant_a", 30);

  assert.equal(result.dataQuality.status, "ready");
  assert.equal(result.holdout.sessions, 30);
  assert.equal(result.treatment.sessions, 600);
  assert.equal(result.lift.holdoutAvgRevenueCents, 10000 / 30);
  assert.ok(result.lift.grossLiftPercent !== null);
  assert.equal(result.estimatedRevenueDifferenceCents, 0);
  assert.equal(result.recordedAiCostCents, 5000);
  assert.equal(result.aiCostCents, null);
  assert.equal(result.lift.netLiftCents, null);
  assert.equal(result.lift.roiPercent, null);
  assert.equal(result.contribution.status, "unavailable");
  assert.equal(result.contribution.contributionCents, null);
  assert.ok(result.contribution.missingComponents.includes("productCostCents"));
});

test("MEM-01 MEM-04 daily uplift uses comparable session volumes and protects weak samples", async () => {
  const row={date:"2026-11-01",holdoutSessions:30,treatmentSessions:60,holdoutRevenueCents:3000,treatmentRevenueCents:9000};
  const service=new GetRevenueLiftTrendUseCase({getDailyTrend:async(shop:string)=>{
    assert.equal(shop,"store");
    return [row,{...row,holdoutSessions:29},{...row,holdoutRevenueCents:0}];
  }} as never,new RevenueLiftCalculatorService());
  const {trend}=await service.execute("store",30);
  assert.deepEqual(trend.map(d=>d.estimatedDifferenceCents),[3000,null,null]);
  assert.deepEqual(trend.map(d=>d.liftPercent),[50,null,null]);
});
