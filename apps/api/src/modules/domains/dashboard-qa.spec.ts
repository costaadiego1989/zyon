import test from "node:test";
import assert from "node:assert/strict";
import { RegisterDomainUseCase } from "./application/use-cases/register-domain.use-case.js";
test("ZQA24 malformed domain rejected before provider and persistence", async () => {
  const register = new RegisterDomainUseCase({ merchant: { findUnique: async () => ({ id: "m" }) } } as never);
  await assert.rejects(register.execute({ merchant_id: "m", domain: "https://bad/path" }), /invalid_domain/);
});
