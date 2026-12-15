import { test } from "node:test";
import assert from "node:assert/strict";
import "reflect-metadata";
import { ForbiddenException,type ExecutionContext } from "@nestjs/common";
import { requireStaffAccess } from "../auth/presentation/staff-access.js";
import { TENANT_ROLES_METADATA } from "../auth/presentation/tenant-role.decorator.js";
test("SALES-03 Sessão restrita", async () => {
  const handler=()=>true;
  const ctx={getHandler:()=>handler,getClass:()=>class {}} as unknown as ExecutionContext;
  assert.throws(()=>requireStaffAccess(ctx,"seller"),ForbiddenException);
  Reflect.defineMetadata(TENANT_ROLES_METADATA,["owner","admin","staff"],handler);
  assert.throws(()=>requireStaffAccess(ctx,"seller"),ForbiddenException);
  Reflect.defineMetadata(TENANT_ROLES_METADATA,["seller"],handler);
  assert.doesNotThrow(()=>requireStaffAccess(ctx,"seller"));
  assert.throws(()=>requireStaffAccess(ctx,"staff"),ForbiddenException);
});
