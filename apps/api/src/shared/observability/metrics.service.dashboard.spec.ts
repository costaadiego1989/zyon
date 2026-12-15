import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExecutionContext } from "@nestjs/common";
import { lastValueFrom, of, throwError } from "rxjs";
import { MetricsService } from "./metrics.service.js";
import { ObservabilityInterceptor } from "./observability.interceptor.js";

test("OBS-01 preserves existing marketing and AI series, labels and seconds", async () => {
  const metrics = new MetricsService();
  metrics.marketingOperations.inc({ operation: "list", outcome: "success" });
  metrics.marketingOperationDuration.observe({ operation: "list" }, 0.25);
  metrics.marketingMessageDispatches.inc({ outcome: "queued" });
  metrics.recordAiAutomation("store_seo", "succeeded", 850);
  metrics.recordAiPolicy("model", false, "policy_denied");
  const output = await metrics.getMetrics();
  for (const line of [
    'marketing_operations_total{operation="list",outcome="success"} 1',
    'marketing_operation_duration_seconds_sum{operation="list"} 0.25',
    'marketing_message_dispatches_total{outcome="queued"} 1',
    'ai_automation_tasks_total{task_type="store_seo",status="succeeded"} 1',
    'ai_automation_duration_seconds_sum{task_type="store_seo",status="succeeded"} 0.85',
    'ai_policy_decisions_total{kind="model",decision="denied",reason="policy_denied"} 1',
  ]) assert.ok(output.split("\n").includes(line), line);
});

test("OBS-02 counts one terminal result and one duration per handler invocation", async () => {
  const metrics = new MetricsService();
  const interceptor = new ObservabilityInterceptor(metrics);
  class CustomersController { list() {} }
  const ctx = {
    getClass: () => CustomersController,
    getHandler: () => CustomersController.prototype.list,
  } as ExecutionContext;
  await lastValueFrom(interceptor.intercept(ctx, { handle: () => of("first", "last") }));
  const failure = new Error("private-contact");
  await assert.rejects(lastValueFrom(interceptor.intercept(ctx, { handle: () => throwError(() => failure) })), failure);
  const output = await metrics.getMetrics();
  for (const result of ["success", "error"]) {
    const labels = `{operation="CustomersController.list",result="${result}"}`;
    assert.ok(output.includes(`api_operation_total${labels} 1\n`));
    assert.ok(output.includes(`api_operation_duration_ms_count${labels} 1\n`));
  }
  assert.ok(!output.includes("private-contact"));
});
