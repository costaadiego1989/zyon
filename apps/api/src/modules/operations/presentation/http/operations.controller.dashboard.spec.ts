import "reflect-metadata";
import test from "node:test";
import assert from "node:assert/strict";
import {DashboardCustomersController} from "./operations.controller.js";
import {DashboardCustomers} from "../../application/dashboard-customers.js";
import {TENANT_ACCESS_METADATA} from "../../../integrations/presentation/http/tenant-access.decorator.js";
const request={tenantPrincipal:{kind:"human" as const,role:"admin" as const,tenantId:"store",userId:"u",email:""}};
const id="b".repeat(64);
const controller=new DashboardCustomersController(new DashboardCustomers({
  async page(q){
    assert.equal(q.merchantId,"store");
    return {total:11,rows:[{id,buyerId:"private",profile:q.offset===10?{phone:"5511999988888"}:{},firstSeenAt:"first",lastSeenAt:"last"}]};
  },async exportRows(){}
},{async getCustomer(){return undefined;}}));
test("CLI-02 server page maps total and timestamps",async()=>{
 const page=await controller.search(request,{page:"2"});
 assert.equal(page.total,11);
 assert.equal(page.data[0].last_seen_at,"last");
});
test("CLI-04 authorized page returns complete phone",async()=>{
 assert.equal((await controller.search(request,{page:"2"})).data[0].profile.phone,"5511999988888");
});
test("CLI-06 detail cannot expose private keys or restore hidden phone",async()=>{
 assert.deepEqual(await controller.detail(request,id),{id,profile:{},first_seen_at:"first",last_seen_at:"last",purchase_history:[]});
});
test("OBS-05 only store sessions can read customers",async()=>{
 assert.equal(Reflect.getMetadata(TENANT_ACCESS_METADATA,DashboardCustomersController).humanOnly,true);
 await assert.rejects(controller.search({},{}));
});
