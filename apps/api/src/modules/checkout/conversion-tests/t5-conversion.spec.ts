import test from 'node:test';
import assert from 'node:assert/strict';
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { CheckoutSettingsController } from "../../checkout-settings/presentation/http/checkout-settings.controller.js";
import { InMemoryCheckoutSettingsRepository } from "../../checkout-settings/infrastructure/in-memory-checkout-settings.repository.js";
import { GetCheckoutSettingsUseCase, UpdateCheckoutSettingsUseCase, ResetCheckoutSettingsUseCase, GetCheckoutSettingsContextUseCase } from "../../checkout-settings/application/checkout-settings.use-cases.js";
import { AGENT_RULES_REPOSITORY } from "../../agent-rules/domain/ports/agent-rules-repository.port.js";
import { CHECKOUT_SETTINGS_REPOSITORY } from "../../checkout-settings/domain/ports/checkout-settings-repository.port.js";
import { getConversionPolicy } from "../../checkout-settings/domain/entities/checkout-settings.entity.js";
import { EntityTagService } from "../../../shared/http/entity-tag.service.js";
import { AuthenticateMerchantApiKeyService } from "../../integrations/application/authenticate-merchant-api-key.service.js";
import { AuthCookieService } from "../../auth/domain/services/auth-cookie.service.js";
import { JwtService } from "../../auth/domain/services/jwt.service.js";

async function fixture(t: import("node:test").TestContext) {
  const repo = new InMemoryCheckoutSettingsRepository();
  const reads = t.mock.method(repo,"get");
  @Module({
    controllers:[CheckoutSettingsController],
    providers:[GetCheckoutSettingsUseCase, UpdateCheckoutSettingsUseCase, ResetCheckoutSettingsUseCase, GetCheckoutSettingsContextUseCase, EntityTagService,
      {provide:CHECKOUT_SETTINGS_REPOSITORY,useValue:repo},
      {provide:AGENT_RULES_REPOSITORY,useValue:{getDefault:async()=>undefined}},
      {provide:AuthCookieService,useValue:{}}, {provide:JwtService,useValue:{}},
      {provide:AuthenticateMerchantApiKeyService,useValue:{execute:(key:string)=>({
        merchantId:"mine", id:"id", environment:"test",
        scopes:key==="writer"?["configuration:read","configuration:write"]:["configuration:read"]
      })}}
    ]
  })
  class HttpTest {}
  const app = await NestFactory.create(HttpTest,{logger:false,abortOnError:false});
  await app.listen(0,"127.0.0.1");
  t.after(()=>app.close());
  const url = (await app.getUrl()) + "/checkout-settings";
  const read = () => fetch(url,{headers:{"x-aacp-api-key":"writer"}});
  const write = (key:string, body:unknown, etag="old") => fetch(url,{
    method:"PUT",headers:{"x-aacp-api-key":key,"content-type":"application/json","if-match":etag},body:JSON.stringify(body)
  });
  return {reads,read,write};
}
test("T5-C4-reader cannot edit settings", async t=>{
  const {reads,write}=await fixture(t);
  assert.equal((await write("reader",{conversion:{}})).status,403);
  assert.equal(reads.mock.callCount(),0);
});
test("T5-C69-cross-store or malformed writes fail before reading settings", async t=>{
  const {reads,read,write}=await fixture(t);
  assert.equal((await write("writer",{merchantId:"foreign",conversion:{}})).status,400);
  assert.equal((await write("writer",{conversion:{other:{}}})).status,400);
  assert.equal(reads.mock.callCount(),0);
  const settings=await read();
  assert.equal(settings.status,200);
  const conversion={whatsapp:{...getConversionPolicy({},"whatsapp"),intelligent:true}};
  const res=await write("writer",{conversion},settings.headers.get("etag")!);
  assert.equal(res.status,200);
  assert.deepEqual((await (await read()).json()).conversion,conversion);
});
