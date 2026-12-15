import { test } from "node:test";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient({ datasourceUrl:"postgresql://postgres:saleslocal@127.0.0.1:15642/sales_local" });
import { InviteMemberUseCase } from "../team/application/use-cases/invite-member.use-case.js";
import { UpdateRoleUseCase } from "../team/application/use-cases/update-role.use-case.js";
test("SALES-02 Papel de vendedor", async () => {
  const merchantId = "sales-role-"+crypto.randomUUID();
  await db.merchant.create({data:{id:merchantId,name:"Sales test"}});
  const create=(role:string)=>db.merchantUser.create({data:{merchantId,email:crypto.randomUUID()+"@example.invalid",role}});
  const owner=await create("owner"), member=await create("staff");
  await db.merchantTeamMember.create({data:{merchantId,userId:member.id}});
  try {
    let sent=false;
    const invite=new InviteMemberUseCase(db,{send:async()=>{sent=true}} as never,
      {assertAllowed:async()=>{throw Error("team_limit")}} as never);
    const email=crypto.randomUUID()+"@example.invalid";
    await assert.rejects(invite.execute({merchant_id:merchantId,invited_by:owner.id,email,role:"SELLER"}),/team_limit/);
    assert.equal(sent,false);
    assert.equal(await db.merchantInvite.count({where:{merchantId,email}}),0);
    assert.equal(await db.merchantUser.count({where:{merchantId,email}}),0);
    const update=new UpdateRoleUseCase(db);
    const input={merchant_id:merchantId,user_id:member.id,new_role:"SELLER",requester_id:owner.id,requester_role:"OWNER"} as const;
    await assert.rejects(update.execute({...input,merchant_id:"absent"}));
    await update.execute(input);
    assert.equal((await db.merchantUser.findUniqueOrThrow({where:{id:member.id}})).role,"seller");
    assert.equal((await db.merchantTeamMember.findFirstOrThrow({where:{merchantId}})).role,"SELLER");
  } finally { await db.merchantUser.deleteMany({where:{merchantId}}); await db.merchant.delete({where:{id:merchantId}}); await db.$disconnect(); }
});
