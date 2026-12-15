import test from "node:test";
import assert from "node:assert/strict";
import type { Response } from "express";
import { DashboardCustomers } from "../../application/dashboard-customers.js";
import { CustomerExportController } from "./customer-export.controller.js";

test("CLI-07 filtered CSV exports every batch once without restricted fields or active formulas", async () => {
  const service = new DashboardCustomers(
    {
      async page() {
        throw Error("unexpected page");
      },
      async exportRows(q, write) {
        assert.equal(q.merchantId, "m");
        assert.equal(q.term, "ana");
        for (const full_name of [' =1,"Ana"', "Ana 2"]) {
          await write([
            {
              id: "hidden",
              buyerId: "hidden",
              profile: { full_name },
              firstSeenAt: "first",
              lastSeenAt: "last",
            },
          ]);
        }
      },
    },
    {
      async getCustomer() {
        return undefined;
      },
    }
  );
  let result = "";
  const response = {
    status() {
      return this;
    },
    set() {},
    write(chunk: string) {
      result += chunk;
      return true;
    },
    end() {},
  };
  await new CustomerExportController(service).download(
    {
      tenantPrincipal: {
        kind: "human",
        tenantId: "m",
        role: "owner",
        userId: "u",
        email: "",
      },
    },
    { term: "ana", page: "3" },
    response as unknown as Response
  );
  assert.deepEqual(result.split("\r\n").slice(1), [
    `"' =1,""Ana""","","","first","last"`,
    `"Ana 2","","","first","last"`,
    "",
  ]);
});
