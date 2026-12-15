import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExecutionContext } from "@nestjs/common";
import { lastValueFrom, of } from "rxjs";
import { ObservabilityInterceptor } from "./observability.interceptor.js";
import type { MetricsService } from "./metrics.service.js";

class DeliveryController { save() {} }
const ctx = {
  getClass: () => DeliveryController, getHandler: () => DeliveryController.prototype.save,
} as unknown as ExecutionContext;

test("OBS-03 handler logs and labels omit the error payload and request content", async () => {
  const events: unknown[] = [];
  const capture = (...args: unknown[]) => events.push(args);
  const interceptor = new ObservabilityInterceptor({
    apiOperationTotal: { inc: capture }, apiOperationDuration: { observe: capture },
  } as unknown as MetricsService);
  Object.assign(interceptor, { logger: { warn: capture } });
  const markers = ["private-phone", "private-email", "private-message", "private-prompt", "private-wallet", "private-token"];
  const failure = new Error(markers.join(" "));
  await assert.rejects(lastValueFrom(interceptor.intercept(ctx, { handle() { throw failure; } })), e => e === failure);
  assert.equal(events.length, 3);
  assert.match(JSON.stringify(events), /DeliveryController.save/);
  for (const marker of markers) assert.ok(!JSON.stringify(events).includes(marker));
});

test("OBS-04 a failing collector never retries the save or suppresses the other collector", async () => {
  let writes = 0, durations = 0;
  const interceptor = new ObservabilityInterceptor({
    apiOperationTotal: { inc() { throw new Error("counter unavailable"); } },
    apiOperationDuration: { observe() { durations++; } },
  } as unknown as MetricsService);
  Object.assign(interceptor, { logger: { debug() { throw new Error("logging unavailable"); } } });
  const result = await lastValueFrom(interceptor.intercept(ctx, { handle() { writes++; return of("saved"); } }));
  assert.equal(result, "saved");
  assert.equal(writes, 1);
  assert.equal(durations, 1);
});
