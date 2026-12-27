import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { GUARDS_METADATA } from "@nestjs/common/constants.js";
import { AuthGuard } from "../../auth/presentation/auth.guard.js";
import { requireStaffAccess } from "../../auth/presentation/staff-access.js";
import { CartRecoveryDashboardController } from "../presentation/http/cart-recovery-dashboard.controller.js";
import { CartRecoveryController } from "../presentation/http/cart-recovery.controller.js";
import { RecoveryTemplatesController } from "../presentation/http/recovery-templates.controller.js";

for (const controller of [CartRecoveryController,CartRecoveryDashboardController,RecoveryTemplatesController]) {
  test(controller.name+" keeps recovery private to owner/admin for every route", () => {
    assert.ok(Reflect.getMetadata(GUARDS_METADATA, controller).includes(AuthGuard));
    const methods = Object.getOwnPropertyNames(controller.prototype).filter(name=>name!=="constructor");
    assert.ok(methods.length>0);
    for(const name of methods) {
      const scope = {getClass:()=>controller,getHandler:()=>Reflect.get(controller.prototype,name)} as never;
      for (const role of ["staff","seller"] as const) assert.throws(()=>requireStaffAccess(scope,role),/staff_operation_not_permitted/);
      for (const role of ["admin","owner"] as const) assert.doesNotThrow(()=>requireStaffAccess(scope,role));
    }
  });
}
for (const plan of ["starter","starter179","growth","scale"]) {
  test(plan+" dashboard metrics and settings take the tenant exclusively from authentication", async () => {
    const calls:string[] = [];
    const operation = { execute: async (input:{merchantId:string})=>{calls.push(input.merchantId);return {};} } as never;
    const controller = new CartRecoveryDashboardController(operation,operation,operation,operation,operation,operation);
    const req = {user:{merchantId:"a",role:"owner",plan},body:{merchantId:"b"}};
    await controller.getMetrics(req);
    await controller.patchStrategies(req,{strategies:{}});
    assert.deepEqual(calls,["a","a"]);
    await assert.rejects(controller.getMetrics({}),/missing_authenticated_user/);
  });
}
