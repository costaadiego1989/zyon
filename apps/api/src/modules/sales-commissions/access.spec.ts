import { test } from "node:test";
import assert from "node:assert/strict";
import "reflect-metadata";
import { GetMerchantProfileUseCase } from "../merchant/application/merchant.use-cases.js";
import { ForbiddenException,type ExecutionContext } from "@nestjs/common";
import { requireStaffAccess } from "../auth/presentation/staff-access.js";
import { TENANT_ROLES_METADATA } from "../auth/presentation/tenant-role.decorator.js";
test("SALES-03 Sessão restrita", async () => {
  const profile = new GetMerchantProfileUseCase({getProfile:async()=>({id:"m",name:"Test",storeSettings:{slug:"test"},privateData:42})} as never);
  assert.deepEqual(await profile.execute("m",{tenantId:"m",kind:"human",userId:"s",role:"seller",email:"s@example.invalid"}),{id:"m",name:"Test",slug:"test",role:"seller",userId:"s"});
  const handler=()=>true;
  const ctx={getHandler:()=>handler,getClass:()=>class {}} as unknown as ExecutionContext;
  assert.throws(()=>requireStaffAccess(ctx,"seller"),ForbiddenException);
  Reflect.defineMetadata(TENANT_ROLES_METADATA,["owner","admin","staff"],handler);
  assert.throws(()=>requireStaffAccess(ctx,"seller"),ForbiddenException);
  Reflect.defineMetadata(TENANT_ROLES_METADATA,["seller"],handler);
  assert.doesNotThrow(()=>requireStaffAccess(ctx,"seller"));
  assert.throws(()=>requireStaffAccess(ctx,"staff"),ForbiddenException);
});
