import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import { GUARDS_METADATA, PATH_METADATA } from "@nestjs/common/constants.js";
import { FiscalInvoicesController } from "../presentation/fiscal-invoices.controller.js";
import { FiscalConfigurationController } from "../presentation/fiscal-configuration.controller.js";
import { TENANT_ROLES_METADATA } from "../../auth/presentation/tenant-role.decorator.js";
import { TenantRoleGuard } from "../../auth/presentation/tenant-role.guard.js";
import { AuthGuard } from "../../auth/presentation/auth.guard.js";
for (const controller of [
  FiscalInvoicesController,
  FiscalConfigurationController,
]) {
  test(
    "FIS-01 " +
      controller.name +
      " applies owner and admin guards on all operations",
    () => {
      assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, controller), [
        AuthGuard,
        TenantRoleGuard,
      ]);
      const methods = Object.values(
        Object.getOwnPropertyDescriptors(controller.prototype)
      )
        .map((d) => d.value)
        .filter(
          (fn) =>
            typeof fn === "function" &&
            fn !== controller &&
            Reflect.hasMetadata(PATH_METADATA, fn)
        );
      assert.ok(methods.length > 0);
      for (const method of methods)
        assert.deepEqual(
          Reflect.getMetadata(TENANT_ROLES_METADATA, method) ??
            Reflect.getMetadata(TENANT_ROLES_METADATA, controller),
          ["owner", "admin"]
        );
    }
  );
}
