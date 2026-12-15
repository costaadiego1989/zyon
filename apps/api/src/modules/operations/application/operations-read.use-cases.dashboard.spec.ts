import test from "node:test";
import assert from "node:assert/strict";
import { DashboardCustomers } from "./dashboard-customers.js";
import type { TenantPrincipal } from "../../../shared/auth/tenant-principal.js";
const user: TenantPrincipal = {
  kind: "human",
  tenantId: "a",
  userId: "u",
  email: "",
  role: "staff",
};
const id = "a".repeat(64);
const row = {
  id,
  buyerId: null,
  profile: { phone: "5511988882222" },
  firstSeenAt: "",
  lastSeenAt: "",
};
const service = new DashboardCustomers(
  {
    async page(q) {
      assert.equal(q.merchantId, "a");
      assert.equal(q.allowPhone, true);
      return { total: 1, rows: [row] };
    },
    async exportRows() {},
  },
  {
    async getCustomer() {
      throw Error("unexpected buyer query");
    },
  }
);
test("CLI-01 refuse unsupported filters and tenant overrides before counting", async () => {
  for (const query of [
    { tenantId: "b" },
    { page: "0" },
    { from: "2026-02-30" },
    { from: "2026-10-01", to: "2026-09-30" },
    { term: ["abc"] },
    { sort: "id" },
  ]) {
    await assert.rejects(service.list(user, query), /invalid_customer_query/);
  }
  assert.equal((await service.list(user, {})).total, 1);
});
test("CLI-04 contact detail retains only authorized fields without purchase lookup", async () => {
  const detail = await service.detail(user, id);
  assert.deepEqual(detail, {
    id,
    profile: row.profile,
    firstSeenAt: "",
    lastSeenAt: "",
    purchaseHistory: [],
  });
});
test("CLI-06 service credentials do not grant customer directory access", async () => {
  const key: TenantPrincipal = {
    kind: "service",
    tenantId: "a",
    scopes: ["customers:read"],
    credentialId: "c",
    environment: "test",
  };
  await assert.rejects(service.list(key, {}), /human_session_required/);
  await assert.rejects(service.detail(key, id), /human_session_required/);
});
