import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import { savePolicy } from "./settings.js";
test("SALES-04 Configuração de equipe", async () => {
  const merchantId="settings-"+crypto.randomUUID(), actorId=crypto.randomUUID(), id=crypto.randomUUID();
  await db.merchant.create({data:{id:merchantId,name:"Settings"}});
  try {
    await db.merchantUser.createMany({data:[{id:actorId,merchantId,email:"a@example.invalid",role:"owner"},{id,merchantId,email:"s@example.invalid",role:"seller"}]});
    await db.merchantTeamMember.create({data:{merchantId,userId:id,role:"SELLER"}});
    const policy={version:0,enabled:true,mode:"hybrid",rateBps:400,members:[{id,paused:false,rateBps:500}]};
    for(const invalid of [{rateBps:10001},{rateBps:1.5},{members:[...policy.members,...policy.members]},{members:[{id:actorId,paused:false}]}])
      await assert.rejects(savePolicy(db,merchantId,actorId,{...policy,...invalid}));
    const results=await Promise.allSettled([1,2].map(()=>savePolicy(db,merchantId,actorId,policy)));
    assert.equal(results.filter(r=>r.status==="fulfilled").length,1);
    assert.deepEqual((await db.salesRotationConfig.findFirstOrThrow({where:{merchantId}})).members,policy.members);
  } finally {
    await db.salesRotationConfig.deleteMany({where:{merchantId}});
    await db.merchantUser.deleteMany({where:{merchantId}});
    await db.merchant.delete({where:{id:merchantId}});
    await db.$disconnect();
  }
});
