import "reflect-metadata";
import {test} from "node:test";
import assert from "node:assert/strict";
import {Module} from "@nestjs/common";
import {NestFactory,Reflector} from "@nestjs/core";
import { PrismaClient } from "@prisma/client";
import {SalesController} from "../src/modules/sales-commissions/sales.controller.js";
import {AuthGuard} from "../src/modules/auth/presentation/auth.guard.js";
import {TenantRoleGuard} from "../src/modules/auth/presentation/tenant-role.guard.js";
import {JwtService} from "../src/modules/auth/domain/services/jwt.service.js";
import {AuthCookieService} from "../src/modules/auth/domain/services/auth-cookie.service.js";
import {PrismaAuthRepository} from "../src/modules/auth/infrastructure/prisma-auth.repository.js";
import {PasswordHasher} from "../src/modules/auth/domain/services/password-hasher.service.js";
import {LoginUseCase} from "../src/modules/auth/application/login.use-case.js";
import {InviteMemberUseCase} from "../src/modules/team/application/use-cases/invite-member.use-case.js";
import {UpdateRoleUseCase} from "../src/modules/team/application/use-cases/update-role.use-case.js";
import {TenantContextService} from "../src/shared/tenant/tenant-context.service.js";
import {TenantInterceptor} from "../src/shared/tenant/tenant.interceptor.js";
import {TenantGuard} from "../src/shared/tenant/tenant.guard.js";
import {PRISMA_CLIENT} from "../src/shared/persistence/persistence.module.js";

test("SALES-03 merchant HTTP with real login and tenant interceptor",async()=>{
  const db=new PrismaClient({datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local"});
  const repo=new PrismaAuthRepository(db),merchantId=crypto.randomUUID();
  const jwt=new JwtService(crypto.randomUUID(),3600,repo);
  // The test TS loader disables emitDecoratorMetadata. Supply the actual constructor tokens.
  Reflect.defineMetadata("design:paramtypes",[JwtService,AuthCookieService],AuthGuard);
  Reflect.defineMetadata("design:paramtypes",[Reflector],TenantRoleGuard);
  @Module({controllers:[SalesController],providers:[{provide:JwtService,useValue:jwt},{provide:AuthCookieService,useValue:{read:()=>undefined}},{provide:PRISMA_CLIENT,useValue:db}]})
  class LocalModule{}
  const app=await NestFactory.create(LocalModule,{logger:false,abortOnError:false});
  app.useGlobalGuards(new TenantGuard(new Reflector()));
  app.useGlobalInterceptors(new TenantInterceptor(new TenantContextService()));
  try{
    await app.listen(0,"127.0.0.1");
    const {user}=await repo.createMerchantWithOwner({merchantId,merchantName:"Local HTTP",email:merchantId+"@example.test",passwordHash:"local"});
    let mail="",limit=false;
    const invite=new InviteMemberUseCase(db,{send:async(m:{html:string})=>{mail=m.html}} as never,{assertAllowed:async(id:string,q:{key:string})=>{limit=id===merchantId&&q.key==="teamMembers"}} as never);
    const email=crypto.randomUUID()+"@example.test";
    await invite.execute({merchant_id:merchantId,email,role:"SELLER",invited_by:user.id});
    assert.equal(limit,true);
    const password=mail.match(/<code[^>]*>([^<]+)<\/code>/)?.[1];
    if(!password)throw Error("local_invitation_missing");
    const session=await new LoginUseCase(repo,new PasswordHasher(),jwt).execute({email,password});
    const principal=await jwt.authenticate(session.access_token);
    assert.equal(principal.role,"seller");
    const base=await app.getUrl();
    const read=(path:string,shop=merchantId)=>fetch(base+"/merchants/"+shop+"/sales/"+path,{headers:{Authorization:"Bearer "+session.access_token}});
    const statement=await read("statement");
    assert.equal(statement.status,200);
    assert.deepEqual((await statement.json()).rows,[]);
    assert.equal((await read("report")).status,403);
    assert.equal((await read("policy")).status,403);
    assert.equal((await read("statement","other")).status,403);
    await new UpdateRoleUseCase(db).execute({merchant_id:merchantId,requester_id:user.id,requester_role:"OWNER",new_role:"STAFF",user_id:principal.userId});
    assert.equal((await read("statement")).status,401);
  }finally{
    await app.close();
    await db.merchantInvite.deleteMany({where:{merchantId}});
    await db.merchantUser.deleteMany({where:{merchantId}});
    await db.merchant.deleteMany({where:{id:merchantId}});
    await db.$disconnect();
  }
});