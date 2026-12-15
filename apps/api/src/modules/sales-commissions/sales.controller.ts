import {statement} from "./statement.js";
import {salesReport,type Query as SalesQuery} from "./report.js";
import { Query, Body, Controller, ForbiddenException, Get, Inject, Put, Req, UseGuards } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../shared/persistence/persistence.module.js";
import { currentTenantPrincipal, type TenantPrincipalRequest } from "../../shared/auth/tenant-principal.js";
import { AuthGuard } from "../auth/presentation/auth.guard.js";
import { TenantRoleGuard } from "../auth/presentation/tenant-role.guard.js";
import { RequireTenantRoles } from "../auth/presentation/tenant-role.decorator.js";
import { readPolicy,savePolicy,type Policy } from "./settings.js";

export function actor(req:TenantPrincipalRequest) {
  const p=currentTenantPrincipal(req);
  if(p.kind!=="human") throw new ForbiddenException();
  return p;
}

@Controller("merchants/:merchantId/sales")
@UseGuards(AuthGuard,TenantRoleGuard)
@RequireTenantRoles("owner","admin")
export class SalesController {
  constructor(@Inject(PRISMA_CLIENT) private readonly db:PrismaClient){}
  @Get("statement")
  @RequireTenantRoles("seller")
  mine(@Req() req:TenantPrincipalRequest,@Query() query:SalesQuery){
    const {tenantId,userId}=actor(req);
    return statement(this.db,tenantId,userId,query);
  }
  @Get("report")
  report(@Req() req:TenantPrincipalRequest,@Query() query:SalesQuery){
    return salesReport(this.db,actor(req).tenantId,query);
  }
  @Get("policy")
  async policy(@Req() req:TenantPrincipalRequest) {
    const {tenantId}=actor(req);
    const policy=await readPolicy(this.db,tenantId);
    const state=await this.db.salesRotationState.findUnique({where:{merchantId:tenantId}});
    return {...policy,lastSellerId:state?.lastSellerId??null};
  }
  @Put("policy")
  async update(@Req() req:TenantPrincipalRequest,@Body() input:Policy){
    const {tenantId,userId}=actor(req);
    const policy=await savePolicy(this.db,tenantId,userId,input);
    const state=await this.db.salesRotationState.findUnique({where:{merchantId:tenantId}});
    return {...policy,lastSellerId:state?.lastSellerId??null};
  }
}