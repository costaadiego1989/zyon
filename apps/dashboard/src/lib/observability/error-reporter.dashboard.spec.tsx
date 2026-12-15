import { expect, it, vi } from "vitest";
import { consoleErrorReporter } from "./error-reporter.js";

it("OBS-03 keeps operation and status without reporting free text, response or context", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const markers = ["11998877665", "test@example.test", "private-message", "private-prompt", "private-wallet", "private-token"];
    const failure = Object.assign(new Error(markers.join(" ")), {
      name: markers[3], status: 422, responseBody: { wallet: markers[4] },
    });
    consoleErrorReporter.report({
      source: "customers.load", error: failure, context: { nested: markers }, tags: { key: markers[5] },
    });
    const fallback = await consoleErrorReporter.swallow("customers.load?email=" + markers[1], () => { throw markers[0]; }, "fallback");
    expect(fallback).toBe("fallback");
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls[0][1]).toMatchObject({ source: "customers.load", severity: "error", error: { status: 422 } });
    const output = JSON.stringify(log.mock.calls);
    for (const value of markers) expect(output).not.toContain(value);
  } finally {
    log.mockRestore();
  }
});
